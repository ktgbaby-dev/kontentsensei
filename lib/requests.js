// Custom packages: the customer sends a brief, the owner replies with a quote, and the quote becomes an order the
// customer pays through Paystack like any other. Nothing is charged until the customer accepts and pays.
import { getDb } from "./db.js";
import { HttpError, bad, notFound, str } from "./http.js";
import { cleanContact, logActivity, upsertCustomer, activityFor, notesFor } from "./activity.js";
import { getSettings } from "./settings.js";
import { insertOrder, loadOrder, tokenOk, ORDER_STATUS } from "./orders.js";
import { enqueue, enqueueOwner } from "./notifications.js";
import { REQUEST_STATUS } from "./templates.js";
import { nairaToKobo, validKobo } from "./money.js";
import { longText, newRequestRef, newToken } from "./util.js";
import { now } from "./clock.js";

export { REQUEST_STATUS };
const clientKeyOf = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : null);
const num = (r) => { for (const k of ["id", "customer_id", "product_id", "quote_order_id"]) if (r[k] !== null && r[k] !== undefined) r[k] = Number(r[k]); return r; };

async function loadRequest(q, where, params, { lock = false } = {}) {
  const { rows } = await q(`SELECT * FROM custom_requests r WHERE ${where} ${lock ? "FOR UPDATE" : ""}`, params);
  return rows[0] ? num(rows[0]) : null;
}

