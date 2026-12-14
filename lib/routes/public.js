// Customer-facing API: site content, storefront, checkout, payments, uploads, the distribution portal,
// custom requests, the contact form and "find my order".
import { createHash } from "node:crypto";
import { getDb } from "../db.js";
import { HttpError, bad, clientIp, json, notFound, readJson, str } from "../http.js";
import { paystackConfig, siteUrl, storageConfig } from "../config.js";
import { publicCatalog, publicProduct } from "../catalog.js";
import { createPurchase, loadItems, loadOrder, publicOrder, tokenOk } from "../orders.js";
import { startPayment, verifyAndApply } from "../payments.js";
import { completeUpload, createUpload, fileLink, publicRules, MIN_ARTWORK_PX } from "../uploads.js";
import { createSubmission, publicSubmission, resubmit, RELEASE_TYPES, LINK_KEYS } from "../distribution.js";
import { createRequest, publicRequest } from "../requests.js";
import { createMessage, TOPICS } from "../messages.js";
import { sendAccessLink } from "../workflow.js";
import { publicSite } from "../customers.js";
import { getSettings } from "../settings.js";
import { flush } from "../notifications.js";
import { limit } from "../ratelimit.js";
import { now } from "../clock.js";

// Browsers always ask again (so dashboard changes show on the next page load); Vercel's edge may reuse an
// answer for a few seconds, which absorbs a sudden rush of visitors without hitting the database.
const cacheShort = { "Cache-Control": "no-store", "Vercel-CDN-Cache-Control": "max-age=10" };
const tokenFrom = (request) => new URL(request.url).searchParams.get("t") || "";

async function site() {
  const s = await publicSite();
  return json({ ...s, payments: { available: paystackConfig().configured } }, 200, cacheShort);
}

const catalog = async () => json(await publicCatalog(), 200, cacheShort);

async function product(request, { slug }) {
  const p = await publicProduct(str(slug, 120));
  return json(p, 200, cacheShort);
}

// ---------- checkout (digital products and services) ----------
async function checkout(request) {
  await limit("checkout", clientIp(request), 20, 600);
  const body = await readJson(request, 48 * 1024);
  if (body.confirmed !== true) throw bad("confirm_required", "Please confirm your details first.", { field: "confirmed" });
  const { order } = await createPurchase(body);
  return payFor(order, request);
}

async function payFor(order, request, extra = {}) {
  const base = { order_reference: order.reference, access_token: order.access_token, ...extra };
  if (["paid", "refund_pending", "refunded"].includes(order.payment_status)) return json({ ...base, already_paid: true });
  try {
    const pay = await startPayment(order.id, { origin: siteUrl(request) });
    return json({ ...base, authorization_url: pay.authorizationUrl });
  } catch (err) {
    // The order is saved either way, so the customer can retry from the order page.
    if (err instanceof HttpError) err.extra = { ...err.extra, ...base };
    throw err;
  }
}

async function findOrder(reference, token) {
  const { query } = await getDb();
  const order = await loadOrder(query, "o.reference = $1", [str(reference, 20).toUpperCase()]);
  if (!order || !tokenOk(order.access_token, token)) throw notFound("We couldn't find that order. Check the link in your email.");
  return order;
}

const orderStatus = async (request, { reference }) => json(await publicOrder(reference, tokenFrom(request)));

