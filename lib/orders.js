// Orders: creation at checkout (saved BEFORE payment so nothing is lost if payment is interrupted),
// the customer's order page, and the owner's order management.
import { timingSafeEqual } from "node:crypto";
import { getDb } from "./db.js";
import { HttpError, bad, isDate, isEmail, notFound, str } from "./http.js";
import { purchasable } from "./catalog.js";
import { cleanContact, logActivity, upsertCustomer, activityFor, notesFor } from "./activity.js";
import { getSettings } from "./settings.js";
import { longText, newOrderRef, newToken } from "./util.js";
import { now } from "./clock.js";

export const ORDER_STATUS = { pending_payment: "Pending payment", paid: "Paid", processing: "Processing", in_progress: "In progress", awaiting_customer: "Awaiting customer", completed: "Completed", cancelled: "Cancelled", refunded: "Refunded" };
export const PAYMENT_STATUS = { unpaid: "Unpaid", pending: "Payment started", paid: "Paid", failed: "Payment failed", refund_pending: "Refund in progress", refunded: "Refunded" };

// What the owner may move an order to from each status. "paid" is only ever set by a verified payment,
// and "refunded" only by a processed refund.
export const ORDER_FLOW = {
  pending_payment: ["cancelled"],
  paid: ["processing", "in_progress", "awaiting_customer", "completed", "cancelled"],
  processing: ["in_progress", "awaiting_customer", "completed", "cancelled"],
  in_progress: ["processing", "awaiting_customer", "completed", "cancelled"],
  awaiting_customer: ["processing", "in_progress", "completed", "cancelled"],
  completed: ["in_progress"],
  cancelled: [],
  refunded: [],
};

