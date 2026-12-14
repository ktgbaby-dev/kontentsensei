// Owner dashboard API. Every route needs a signed-in dashboard user; owner-only routes say so.
import { getDb } from "../db.js";
import { HttpError, bad, clientIp, int, json, readJson, str } from "../http.js";
import { emailConfig, paystackConfig, siteUrl, storageConfig } from "../config.js";
import { changePassword, clearCookie, countUsers, createUser, listUsers, login, requireAdmin, requireDashboardRequest, resetUserPassword, sessionCookie, setUserActive, setupTokenMatches, validatePassword } from "../auth.js";
import { limit } from "../ratelimit.js";
import { adminOrder, adminOrders } from "../orders.js";
import { refreshRefund, refundOrder, refreshOrderPayment } from "../payments.js";
import { adminProduct, adminProducts, createCategory, createProduct, deleteCategory, deleteProduct, listCategories, patchProduct, reorder, updateCategory, updateProduct, PRODUCT_TYPES, TYPE_LABELS, ICONS } from "../catalog.js";
import { saveImage } from "../media.js";
import { completeUpload, createUpload, fileLink, publicRules } from "../uploads.js";
import { adminSubmission, adminSubmissions, setSubmissionStatus, submissionFileLink, SUBMISSION_FLOW } from "../distribution.js";
import { adminRequest, adminRequests, sendQuote, setRequestStatus } from "../requests.js";
import { adminMessage, adminMessages, setMessageStatus } from "../messages.js";
import { cancelOrder, changeOrderStatus, clearAttention, messageCustomer, resendLink } from "../workflow.js";
import { adminCustomer, adminCustomers, adminPayments, deleteFaq, listFaqs, reorderFaqs, saveFaq, updateCustomer } from "../customers.js";
import { addNote, deleteNote } from "../activity.js";
import { badges, overview } from "../metrics.js";
import { getSettings, ownerRecipients, saveSection, GENRES, SOCIAL_KEYS } from "../settings.js";
import { flush, listNotifications, processDue, retryNotification, sendTestEmail } from "../notifications.js";
import { runAutomation } from "./system.js";

const idParam = (v) => { const n = int(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, "not_found", "Not found."); return n; };
const qs = (request) => Object.fromEntries(new URL(request.url).searchParams);
const actorOf = (u) => `admin:${u.name}`;

// ---------- auth ----------
// Sign-in, sign-out and setup have no session yet, but still only accept calls made by the dashboard itself.
async function doLogin(request) {
  requireDashboardRequest(request);
  const body = await readJson(request);
  await limit("login-ip", clientIp(request), 20, 900);
  await limit("login-email", str(body.email, 254).toLowerCase(), 8, 900);
  const user = await login(body.email, String(body.password ?? ""));
  if (!user) {
    await new Promise((r) => setTimeout(r, 400));
    throw new HttpError(401, "bad_login", "That email and password don't match.");
  }
  return json({ user: { id: Number(user.id), name: user.name, email: user.email, role: user.role, must_change_password: user.must_change_password } }, 200, { "Set-Cookie": sessionCookie(user) });
}

const doLogout = async (request) => { requireDashboardRequest(request); return json({ ok: true }, 200, { "Set-Cookie": clearCookie() }); };
const me = async (request) => json({ user: await requireAdmin(request, { allowMustChange: true }) });

async function doChangePassword(request) {
  const user = await requireAdmin(request, { allowMustChange: true });
  const body = await readJson(request);
  const updated = await changePassword(user.id, String(body.current ?? ""), String(body.password ?? ""));
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(updated) });
}

// First owner login: only while there are no logins at all, and only with ADMIN_SETUP_TOKEN.
async function setup(request) {
  requireDashboardRequest(request);
  await limit("setup", clientIp(request), 10, 900);
  const body = await readJson(request);
  if (!setupTokenMatches(body.token)) throw new HttpError(403, "bad_token", "That setup code isn't right.");
  if ((await countUsers()) > 0) throw new HttpError(409, "already_setup", "The dashboard already has a login. Sign in instead.");
  validatePassword(body.password);
  const { user } = await createUser({ email: body.email, name: body.name, role: "owner", password: body.password });
  return json({ user });
}
const setupStatus = async () => json({ needs_setup: (await countUsers()) === 0 });

