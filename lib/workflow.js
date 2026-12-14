// What the owner does to an order after it is paid, messages to customers, and the "find my order" helper.
import { getDb } from "./db.js";
import { HttpError, bad, isEmail, notFound, str } from "./http.js";
import { logActivity } from "./activity.js";
import { getSettings } from "./settings.js";
import { ORDER_FLOW, ORDER_STATUS, loadOrder } from "./orders.js";
import { enqueue } from "./notifications.js";
import { longText, newToken } from "./util.js";
import { now } from "./clock.js";

const statusCount = async (q, entity, id) => (await q(`SELECT count(*)::int AS n FROM activity WHERE entity_type = $1 AND entity_id = $2 AND kind = 'status'`, [entity, id])).rows[0].n;

// notify: true/false from the dashboard; when it is left out the owner's notification settings decide.
export async function changeOrderStatus(id, to, { note = "", notify } = {}, user) {
  if (!ORDER_STATUS[to]) throw bad("bad_status", "Unknown status.");
  if (to === "cancelled") return cancelOrder(id, { reason: note, notify }, user);
  const text = longText(note, 2000);
  if (to === "awaiting_customer" && !text) throw bad("required", "Tell the customer what you need from them.", { field: "note" });
  const settings = await getSettings();
  const db = await getDb();
  return db.tx(async (q) => {
    const order = await loadOrder(q, "o.id = $1", [Number(id)], { lock: true });
    if (!order) throw notFound("That order doesn't exist.");
    if (!(ORDER_FLOW[order.status] || []).includes(to)) throw new HttpError(409, "bad_transition", `An order that is "${ORDER_STATUS[order.status]}" can't be moved to "${ORDER_STATUS[to]}".`);
    if (order.payment_status !== "paid") throw new HttpError(409, "not_paid", "Only paid orders can move through the work stages.");
    await q(`UPDATE orders SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END, updated_at = now() WHERE id = $1`, [order.id, to]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to, note: text, actor: `admin:${user.name}`, isPublic: true });
    const send = to === "awaiting_customer" ? notify !== false : notify ?? !!settings.notifications.customer_order_status[to];
    if (send) {
      const n = await statusCount(q, "order", order.id);
      await enqueue(q, { kind: "order_status", refType: "order", refId: order.id, recipient: order.customer_email, dedupeKey: `order_status:${order.id}:${to}:${n}`, payload: { status: to, note: text } });
    }
    return { id: order.id, status: to };
  });
}

// Cancelling never moves money. A paid order that is cancelled is flagged so the owner decides on a refund.
export async function cancelOrder(id, { reason = "", notify } = {}, user) {
  const text = longText(reason, 2000);
  const settings = await getSettings();
  const db = await getDb();
  return db.tx(async (q) => {
    const order = await loadOrder(q, "o.id = $1", [Number(id)], { lock: true });
    if (!order) throw notFound("That order doesn't exist.");
    if (!(ORDER_FLOW[order.status] || []).includes("cancelled")) throw new HttpError(409, "bad_transition", `An order that is "${ORDER_STATUS[order.status]}" can't be cancelled.`);
    const paid = order.payment_status === "paid";
    if (paid && !text) throw bad("required", "Give the reason for cancelling a paid order.", { field: "note" });
    await q(`UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, needs_attention = $3, updated_at = now() WHERE id = $1`,
      [order.id, text || "Cancelled by the business", paid ? "Cancelled after payment. Issue a refund if one is due." : null]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to: "cancelled", note: text, actor: `admin:${user.name}`, isPublic: true });
    // An unpaid quote that is cancelled sends the request back to review.
    if (order.kind === "quote" && order.request_id && !paid) {
      const { rows } = await q(`UPDATE custom_requests SET status = 'reviewing', updated_at = now() WHERE id = $1 AND status = 'quoted' AND quote_order_id = $2 RETURNING id`, [order.request_id, order.id]);
      if (rows[0]) await logActivity(q, { entity: "request", id: order.request_id, customerId: order.customer_id, kind: "status", from: "quoted", to: "reviewing", note: "Quote withdrawn", actor: `admin:${user.name}`, isPublic: true });
    }
    const send = notify ?? (paid && !!settings.notifications.customer_order_status.cancelled);
    if (send) {
      const n = await statusCount(q, "order", order.id);
      await enqueue(q, { kind: "order_status", refType: "order", refId: order.id, recipient: order.customer_email, dedupeKey: `order_status:${order.id}:cancelled:${n}`, payload: { status: "cancelled", note: text } });
    }
    return { id: order.id, status: "cancelled" };
  });
}