export function tokenOk(expected, given) {
  const a = Buffer.from(String(expected || "")), b = Buffer.from(String(given || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

const num = (r, keys) => { for (const k of keys) if (r[k] !== null && r[k] !== undefined) r[k] = Number(r[k]); return r; };

export async function loadOrder(q, where, params, { lock = false } = {}) {
  const { rows } = await q(`SELECT * FROM orders o WHERE ${where} ${lock ? "FOR UPDATE" : ""}`, params);
  return rows[0] ? num(rows[0], ["id", "customer_id", "request_id"]) : null;
}

export async function loadItems(q, orderId) {
  const { rows } = await q(`SELECT * FROM order_items WHERE order_id = $1 ORDER BY id`, [orderId]);
  return rows.map((r) => num(r, ["id", "order_id", "product_id", "package_id"]));
}

const clientKeyOf = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : null);

// ---------- intake answers ----------
export function cleanIntake(fields, answers) {
  const out = [];
  for (const f of fields || []) {
    const raw = answers && typeof answers === "object" ? answers[f.key] : undefined;
    const v = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim().slice(0, f.type === "textarea" ? 4000 : 500) : typeof raw === "number" ? String(raw) : "";
    const field = `intake.${f.key}`;
    if (!v) {
      if (f.required) throw bad("required", `Please answer: ${f.label}`, { field });
      continue;
    }
    if (f.type === "url") { try { const u = new URL(v); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { throw bad("invalid_url", `"${f.label}" needs a full link starting with https://`, { field }); } }
    if (f.type === "email" && !isEmail(v)) throw bad("invalid_email", `"${f.label}" needs a valid email address.`, { field });
    if (f.type === "number" && !Number.isFinite(Number(v))) throw bad("invalid_number", `"${f.label}" needs a number.`, { field });
    if (f.type === "date" && !isDate(v)) throw bad("invalid_date", `"${f.label}" needs a date.`, { field });
    if (f.type === "select" && !f.options.includes(v)) throw bad("invalid_choice", `Choose one of the options for "${f.label}".`, { field });
    out.push({ key: f.key, label: f.label, value: v });
  }
  return out;
}

// ---------- creating orders ----------
export async function insertOrder(q, { kind = "purchase", requestId = null, customerId, contact, productType, intake = [], note = "", price, item, expiresAt = null, clientKey = null }) {
  const { rows: n } = await q(`SELECT nextval('order_number_seq')::int AS n`);
  let reference = newOrderRef();
  for (let i = 0; i < 5 && (await q(`SELECT 1 FROM orders WHERE reference = $1`, [reference])).rows.length; i++) reference = newOrderRef();
  const { rows } = await q(
    `INSERT INTO orders (order_number, reference, access_token, client_key, kind, request_id, customer_id, customer_name, customer_email, customer_phone, customer_country,
       product_type, intake, customer_note, subtotal_kobo, discount_kobo, total_kobo, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::text::jsonb,$14,$15,$16,$17,$18) RETURNING *`,
    [n[0].n, reference, newToken(), clientKey, kind, requestId, customerId, contact.name, contact.email, contact.phone || "", contact.country || "",
      productType, JSON.stringify(intake), note, price.subtotal_kobo, price.discount_kobo, price.total_kobo, expiresAt]);
  const order = num(rows[0], ["id", "customer_id", "request_id"]);
  await q(
    `INSERT INTO order_items (order_id, product_id, package_id, product_type, product_name, package_name, regular_unit_kobo, unit_price_kobo, quantity, line_total_kobo, delivery_period, deliverables)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text::jsonb)`,
    [order.id, item.product_id ?? null, item.package_id ?? null, productType, item.product_name, item.package_name ?? null, price.regular_unit_kobo, price.unit_price_kobo, price.quantity, price.total_kobo, item.delivery_period || "", JSON.stringify(item.deliverables || [])]);
  return order;
}

export const itemFrom = (product, pkg) => ({
  product_id: product.id, package_id: pkg?.id ?? null, product_name: product.name, package_name: pkg?.name ?? null,
  delivery_period: pkg?.delivery_period || product.delivery_period || "", deliverables: product.deliverables || [],
});

// Checkout for digital products and services. Distribution goes through distribution.js, quotes through requests.js.
export async function createPurchase(b, { nowMs = now() } = {}) {
  const contact = cleanContact(b.customer || {});
  const clientKey = clientKeyOf(b.client_key);
  const db = await getDb();
  const settings = await getSettings();
  if (clientKey) {
    const existing = await loadOrder(db.query, "o.client_key = $1", [clientKey]);
    if (existing) {
      if (existing.customer_email !== contact.email) throw new HttpError(409, "duplicate_request", "This checkout was already used. Please reload the page.");
      return { order: existing, duplicate: true };
    }
  }
  const order = await db.tx(async (q) => {
    const { product, pkg, price } = await purchasable(q, { slug: b.product, packageId: b.package_id, quantity: b.quantity ?? 1 });
    if (product.type === "distribution") throw bad("use_portal", "Distribution packages are bought through the release portal.");
    const intake = product.type === "service" ? cleanIntake(product.intake_fields, b.intake) : [];
    const customer = await upsertCustomer(q, contact);
    const o = await insertOrder(q, {
      customerId: customer.id, contact, productType: product.type, intake, note: longText(b.note, 2000), price, item: itemFrom(product, pkg), clientKey,
      expiresAt: new Date(nowMs + settings.commerce.unpaid_expiry_days * 86_400_000).toISOString(),
    });
    await logActivity(q, { entity: "order", id: o.id, customerId: customer.id, kind: "created", to: "pending_payment", note: `Order placed for ${product.name}${pkg ? ` (${pkg.name})` : ""}`, actor: "customer", isPublic: true });
    o.customer_is_new = customer.isNew;
    return o;
  });
  return { order, duplicate: false };
}

// ---------- the customer's order page ----------
export async function publicOrder(reference, token, { nowMs = now() } = {}) {
  const db = await getDb();
  const order = await loadOrder(db.query, "o.reference = $1", [str(reference, 20).toUpperCase()]);
  if (!order || !tokenOk(order.access_token, token)) throw notFound("We couldn't find that order. Check the link in your email.");
  const items = await loadItems(db.query, order.id);
  const settings = await getSettings();
  const timeline = await activityFor(db.query, "order", order.id, { publicOnly: true });
  const { rows: pays } = await db.query(`SELECT status, gateway_response, channel, paid_at, created_at FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, [order.id]);
  const expired = order.status === "pending_payment" && order.expires_at && new Date(order.expires_at).getTime() < nowMs;
  const out = {
    reference: order.reference, kind: order.kind, created_at: order.created_at, product_type: order.product_type,
    status: order.status, status_label: ORDER_STATUS[order.status], payment_status: order.payment_status, payment_label: PAYMENT_STATUS[order.payment_status],
    customer: { name: order.customer_name, email: order.customer_email },
    items: items.map((i) => ({ product_name: i.product_name, package_name: i.package_name, quantity: i.quantity, unit_price_kobo: i.unit_price_kobo, regular_unit_kobo: i.regular_unit_kobo, line_total_kobo: i.line_total_kobo, delivery_period: i.delivery_period, deliverables: i.deliverables })),
    intake: order.intake, note: order.customer_note,
    subtotal_kobo: order.subtotal_kobo, discount_kobo: order.discount_kobo, total_kobo: order.total_kobo,
    paid_at: order.paid_at, expires_at: order.expires_at, expired: !!expired,
    can_pay: ["unpaid", "pending", "failed"].includes(order.payment_status) && order.status === "pending_payment" && !expired,
    last_payment: pays[0] ? { status: pays[0].status, message: pays[0].gateway_response } : null,
    timeline: timeline.map((t) => ({ kind: t.kind, to: t.to_value, label: t.kind === "status" ? ORDER_STATUS[t.to_value] || t.to_value : null, note: t.note, at: t.created_at })),
    help: { email: settings.business.email, whatsapp: settings.business.whatsapp },
  };
  // Digital delivery: files and access instructions, only once the payment is verified.
  if (["paid", "refund_pending"].includes(order.payment_status) && items.some((i) => i.product_type === "digital")) {
    const ids = items.filter((i) => i.product_type === "digital" && i.product_id).map((i) => i.product_id);
    const { rows: files } = await db.query(`SELECT a.label, f.public_id, f.original_name, f.size FROM product_assets a JOIN files f ON f.id = a.file_id AND f.status = 'stored' WHERE a.product_id = ANY($1::bigint[]) ORDER BY a.product_id, a.sort, a.id`, [ids]);
    const { rows: notes } = await db.query(`SELECT name, delivery_note FROM products WHERE id = ANY($1::bigint[]) AND delivery_note <> ''`, [ids]);
    const days = settings.commerce.download_days;
    const until = days > 0 && order.paid_at ? new Date(new Date(order.paid_at).getTime() + days * 86_400_000) : null;
    out.delivery = {
      files: files.map((f) => ({ id: f.public_id, label: f.label || f.original_name, name: f.original_name, size: Number(f.size) })),
      instructions: notes.map((n) => ({ product: n.name, text: n.delivery_note })),
      available_until: until?.toISOString() || null,
      expired: !!(until && until.getTime() < nowMs),
    };
  }
  if (order.product_type === "distribution") {
    const { rows } = await db.query(`SELECT reference, access_token, status FROM distribution_submissions WHERE order_id = $1`, [order.id]);
    if (rows[0]) out.submission = { reference: rows[0].reference, token: rows[0].access_token, status: rows[0].status };
  }
  if (order.kind === "quote" && order.request_id) {
    const { rows } = await db.query(`SELECT reference, quote_title, quote_message FROM custom_requests WHERE id = $1`, [order.request_id]);
    if (rows[0]) out.quote = { request_reference: rows[0].reference, title: rows[0].quote_title, message: rows[0].quote_message };
  }
  return out;
}

// ---------- owner: lists and details ----------
const lagosStart = (d) => `${d}T00:00:00+01:00`;
const lagosEnd = (d) => new Date(new Date(`${d}T00:00:00+01:00`).getTime() + 86_400_000).toISOString();

export function dateRange(from, to) {
  return { from: isDate(from) ? lagosStart(from) : null, to: isDate(to) ? lagosEnd(to) : null };
}

export async function adminOrders({ search = "", status = "", payment = "", type = "", from = "", to = "", customer = null, page = 1, per = 25 } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  const s = str(search, 80);
  if (s) add(`(o.reference ILIKE ? OR o.customer_name ILIKE $${vals.length + 1} OR o.customer_email ILIKE $${vals.length + 1} OR o.customer_phone ILIKE $${vals.length + 1} OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_name ILIKE $${vals.length + 1}))`, `%${s}%`);
  if (status === "open") where.push(`o.status IN ('paid', 'processing', 'in_progress', 'awaiting_customer')`);
  else if (ORDER_STATUS[status]) add(`o.status = ?`, status);
  if (PAYMENT_STATUS[payment]) add(`o.payment_status = ?`, payment);
  if (["digital", "service", "distribution", "custom"].includes(type)) add(`o.product_type = ?`, type);
  const r = dateRange(from, to);
  if (r.from) add(`o.created_at >= ?`, r.from);
  if (r.to) add(`o.created_at < ?`, r.to);
  if (customer) add(`o.customer_id = ?`, Number(customer));
  const size = Math.min(100, Math.max(5, Number(per) || 25));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM orders o WHERE ${where.join(" AND ")}`, vals);
  const { rows } = await query(
    `SELECT o.id, o.order_number, o.reference, o.kind, o.customer_name, o.customer_email, o.product_type, o.status, o.payment_status, o.total_kobo, o.created_at, o.paid_at, o.needs_attention,
       (SELECT string_agg(i.product_name || COALESCE(' · ' || i.package_name, ''), ', ') FROM order_items i WHERE i.order_id = o.id) AS items
     FROM orders o WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC, o.id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  return { rows: rows.map((x) => ({ ...x, id: Number(x.id) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

export async function adminOrder(id) {
  const { query } = await getDb();
  const order = await loadOrder(query, "o.id = $1", [Number(id)]);
  if (!order) throw notFound("That order doesn't exist.");
  const items = await loadItems(query, order.id);
  const { rows: payments } = await query(`SELECT id, reference, amount_kobo, status, channel, gateway_response, paid_amount_kobo, paid_at, verified_at, last_error, created_at FROM payments WHERE order_id = $1 ORDER BY id DESC`, [order.id]);
  const { rows: refunds } = await query(`SELECT id, reference, amount_kobo, status, last_error, created_at, updated_at FROM refunds WHERE order_id = $1 ORDER BY id DESC`, [order.id]);
  const { rows: emails } = await query(`SELECT id, kind, recipient, subject, status, attempts, last_error, sent_at, created_at FROM notifications WHERE ref_type = 'order' AND ref_id = $1 ORDER BY id DESC`, [order.id]);
  const { rows: sub } = await query(`SELECT id, reference, status FROM distribution_submissions WHERE order_id = $1`, [order.id]);
  const { rows: cust } = await query(`SELECT id, name, email, phone, country, (SELECT count(*)::int FROM orders WHERE customer_id = $1 AND payment_status IN ('paid', 'refund_pending', 'refunded')) AS paid_orders FROM customers WHERE id = $1`, [order.customer_id]);
  const { rows: dl } = await query(`SELECT count(*)::int AS n, max(created_at) AS last FROM download_events WHERE order_id = $1`, [order.id]);
  let request = null;
  if (order.request_id) request = (await query(`SELECT id, reference, status, quote_title FROM custom_requests WHERE id = $1`, [order.request_id])).rows[0] || null;
  return {
    order: { ...order, access_token: undefined, status_label: ORDER_STATUS[order.status], payment_label: PAYMENT_STATUS[order.payment_status], next: ORDER_FLOW[order.status] || [] },
    customer_link: `/order?ref=${encodeURIComponent(order.reference)}&t=${encodeURIComponent(order.access_token)}`,
    items, payments: payments.map((p) => ({ ...p, id: Number(p.id) })), refunds: refunds.map((r) => ({ ...r, id: Number(r.id) })),
    emails: emails.map((e) => ({ ...e, id: Number(e.id) })),
    submission: sub[0] ? { ...sub[0], id: Number(sub[0].id) } : null,
    request: request ? { ...request, id: Number(request.id) } : null,
    customer: cust[0] ? { ...cust[0], id: Number(cust[0].id) } : null,
    downloads: dl[0],
    activity: await activityFor(query, "order", order.id),
    notes: await notesFor(query, "order", order.id),
  };
}