// ---------- overview ----------
function systemStatus(settings) {
  const p = paystackConfig(), s = storageConfig();
  return {
    paystack: p.mode, email: emailConfig().configured, storage: s.configured ? s.driver : "off",
    owner_emails: ownerRecipients(settings).length > 0, contact_set: !!(settings.business.email || settings.business.whatsapp || settings.business.phone),
  };
}

async function getOverview(request) {
  await requireAdmin(request);
  const q = qs(request);
  const settings = await getSettings();
  const { query } = await getDb();
  const { rows } = await query(`SELECT count(*)::int AS n FROM products WHERE NOT archived AND status = 'available'`);
  return json({ ...(await overview({ from: q.from, to: q.to })), system: systemStatus(settings), live_products: rows[0].n });
}
async function getBadges(request) { await requireAdmin(request); return json(await badges()); }

// ---------- orders ----------
async function getOrders(request) { await requireAdmin(request); return json(await adminOrders(qs(request))); }
async function getOrder(request, { id }) { await requireAdmin(request); return json(await adminOrder(idParam(id))); }

async function postOrderStatus(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request);
  const notify = typeof body.notify === "boolean" ? body.notify : undefined;
  await changeOrderStatus(idParam(id), str(body.status, 30), { note: body.note, notify }, user);
  await flush(siteUrl(request), "order", idParam(id));
  return json(await adminOrder(idParam(id)));
}

async function postOrderCancel(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request);
  await cancelOrder(idParam(id), { reason: body.reason, notify: typeof body.notify === "boolean" ? body.notify : undefined }, user);
  await flush(siteUrl(request), "order", idParam(id));
  return json(await adminOrder(idParam(id)));
}

async function postOrderVerify(request, { id }) {
  await requireAdmin(request);
  const out = await refreshOrderPayment(idParam(id), { origin: siteUrl(request) });
  return json({ result: out, ...(await adminOrder(idParam(id))) });
}

async function postRefund(request, { id }) {
  const user = await requireAdmin(request, { role: "owner" });
  const body = await readJson(request);
  if (body.confirm !== true) throw bad("confirm_required", "Confirm the refund first.");
  const out = await refundOrder(idParam(id), { actorId: user.id, actor: actorOf(user), origin: siteUrl(request) });
  return json({ refund: out, ...(await adminOrder(idParam(id))) });
}

async function postRefundCheck(request, { id }) {
  await requireAdmin(request);
  const out = await refreshRefund(idParam(id), { origin: siteUrl(request) });
  return json({ refund: out, ...(await adminOrder(idParam(id))) });
}

async function postClearAttention(request, { id }) {
  const user = await requireAdmin(request);
  await clearAttention(idParam(id), user);
  return json(await adminOrder(idParam(id)));
}

// ---------- notes, messages and links for any record ----------
const ENTITIES = ["order", "submission", "request", "customer", "message"];
async function postNote(request) {
  const user = await requireAdmin(request);
  const body = await readJson(request, 16 * 1024);
  if (!ENTITIES.includes(body.entity)) throw bad("bad_entity", "Unknown record type.");
  return json({ note: await addNote(body.entity, idParam(body.id), body.body, user) });
}
async function delNote(request, { id }) {
  const user = await requireAdmin(request);
  await deleteNote(idParam(id), user);
  return json({ ok: true });
}
async function postMessage(request) {
  const user = await requireAdmin(request);
  await limit("admin-message", user.id, 60, 3600);
  const body = await readJson(request, 24 * 1024);
  if (!ENTITIES.includes(body.entity)) throw bad("bad_entity", "Unknown record type.");
  const out = await messageCustomer(body.entity, idParam(body.id), body, user);
  await flush(siteUrl(request), body.entity, idParam(body.id));
  const { query } = await getDb();
  const { rows } = await query(`SELECT status, last_error FROM notifications WHERE ref_type = $1 AND ref_id = $2 AND kind = 'message' ORDER BY id DESC LIMIT 1`, [body.entity, idParam(body.id)]);
  return json({ ...out, email_status: rows[0]?.status || null, email_error: rows[0]?.last_error || null });
}
async function postResendLink(request) {
  await requireAdmin(request);
  const body = await readJson(request);
  const out = await resendLink(str(body.entity, 20), idParam(body.id));
  await flush(siteUrl(request), body.entity, idParam(body.id));
  return json(out);
}