export async function clearAttention(id, user) {
  const db = await getDb();
  return db.tx(async (q) => {
    const order = await loadOrder(q, "o.id = $1", [Number(id)], { lock: true });
    if (!order) throw notFound("That order doesn't exist.");
    if (!order.needs_attention) return { id: order.id };
    await q(`UPDATE orders SET needs_attention = NULL, updated_at = now() WHERE id = $1`, [order.id]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "system", note: `Marked as dealt with: ${order.needs_attention}`, actor: `admin:${user.name}` });
    return { id: order.id };
  });
}

// ---------- messages from the owner to a customer ----------
const TARGETS = {
  order: { table: "orders", email: "customer_email", name: "customer_name", path: (r) => `/order?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}` },
  submission: { table: "distribution_submissions", email: "email", name: "artist_name", path: (r) => `/submission?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}` },
  request: { table: "custom_requests", email: "email", name: "name", path: (r) => `/request/status?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}` },
  message: { table: "messages", email: "email", name: "name", path: null },
  customer: { table: "customers", email: "email", name: "name", path: null },
};

export async function messageCustomer(entity, id, b, user) {
  const t = TARGETS[entity];
  if (!t) throw bad("bad_entity", "Unknown record type.");
  const subject = str(b.subject, 150);
  const body = longText(b.body, 5000);
  if (!body) throw bad("required", "Write the message first.", { field: "body" });
  const db = await getDb();
  return db.tx(async (q) => {
    const { rows } = await q(`SELECT * FROM ${t.table} WHERE id = $1`, [Number(id)]);
    if (!rows[0]) throw notFound("That record doesn't exist.");
    const r = rows[0];
    const recipient = r[t.email];
    if (!isEmail(recipient)) throw bad("no_email", "This record has no valid email address.");
    const customerId = entity === "customer" ? Number(r.id) : r.customer_id === null || r.customer_id === undefined ? null : Number(r.customer_id);
    const isPublic = ["order", "submission", "request"].includes(entity);
    await logActivity(q, { entity, id: r.id, customerId, kind: "message", note: subject ? `${subject}\n\n${body}` : body, actor: `admin:${user.name}`, isPublic });
    if (entity === "message" && r.status === "new") await q(`UPDATE messages SET status = 'open', updated_at = now() WHERE id = $1`, [r.id]);
    const reference = r.reference || r.related_reference || "";
    await enqueue(q, {
      kind: "message", refType: entity, refId: r.id, recipient, dedupeKey: `message:${entity}:${r.id}:${newToken()}`,
      payload: { subject: subject || (reference ? `About ${reference}` : ""), body, reference, link: t.path ? t.path(r) : null },
    });
    return { ok: true, recipient };
  });
}

// ---------- "find my order": emails the secure link, never reveals whether a reference exists ----------
const REF_TABLES = [
  { re: /^KSD-[A-Z0-9]{6}$/, table: "distribution_submissions", email: "email", path: TARGETS.submission.path, refType: "submission" },
  { re: /^KSQ-[A-Z0-9]{6}$/, table: "custom_requests", email: "email", path: TARGETS.request.path, refType: "request" },
  { re: /^KS-[A-Z0-9]{6}$/, table: "orders", email: "customer_email", path: TARGETS.order.path, refType: "order" },
];

export async function sendAccessLink({ email, reference }, { nowMs = now() } = {}) {
  const e = str(email, 254).toLowerCase();
  const ref = str(reference, 20).toUpperCase().replace(/\s/g, "");
  if (!isEmail(e)) throw bad("invalid_email", "Enter the email address you used.", { field: "email" });
  if (!ref) throw bad("required", "Enter your reference, like KS-7KQ2MD.", { field: "reference" });
  const t = REF_TABLES.find((x) => x.re.test(ref));
  if (!t) return { ok: true };
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM ${t.table} WHERE reference = $1 AND lower(${t.email}) = $2`, [ref, e]);
  if (rows[0]) {
    const hour = Math.floor(nowMs / 3_600_000);
    await enqueue(db.query, { kind: "access_link", refType: t.refType, refId: Number(rows[0].id), recipient: e, dedupeKey: `access:${ref}:${hour}`, payload: { reference: ref, path: t.path(rows[0]) } });
    return { ok: true, queued: { refType: t.refType, refId: Number(rows[0].id) } };
  }
  return { ok: true };
}

// The owner re-sends the secure link (for example when a customer lost the email).
export async function resendLink(entity, id) {
  const t = TARGETS[entity];
  if (!t || !t.path) throw bad("bad_entity", "This record has no customer link.");
  const { query } = await getDb();
  const { rows } = await query(`SELECT * FROM ${t.table} WHERE id = $1`, [Number(id)]);
  if (!rows[0]) throw notFound("That record doesn't exist.");
  const r = rows[0];
  await enqueue(query, { kind: "access_link", refType: entity, refId: Number(r.id), recipient: r[t.email], dedupeKey: `access:${r.reference}:admin:${newToken()}`, payload: { reference: r.reference, path: t.path(r) } });
  return { ok: true, recipient: r[t.email] };
}