export async function createRequest(b) {
  const contact = cleanContact(b.customer || {}, { phoneRequired: false });
  const clientKey = clientKeyOf(b.client_key);
  const brief = longText(b.brief, 6000);
  if (brief.length < 20) throw bad("required", "Tell us a bit more about what you need (at least a couple of sentences).", { field: "brief" });
  const links = longText(b.links, 1500);
  const settings = await getSettings();
  const db = await getDb();
  if (clientKey) {
    const existing = await loadRequest(db.query, "r.client_key = $1", [clientKey]);
    if (existing) {
      if (existing.email !== contact.email) throw new HttpError(409, "duplicate_request", "This form was already sent. Please reload the page.");
      return { request: existing, duplicate: true };
    }
  }
  const request = await db.tx(async (q) => {
    let productId = null;
    if (b.product) {
      const { rows } = await q(`SELECT id FROM products WHERE slug = $1 AND type = 'custom' AND status <> 'hidden' AND NOT archived`, [str(b.product, 120)]);
      productId = rows[0] ? Number(rows[0].id) : null;
    }
    const customer = await upsertCustomer(q, { ...contact, artist_name: str(b.artist_name, 120) });
    let reference = newRequestRef();
    for (let i = 0; i < 5 && (await q(`SELECT 1 FROM custom_requests WHERE reference = $1`, [reference])).rows.length; i++) reference = newRequestRef();
    const { rows } = await q(
      `INSERT INTO custom_requests (reference, access_token, client_key, customer_id, product_id, name, email, phone, country, artist_name, project_type, goals, budget, timeline, links, brief)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [reference, newToken(), clientKey, customer.id, productId, contact.name, contact.email, contact.phone, contact.country, str(b.artist_name, 120),
        str(b.project_type, 120), longText(b.goals, 2000), str(b.budget, 120), str(b.timeline, 120), links, brief]);
    const r = num(rows[0]);
    await logActivity(q, { entity: "request", id: r.id, customerId: customer.id, kind: "created", to: "new", note: "Request received", actor: "customer", isPublic: true });
    await enqueue(q, { kind: "request_received", refType: "request", refId: r.id, recipient: r.email, dedupeKey: `request_received:${r.id}` });
    await enqueueOwner(q, settings, { flag: "new_request", kind: "owner_request", refType: "request", refId: r.id, dedupeKey: `owner_request:${r.id}`, payload: { reply_to: r.email } });
    return r;
  });
  return { request, duplicate: false };
}

export async function publicRequest(reference, token, { nowMs = now() } = {}) {
  const db = await getDb();
  const r = await loadRequest(db.query, "r.reference = $1", [str(reference, 20).toUpperCase()]);
  if (!r || !tokenOk(r.access_token, token)) throw notFound("We couldn't find that request. Check the link in your email.");
  const order = r.quote_order_id ? await loadOrder(db.query, "o.id = $1", [r.quote_order_id]) : null;
  const timeline = await activityFor(db.query, "request", r.id, { publicOnly: true });
  const settings = await getSettings();
  const expired = order && order.status === "pending_payment" && order.expires_at && new Date(order.expires_at).getTime() < nowMs;
  return {
    reference: r.reference, status: r.status, status_label: REQUEST_STATUS[r.status], created_at: r.created_at,
    name: r.name, project_type: r.project_type, brief: r.brief, goals: r.goals, budget: r.budget, timeline_text: r.timeline,
    decline_reason: r.status === "declined" ? r.decline_reason : null,
    quote: order && ["quoted", "paid"].includes(r.status) ? {
      title: r.quote_title, message: r.quote_message, total_kobo: order.total_kobo, expires_at: order.expires_at, expired: !!expired,
      order_reference: order.reference, order_token: order.access_token, order_status: order.status, payment_status: order.payment_status,
    } : null,
    timeline: timeline.map((t) => ({ kind: t.kind, to: t.to_value, label: t.kind === "status" ? REQUEST_STATUS[t.to_value] || t.to_value : null, note: t.note, at: t.created_at })),
    help: { email: settings.business.email, whatsapp: settings.business.whatsapp },
  };
}

// ---------- owner ----------
export async function adminRequests({ search = "", status = "", page = 1, per = 25, customer = null } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const s = str(search, 80);
  if (s) { vals.push(`%${s}%`); where.push(`(r.reference ILIKE $1 OR r.name ILIKE $1 OR r.email ILIKE $1 OR r.artist_name ILIKE $1 OR r.project_type ILIKE $1)`); }
  if (status === "open") where.push(`r.status IN ('new', 'reviewing', 'quoted')`);
  else if (REQUEST_STATUS[status]) { vals.push(status); where.push(`r.status = $${vals.length}`); }
  if (customer) { vals.push(Number(customer)); where.push(`r.customer_id = $${vals.length}`); }
  const size = Math.min(100, Math.max(5, Number(per) || 25));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM custom_requests r WHERE ${where.join(" AND ")}`, vals);
  const { rows } = await query(
    `SELECT r.id, r.reference, r.status, r.name, r.email, r.artist_name, r.project_type, r.budget, r.created_at, r.quoted_at, r.quote_amount_kobo, o.reference AS order_reference, o.status AS order_status
     FROM custom_requests r LEFT JOIN orders o ON o.id = r.quote_order_id WHERE ${where.join(" AND ")} ORDER BY r.created_at DESC, r.id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  return { rows: rows.map((x) => ({ ...x, id: Number(x.id) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

export async function adminRequest(id) {
  const { query } = await getDb();
  const r = await loadRequest(query, "r.id = $1", [Number(id)]);
  if (!r) throw notFound("That request doesn't exist.");
  const { rows: orders } = await query(`SELECT id, reference, status, payment_status, total_kobo, expires_at, created_at, paid_at FROM orders WHERE request_id = $1 ORDER BY id DESC`, [r.id]);
  const { rows: emails } = await query(`SELECT id, kind, recipient, subject, status, last_error, sent_at, created_at FROM notifications WHERE ref_type = 'request' AND ref_id = $1 ORDER BY id DESC`, [r.id]);
  let product = null;
  if (r.product_id) product = (await query(`SELECT id, name, slug FROM products WHERE id = $1`, [r.product_id])).rows[0] || null;
  return {
    request: { ...r, access_token: undefined, status_label: REQUEST_STATUS[r.status] },
    customer_link: `/request/status?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}`,
    product: product ? { ...product, id: Number(product.id) } : null,
    orders: orders.map((o) => ({ ...o, id: Number(o.id), status_label: ORDER_STATUS[o.status] })),
    emails: emails.map((e) => ({ ...e, id: Number(e.id) })),
    activity: await activityFor(query, "request", r.id),
    notes: await notesFor(query, "request", r.id),
  };
}

// Cancels a quote order that was never paid (a new quote replaces it, or the request is declined/closed).
async function withdrawQuoteOrder(q, r, reason, actor) {
  if (!r.quote_order_id) return;
  const order = await loadOrder(q, "o.id = $1", [r.quote_order_id], { lock: true });
  if (!order) return;
  if (order.payment_status === "paid" || !["pending_payment"].includes(order.status)) {
    if (["paid", "refund_pending", "refunded"].includes(order.payment_status)) throw new HttpError(409, "quote_paid", "The customer has already paid this quote. Manage it from the order instead.");
    return;
  }
  await q(`UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, updated_at = now() WHERE id = $1`, [order.id, reason]);
  await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to: "cancelled", note: reason, actor, isPublic: true });
}

export async function sendQuote(id, b, user, { nowMs = now() } = {}) {
  const title = str(b.title, 150);
  if (!title) throw bad("required", "Give the quote a short title, like the name of the package.", { field: "title" });
  const amount = nairaToKobo(b.amount);
  if (!validKobo(amount) || amount < 10000) throw bad("invalid_price", "Enter the quote amount in Naira (at least ₦100).", { field: "amount" });
  const message = longText(b.message, 4000);
  const deliveryPeriod = str(b.delivery_period, 80);
  const deliverables = (Array.isArray(b.deliverables) ? b.deliverables : String(b.deliverables || "").split("\n")).map((x) => str(String(x), 200)).filter(Boolean).slice(0, 20);
  const settings = await getSettings();
  const db = await getDb();
  const out = await db.tx(async (q) => {
    const r = await loadRequest(q, "r.id = $1", [Number(id)], { lock: true });
    if (!r) throw notFound("That request doesn't exist.");
    if (!["new", "reviewing", "quoted"].includes(r.status)) throw new HttpError(409, "not_quotable", `A request that is "${REQUEST_STATUS[r.status]}" can't get a new quote.`);
    const actor = `admin:${user.name}`;
    await withdrawQuoteOrder(q, r, "Replaced by an updated quote", actor);
    const price = { regular_unit_kobo: amount, unit_price_kobo: amount, quantity: 1, subtotal_kobo: amount, discount_kobo: 0, total_kobo: amount };
    const order = await insertOrder(q, {
      kind: "quote", requestId: r.id, customerId: r.customer_id, contact: { name: r.name, email: r.email, phone: r.phone, country: r.country }, productType: "custom",
      intake: [{ key: "request", label: "Custom request", value: r.reference }], price,
      item: { product_id: r.product_id, package_id: null, product_name: title, package_name: null, delivery_period: deliveryPeriod, deliverables },
      expiresAt: new Date(nowMs + settings.commerce.quote_valid_days * 86_400_000).toISOString(),
    });
    await q(`UPDATE custom_requests SET status = 'quoted', quote_title = $2, quote_amount_kobo = $3, quote_message = $4, quote_order_id = $5, quoted_at = now(), updated_at = now() WHERE id = $1`,
      [r.id, title, amount, message, order.id]);
    await logActivity(q, { entity: "request", id: r.id, customerId: r.customer_id, kind: "status", from: r.status, to: "quoted", note: `Quote sent: ${title}`, actor, isPublic: true });
    await logActivity(q, { entity: "order", id: order.id, customerId: r.customer_id, kind: "created", to: "pending_payment", note: `Quote for request ${r.reference}`, actor, isPublic: true });
    await enqueue(q, { kind: "quote", refType: "request", refId: r.id, recipient: r.email, dedupeKey: `quote:${order.id}`, payload: { order_id: order.id } });
    return { request_id: r.id, order_id: order.id, order_reference: order.reference };
  });
  return out;
}