// ---------- catalog ----------
async function getCatalog(request) {
  await requireAdmin(request);
  const q = qs(request);
  return json({ categories: await listCategories(), products: await adminProducts({ archived: q.archived === "1" }), types: PRODUCT_TYPES, type_labels: TYPE_LABELS, icons: ICONS, upload_rules: publicRules(), storage: storageConfig().configured });
}
async function getProduct(request, { id }) { await requireAdmin(request); return json(await adminProduct(idParam(id))); }
async function postProduct(request) { await requireAdmin(request); return json(await createProduct(await readJson(request, 128 * 1024))); }
async function putProduct(request, { id }) { await requireAdmin(request); return json(await updateProduct(idParam(id), await readJson(request, 128 * 1024))); }
async function postProductState(request, { id }) { await requireAdmin(request); return json(await patchProduct(idParam(id), await readJson(request))); }
async function delProduct(request, { id }) { await requireAdmin(request, { role: "owner" }); await deleteProduct(idParam(id)); return json({ ok: true }); }
async function postReorder(request) {
  await requireAdmin(request);
  const body = await readJson(request, 32 * 1024);
  if (body.table === "faqs") await reorderFaqs(body.ids); else await reorder(str(body.table, 20), body.ids);
  return json({ ok: true });
}
async function getCategories(request) { await requireAdmin(request); return json({ categories: await listCategories() }); }
async function postCategory(request) { await requireAdmin(request); return json(await createCategory(await readJson(request))); }
async function putCategory(request, { id }) { await requireAdmin(request); return json(await updateCategory(idParam(id), await readJson(request))); }
async function delCategory(request, { id }) { await requireAdmin(request, { role: "owner" }); await deleteCategory(idParam(id)); return json({ ok: true }); }

async function postMedia(request) {
  const user = await requireAdmin(request);
  const body = await readJson(request, 4_300_000);
  return json(await saveImage(body.data, user.id));
}

// Product files for digital delivery (uploaded straight to private storage, like the artists' files).
async function postAdminUpload(request) {
  const user = await requireAdmin(request);
  const body = await readJson(request);
  const out = await createUpload({ kind: "product_file", name: body.name, size: body.size, type: body.type, adminId: user.id, origin: siteUrl(request) });
  return json({ file: out.file, upload: out.upload });
}
async function postAdminUploadDone(request, { id }) {
  const user = await requireAdmin(request);
  return json({ file: await completeUpload(str(id, 40), { adminId: user.id }) });
}
async function getProductFile(request, { id }) {
  await requireAdmin(request);
  const { query } = await getDb();
  const { rows } = await query(`SELECT * FROM files WHERE public_id = $1 AND kind = 'product_file'`, [str(id, 40)]);
  if (!rows.length) throw new HttpError(404, "not_found", "That file doesn't exist.");
  return json({ url: await fileLink(rows[0], { origin: siteUrl(request) }) });
}

// ---------- distribution ----------
async function getSubmissions(request) { await requireAdmin(request); return json(await adminSubmissions(qs(request))); }
async function getSubmission(request, { id }) { await requireAdmin(request); return json({ ...(await adminSubmission(idParam(id), { origin: siteUrl(request) })), flow: SUBMISSION_FLOW }); }
async function postSubmissionStatus(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request, 24 * 1024);
  await setSubmissionStatus(idParam(id), str(body.status, 30), { message: body.message, user });
  await flush(siteUrl(request), "submission", idParam(id));
  const sub = await adminSubmission(idParam(id), { origin: siteUrl(request) });
  if (sub.order) await flush(siteUrl(request), "order", sub.order.id);
  return json({ ...sub, flow: SUBMISSION_FLOW });
}
async function getSubmissionFile(request, { id, file }) {
  await requireAdmin(request);
  const inline = new URL(request.url).searchParams.get("inline") === "1";
  return json({ url: await submissionFileLink(idParam(id), file, { origin: siteUrl(request), inline }) });
}

// ---------- custom requests ----------
async function getRequests(request) { await requireAdmin(request); return json(await adminRequests(qs(request))); }
async function getRequest(request, { id }) { await requireAdmin(request); return json(await adminRequest(idParam(id))); }
async function postQuote(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request, 24 * 1024);
  await sendQuote(idParam(id), body, user);
  await flush(siteUrl(request), "request", idParam(id));
  return json(await adminRequest(idParam(id)));
}
async function postRequestStatus(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request, 16 * 1024);
  await setRequestStatus(idParam(id), str(body.status, 20), { reason: body.reason, notify: body.notify !== false }, user);
  await flush(siteUrl(request), "request", idParam(id));
  return json(await adminRequest(idParam(id)));
}