async function verifyPayment(request, { reference }) {
  await limit("verify", clientIp(request), 60, 600);
  const body = await readJson(request);
  const order = await findOrder(reference, body.t);
  const payRef = str(body.payment_reference, 80);
  const { query } = await getDb();
  const { rows } = payRef
    ? await query(`SELECT reference FROM payments WHERE order_id = $1 AND reference = $2`, [order.id, payRef])
    : await query(`SELECT reference FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, [order.id]);
  if (!rows.length) {
    if (payRef) throw notFound("That payment doesn't belong to this order.");
    return json({ status: order.payment_status === "paid" ? "success" : "no_payment" });
  }
  const result = await verifyAndApply(rows[0].reference, { origin: siteUrl(request), source: "callback" });
  return json({ status: result.status });
}

async function retryPayment(request, { reference }) {
  await limit("retry", clientIp(request), 10, 600);
  const body = await readJson(request);
  const order = await findOrder(reference, body.t);
  const pay = await startPayment(order.id, { origin: siteUrl(request) });
  return json({ authorization_url: pay.authorizationUrl });
}

// Digital delivery: a short-lived link to one file of a paid order, logged for the owner.
async function download(request, { reference, file }) {
  await limit("download", clientIp(request), 60, 600);
  const order = await findOrder(reference, tokenFrom(request));
  if (!["paid", "refund_pending"].includes(order.payment_status)) throw new HttpError(403, "not_paid", "Downloads open once your payment is confirmed.");
  const settings = await getSettings();
  const days = settings.commerce.download_days;
  if (days > 0 && order.paid_at && new Date(order.paid_at).getTime() + days * 86_400_000 < now()) {
    throw new HttpError(410, "download_expired", "The download window for this order has ended. Contact us if you need the files again.");
  }
  const { query } = await getDb();
  const items = await loadItems(query, order.id);
  const ids = items.filter((i) => i.product_type === "digital" && i.product_id).map((i) => i.product_id);
  const { rows } = await query(`SELECT f.* FROM product_assets a JOIN files f ON f.id = a.file_id WHERE a.product_id = ANY($1::bigint[]) AND f.public_id = $2`, [ids, str(file, 40)]);
  if (!rows.length) throw notFound("That file isn't part of this order.");
  const url = await fileLink(rows[0], { origin: siteUrl(request) });
  await query(`INSERT INTO download_events (order_id, file_id, ip_hash) VALUES ($1, $2, $3)`, [order.id, rows[0].id, createHash("sha256").update(clientIp(request) + order.reference).digest("hex").slice(0, 32)]);
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

// ---------- uploads (straight from the browser to private storage) ----------
async function uploadStart(request) {
  await limit("upload", clientIp(request), 120, 600);
  const body = await readJson(request);
  if (body.kind === "product_file") throw new HttpError(403, "forbidden", "Not allowed.");
  const out = await createUpload({ kind: str(body.kind, 20), name: body.name, size: body.size, type: body.type, sessionKey: body.session_key, origin: siteUrl(request) });
  return json({ file: out.file, upload: out.upload });
}

async function uploadDone(request, { id }) {
  await limit("upload-done", clientIp(request), 120, 600);
  const body = await readJson(request);
  return json({ file: await completeUpload(str(id, 40), { sessionKey: body.session_key }) });
}

// ---------- distribution portal ----------
async function distributionMeta() {
  const settings = await getSettings();
  const storage = storageConfig();
  return json({
    genres: settings.distribution.genres, min_lead_days: settings.distribution.min_lead_days, guidelines: settings.distribution.guidelines,
    release_types: RELEASE_TYPES, link_keys: LINK_KEYS, upload_rules: publicRules(), min_artwork_px: MIN_ARTWORK_PX,
    uploads_available: storage.configured, payments_available: paystackConfig().configured,
  }, 200, cacheShort);
}

async function submitRelease(request) {
  await limit("submission", clientIp(request), 10, 600);
  const body = await readJson(request, 256 * 1024);
  if (body.confirmed !== true) throw bad("confirm_required", "Please review and confirm your release details first.", { field: "confirmed" });
  const { order, submission } = await createSubmission(body);
  return payFor(order, request, { submission_reference: submission.reference, submission_token: submission.access_token });
}

const submissionStatus = async (request, { reference }) => json(await publicSubmission(reference, tokenFrom(request), { origin: siteUrl(request) }));

async function submissionResubmit(request, { reference }) {
  await limit("resubmit", clientIp(request), 10, 600);
  const body = await readJson(request, 256 * 1024);
  const sub = await resubmit(reference, body.t, body, { origin: siteUrl(request) });
  await flush(siteUrl(request), "submission", sub.id);
  return json({ ok: true });
}

// ---------- custom requests ----------
async function requestCreate(request) {
  await limit("request", clientIp(request), 8, 600);
  const body = await readJson(request, 32 * 1024);
  const { request: r } = await createRequest(body);
  await flush(siteUrl(request), "request", r.id);
  return json({ reference: r.reference, token: r.access_token });
}

const requestStatus = async (request, { reference }) => json(await publicRequest(reference, tokenFrom(request)));

// ---------- contact & find my order ----------
async function contact(request) {
  await limit("contact", clientIp(request), 6, 600);
  const body = await readJson(request, 24 * 1024);
  const out = await createMessage(body);
  if (out.id) await flush(siteUrl(request), "message", out.id);
  return json({ ok: true });
}

const contactTopics = async () => json({ topics: TOPICS }, 200, cacheShort);

async function find(request) {
  await limit("find-ip", clientIp(request), 10, 900);
  const body = await readJson(request);
  await limit("find-email", str(body.email, 254).toLowerCase(), 5, 3600);
  const out = await sendAccessLink(body);
  if (out.queued) await flush(siteUrl(request), out.queued.refType, out.queued.refId);
  // Same answer whether or not anything matched, so the form can't be used to check who ordered what.
  return json({ ok: true });
}

export const publicRoutes = [
  ["GET", "/api/site", site],
  ["GET", "/api/catalog", catalog],
  ["GET", "/api/products/:slug", product],
  ["POST", "/api/checkout", checkout],
  ["GET", "/api/orders/:reference", orderStatus],
  ["POST", "/api/orders/:reference/verify", verifyPayment],
  ["POST", "/api/orders/:reference/pay", retryPayment],
  ["GET", "/api/orders/:reference/files/:file", download],
  ["POST", "/api/uploads", uploadStart],
  ["POST", "/api/uploads/:id/complete", uploadDone],
  ["GET", "/api/distribution/meta", distributionMeta],
  ["POST", "/api/distribution", submitRelease],
  ["GET", "/api/submissions/:reference", submissionStatus],
  ["POST", "/api/submissions/:reference/resubmit", submissionResubmit],
  ["POST", "/api/requests", requestCreate],
  ["GET", "/api/requests/:reference", requestStatus],
  ["GET", "/api/contact/topics", contactTopics],
  ["POST", "/api/contact", contact],
  ["POST", "/api/find", find],
];