export async function setRequestStatus(id, to, { reason = "", notify = true } = {}, user) {
  if (!["reviewing", "declined", "closed", "new"].includes(to)) throw bad("bad_status", "That status can't be set by hand.");
  const text = longText(reason, 2000);
  if (to === "declined" && !text) throw bad("required", "Tell the customer why you can't take this on.", { field: "reason" });
  const db = await getDb();
  return db.tx(async (q) => {
    const r = await loadRequest(q, "r.id = $1", [Number(id)], { lock: true });
    if (!r) throw notFound("That request doesn't exist.");
    if (r.status === "paid") throw new HttpError(409, "request_paid", "This request has been paid. Manage the work from its order.");
    if (r.status === to) return { id: r.id, status: to };
    const actor = `admin:${user.name}`;
    if (to === "declined" || to === "closed") await withdrawQuoteOrder(q, r, to === "declined" ? "Request declined" : "Request closed", actor);
    if ((to === "new" || to === "reviewing") && r.status === "quoted") throw new HttpError(409, "quoted", "A quote is open. Send an updated quote, or decline or close the request.");
    await q(`UPDATE custom_requests SET status = $2, decline_reason = CASE WHEN $2 = 'declined' THEN $3 ELSE decline_reason END, updated_at = now() WHERE id = $1`, [r.id, to, text]);
    await logActivity(q, { entity: "request", id: r.id, customerId: r.customer_id, kind: "status", from: r.status, to, note: to === "declined" ? text : "", actor, isPublic: to !== "new" });
    if (to === "declined" && notify) {
      await enqueue(q, { kind: "message", refType: "request", refId: r.id, recipient: r.email, dedupeKey: `request_declined:${r.id}:${newToken()}`,
        payload: { subject: `About your request ${r.reference}`, body: text, reference: r.reference, link: `/request/status?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}` } });
    }
    return { id: r.id, status: to };
  });
}