// ---------- customers, inbox, payments ----------
async function getCustomers(request) { await requireAdmin(request); return json(await adminCustomers(qs(request))); }
async function getCustomer(request, { id }) { await requireAdmin(request); return json(await adminCustomer(idParam(id))); }
async function putCustomer(request, { id }) { await requireAdmin(request); await updateCustomer(idParam(id), await readJson(request)); return json(await adminCustomer(idParam(id))); }
async function getMessages(request) { await requireAdmin(request); return json(await adminMessages(qs(request))); }
async function getMessage(request, { id }) { await requireAdmin(request); return json(await adminMessage(idParam(id))); }
async function postMessageStatus(request, { id }) {
  const user = await requireAdmin(request);
  const body = await readJson(request);
  await setMessageStatus(idParam(id), str(body.status, 20), user);
  return json(await adminMessage(idParam(id)));
}
async function getPayments(request) { await requireAdmin(request); return json(await adminPayments(qs(request))); }

// ---------- content & settings ----------
async function getAllSettings(request) {
  const user = await requireAdmin(request);
  const settings = await getSettings();
  const { query } = await getDb();
  const ids = [settings.home.hero_image_id, settings.home.about_image_id].filter(Boolean).map(Number);
  const { rows } = ids.length ? await query(`SELECT id, sha256 FROM media WHERE id = ANY($1::bigint[])`, [ids]) : { rows: [] };
  return json({
    settings: user.role === "owner" ? settings : { ...settings, notifications: undefined },
    images: Object.fromEntries(rows.map((r) => [Number(r.id), `/media/${Number(r.id)}-${r.sha256.slice(0, 12)}`])),
    faqs: await listFaqs({ all: true }), genres_default: GENRES, social_keys: SOCIAL_KEYS, system: systemStatus(settings), role: user.role,
  });
}
async function putSettings(request, { section }) {
  const user = await requireAdmin(request, { role: section === "notifications" || section === "commerce" ? "owner" : null });
  const body = await readJson(request, 64 * 1024);
  const saved = await saveSection(str(section, 30), body, user.id);
  return json({ section, value: saved });
}
async function getFaqs(request) { await requireAdmin(request); return json({ faqs: await listFaqs({ all: true }) }); }
async function postFaq(request) { await requireAdmin(request); await saveFaq(null, await readJson(request, 16 * 1024)); return json({ faqs: await listFaqs({ all: true }) }); }
async function putFaq(request, { id }) { await requireAdmin(request); await saveFaq(idParam(id), await readJson(request, 16 * 1024)); return json({ faqs: await listFaqs({ all: true }) }); }
async function delFaq(request, { id }) { await requireAdmin(request); await deleteFaq(idParam(id)); return json({ faqs: await listFaqs({ all: true }) }); }

// ---------- team ----------
async function getUsers(request) { await requireAdmin(request, { role: "owner" }); return json({ users: await listUsers() }); }
async function postUser(request) {
  await requireAdmin(request, { role: "owner" });
  const body = await readJson(request);
  const out = await createUser({ email: body.email, name: body.name, role: body.role });
  return json({ ...out, users: await listUsers() });
}
async function postUserReset(request, { id }) {
  await requireAdmin(request, { role: "owner" });
  const temp = await resetUserPassword(idParam(id));
  return json({ temporaryPassword: temp, users: await listUsers() });
}
async function postUserActive(request, { id }) {
  const user = await requireAdmin(request, { role: "owner" });
  const body = await readJson(request);
  await setUserActive(idParam(id), body.active === true, user.id);
  return json({ users: await listUsers() });
}

// ---------- emails & automation ----------
async function getNotifications(request) {
  await requireAdmin(request);
  const list = await listNotifications(qs(request));
  const { query } = await getDb();
  const { rows: runs } = await query(`SELECT job, started_at, finished_at, ok, result FROM job_runs ORDER BY started_at DESC LIMIT 5`);
  return json({ ...list, runs, email_configured: emailConfig().configured });
}
async function postRetryNotification(request, { id }) {
  await requireAdmin(request);
  if (!(await retryNotification(idParam(id)))) throw new HttpError(409, "not_retryable", "Only failed or skipped emails can be retried.");
  await processDue({ origin: siteUrl(request) });
  return json({ ok: true });
}
async function postTestEmail(request) {
  await requireAdmin(request, { role: "owner" });
  await limit("test-email", clientIp(request), 5, 600);
  const out = await sendTestEmail(siteUrl(request));
  if (!out.ok) throw new HttpError(400, "email_failed", out.error);
  return json(out);
}
async function postRunAutomation(request) {
  await requireAdmin(request, { role: "owner" });
  return json(await runAutomation(siteUrl(request), "manual"));
}

export const adminRoutes = [
  ["GET", "/api/admin/setup", setupStatus],
  ["POST", "/api/admin/setup", setup],
  ["POST", "/api/admin/login", doLogin],
  ["POST", "/api/admin/logout", doLogout],
  ["GET", "/api/admin/me", me],
  ["POST", "/api/admin/password", doChangePassword],
  ["GET", "/api/admin/overview", getOverview],
  ["GET", "/api/admin/badges", getBadges],
  ["GET", "/api/admin/orders", getOrders],
  ["GET", "/api/admin/orders/:id", getOrder],
  ["POST", "/api/admin/orders/:id/status", postOrderStatus],
  ["POST", "/api/admin/orders/:id/cancel", postOrderCancel],
  ["POST", "/api/admin/orders/:id/verify-payment", postOrderVerify],
  ["POST", "/api/admin/orders/:id/refund", postRefund],
  ["POST", "/api/admin/orders/:id/refund-check", postRefundCheck],
  ["POST", "/api/admin/orders/:id/clear-attention", postClearAttention],
  ["POST", "/api/admin/notes", postNote],
  ["DELETE", "/api/admin/notes/:id", delNote],
  ["POST", "/api/admin/message", postMessage],
  ["POST", "/api/admin/resend-link", postResendLink],
  ["GET", "/api/admin/catalog", getCatalog],
  ["GET", "/api/admin/products/:id", getProduct],
  ["POST", "/api/admin/products", postProduct],
  ["PUT", "/api/admin/products/:id", putProduct],
  ["POST", "/api/admin/products/:id/state", postProductState],
  ["DELETE", "/api/admin/products/:id", delProduct],
  ["POST", "/api/admin/reorder", postReorder],
  ["GET", "/api/admin/categories", getCategories],
  ["POST", "/api/admin/categories", postCategory],
  ["PUT", "/api/admin/categories/:id", putCategory],
  ["DELETE", "/api/admin/categories/:id", delCategory],
  ["POST", "/api/admin/media", postMedia],
  ["POST", "/api/admin/uploads", postAdminUpload],
  ["POST", "/api/admin/uploads/:id/complete", postAdminUploadDone],
  ["GET", "/api/admin/files/:id/link", getProductFile],
  ["GET", "/api/admin/distribution", getSubmissions],
  ["GET", "/api/admin/distribution/:id", getSubmission],
  ["POST", "/api/admin/distribution/:id/status", postSubmissionStatus],
  ["GET", "/api/admin/distribution/:id/files/:file", getSubmissionFile],
  ["GET", "/api/admin/requests", getRequests],
  ["GET", "/api/admin/requests/:id", getRequest],
  ["POST", "/api/admin/requests/:id/quote", postQuote],
  ["POST", "/api/admin/requests/:id/status", postRequestStatus],
  ["GET", "/api/admin/customers", getCustomers],
  ["GET", "/api/admin/customers/:id", getCustomer],
  ["PUT", "/api/admin/customers/:id", putCustomer],
  ["GET", "/api/admin/messages", getMessages],
  ["GET", "/api/admin/messages/:id", getMessage],
  ["POST", "/api/admin/messages/:id/status", postMessageStatus],
  ["GET", "/api/admin/payments", getPayments],
  ["GET", "/api/admin/settings", getAllSettings],
  ["PUT", "/api/admin/settings/:section", putSettings],
  ["GET", "/api/admin/faqs", getFaqs],
  ["POST", "/api/admin/faqs", postFaq],
  ["PUT", "/api/admin/faqs/:id", putFaq],
  ["DELETE", "/api/admin/faqs/:id", delFaq],
  ["GET", "/api/admin/users", getUsers],
  ["POST", "/api/admin/users", postUser],
  ["POST", "/api/admin/users/:id/reset", postUserReset],
  ["POST", "/api/admin/users/:id/active", postUserActive],
  ["GET", "/api/admin/notifications", getNotifications],
  ["POST", "/api/admin/notifications/:id/retry", postRetryNotification],
  ["POST", "/api/admin/test-email", postTestEmail],
  ["POST", "/api/admin/run-automation", postRunAutomation],
];
