// Customers, payments list and content (FAQs, the public site payload) for the dashboard.
import { getDb } from "./db.js";
import { bad, notFound, str } from "./http.js";
import { notesFor } from "./activity.js";
import { ORDER_STATUS, PAYMENT_STATUS, dateRange } from "./orders.js";
import { SUBMISSION_STATUS, REQUEST_STATUS } from "./templates.js";
import { getSettings } from "./settings.js";
import { mediaUrl } from "./media.js";
import { longText } from "./util.js";

const PAID = `('paid', 'refund_pending')`;

export async function adminCustomers({ search = "", sort = "recent", page = 1, per = 25 } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const s = str(search, 80);
  if (s) { vals.push(`%${s}%`); where.push(`(c.name ILIKE $1 OR c.email ILIKE $1 OR c.phone ILIKE $1 OR c.artist_name ILIKE $1)`); }
  const order = sort === "spent" ? "spent_kobo DESC, c.id DESC" : sort === "name" ? "lower(c.name), c.id" : "c.last_activity_at DESC, c.id DESC";
  const size = Math.min(100, Math.max(5, Number(per) || 25));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM customers c WHERE ${where.join(" AND ")}`, vals);
  const { rows } = await query(
    `SELECT c.id, c.name, c.email, c.phone, c.country, c.artist_name, c.created_at, c.last_activity_at,
       (SELECT count(*)::int FROM orders o WHERE o.customer_id = c.id AND o.payment_status IN ${PAID}) AS paid_orders,
       (SELECT COALESCE(sum(o.total_kobo), 0)::bigint FROM orders o WHERE o.customer_id = c.id AND o.payment_status IN ${PAID}) AS spent_kobo,
       (SELECT count(*)::int FROM distribution_submissions d WHERE d.customer_id = c.id AND d.status <> 'payment_pending') AS submissions
     FROM customers c WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  return { rows: rows.map((x) => ({ ...x, id: Number(x.id), spent_kobo: Number(x.spent_kobo) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

export async function adminCustomer(id) {
  const { query } = await getDb();
  const { rows } = await query(`SELECT * FROM customers WHERE id = $1`, [Number(id)]);
  if (!rows[0]) throw notFound("That customer doesn't exist.");
  const c = { ...rows[0], id: Number(rows[0].id) };
  const { rows: orders } = await query(
    `SELECT o.id, o.reference, o.status, o.payment_status, o.total_kobo, o.created_at, o.product_type,
       (SELECT string_agg(i.product_name || COALESCE(' · ' || i.package_name, ''), ', ') FROM order_items i WHERE i.order_id = o.id) AS items
     FROM orders o WHERE o.customer_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [c.id]);
  const { rows: subs } = await query(`SELECT id, reference, status, release_title, release_type, created_at FROM distribution_submissions WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [c.id]);
  const { rows: reqs } = await query(`SELECT id, reference, status, project_type, created_at FROM custom_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [c.id]);
  const { rows: msgs } = await query(`SELECT id, subject, topic, status, created_at FROM messages WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [c.id]);
  const { rows: tot } = await query(`SELECT COALESCE(sum(total_kobo), 0)::bigint AS spent, count(*)::int AS n FROM orders WHERE customer_id = $1 AND payment_status IN ${PAID}`, [c.id]);
  const { rows: act } = await query(`SELECT id, entity_type, entity_id, kind, from_value, to_value, note, actor, created_at FROM activity WHERE customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 40`, [c.id]);
  return {
    customer: c,
    totals: { spent_kobo: Number(tot[0].spent), paid_orders: tot[0].n },
    orders: orders.map((o) => ({ ...o, id: Number(o.id), status_label: ORDER_STATUS[o.status], payment_label: PAYMENT_STATUS[o.payment_status] })),
    submissions: subs.map((s) => ({ ...s, id: Number(s.id), status_label: SUBMISSION_STATUS[s.status] })),
    requests: reqs.map((r) => ({ ...r, id: Number(r.id), status_label: REQUEST_STATUS[r.status] })),
    messages: msgs.map((m) => ({ ...m, id: Number(m.id) })),
    activity: act.map((a) => ({ ...a, id: Number(a.id), entity_id: Number(a.entity_id) })),
    notes: await notesFor(query, "customer", c.id),
  };
}

export async function updateCustomer(id, b) {
  const name = str(b.name, 80);
  if (name.length < 2) throw bad("required", "Enter the customer's name.", { field: "name" });
  const { query } = await getDb();
  const r = await query(`UPDATE customers SET name = $2, phone = $3, country = $4, artist_name = $5, updated_at = now() WHERE id = $1 RETURNING id`,
    [Number(id), name, str(b.phone, 40), str(b.country, 60), str(b.artist_name, 120)]);
  if (!r.rowCount) throw notFound("That customer doesn't exist.");
  return { ok: true };
}

// ---------- payments (every Paystack attempt) ----------
export const ATTEMPT_STATUS = { initialized: "Started", pending: "Pending", success: "Successful", failed: "Failed", abandoned: "Abandoned", mismatch: "Amount mismatch", reversed: "Reversed", error: "Error" };

export async function adminPayments({ status = "", search = "", from = "", to = "", page = 1, per = 30 } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const s = str(search, 80);
  if (s) { vals.push(`%${s}%`); where.push(`(p.reference ILIKE $1 OR o.reference ILIKE $1 OR o.customer_name ILIKE $1 OR o.customer_email ILIKE $1)`); }
  if (ATTEMPT_STATUS[status]) { vals.push(status); where.push(`p.status = $${vals.length}`); }
  const r = dateRange(from, to);
  if (r.from) { vals.push(r.from); where.push(`p.created_at >= $${vals.length}`); }
  if (r.to) { vals.push(r.to); where.push(`p.created_at < $${vals.length}`); }
  const size = Math.min(100, Math.max(5, Number(per) || 30));
  const pg = Math.max(1, Number(page) || 1);
  const base = `FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${where.join(" AND ")}`;
  const { rows: cnt } = await query(`SELECT count(*)::int AS n, COALESCE(sum(CASE WHEN p.status = 'success' THEN p.paid_amount_kobo ELSE 0 END), 0)::bigint AS collected ${base}`, vals);
  const { rows } = await query(
    `SELECT p.id, p.reference, p.amount_kobo, p.paid_amount_kobo, p.status, p.channel, p.gateway_response, p.paid_at, p.created_at, p.last_error,
       o.id AS order_id, o.reference AS order_reference, o.customer_name, o.customer_email, o.payment_status
     ${base} ORDER BY p.created_at DESC, p.id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  const { rows: refunds } = await query(`SELECT COALESCE(sum(amount_kobo), 0)::bigint AS n FROM refunds WHERE status = 'processed'`);
  return {
    rows: rows.map((x) => ({ ...x, id: Number(x.id), order_id: Number(x.order_id), status_label: ATTEMPT_STATUS[x.status] || x.status })),
    total: cnt[0].n, collected_kobo: Number(cnt[0].collected), refunded_kobo: Number(refunds[0].n), page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)),
  };
}

// ---------- FAQs ----------
export async function listFaqs({ all = false } = {}) {
  const { query } = await getDb();
  const { rows } = await query(`SELECT id, question, answer, sort, active FROM faqs ${all ? "" : "WHERE active"} ORDER BY sort, id`);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

function cleanFaq(b) {
  const question = str(b.question, 200);
  const answer = longText(b.answer, 3000);
  if (!question) throw bad("required", "Write the question.", { field: "question" });
  if (!answer) throw bad("required", "Write the answer.", { field: "answer" });
  return { question, answer, active: b.active !== false };
}

export async function saveFaq(id, b) {
  const f = cleanFaq(b);
  const { query } = await getDb();
  if (id) {
    const r = await query(`UPDATE faqs SET question = $2, answer = $3, active = $4, updated_at = now() WHERE id = $1 RETURNING id`, [Number(id), f.question, f.answer, f.active]);
    if (!r.rowCount) throw notFound("That question doesn't exist.");
    return { id: Number(id) };
  }
  const { rows } = await query(`INSERT INTO faqs (question, answer, active, sort) VALUES ($1, $2, $3, COALESCE((SELECT max(sort) FROM faqs), 0) + 10) RETURNING id`, [f.question, f.answer, f.active]);
  return { id: Number(rows[0].id) };
}

export async function deleteFaq(id) {
  const { query } = await getDb();
  const r = await query(`DELETE FROM faqs WHERE id = $1`, [Number(id)]);
  if (!r.rowCount) throw notFound("That question doesn't exist.");
}

export async function reorderFaqs(ids) {
  if (!Array.isArray(ids) || ids.length > 200) throw bad("bad_order", "Send the new order as a list of ids.");
  const db = await getDb();
  await db.tx(async (q) => { for (let i = 0; i < ids.length; i++) await q(`UPDATE faqs SET sort = $2, updated_at = now() WHERE id = $1`, [Number(ids[i]), (i + 1) * 10]); });
}

// ---------- the public site payload (header, footer, home content, contact) ----------
async function imageUrl(query, id) {
  if (!id) return null;
  const { rows } = await query(`SELECT id, sha256, width, height FROM media WHERE id = $1`, [Number(id)]);
  return rows[0] ? { url: mediaUrl(rows[0].id, rows[0].sha256), width: rows[0].width, height: rows[0].height } : null;
}

export async function publicSite() {
  const { query } = await getDb();
  const settings = await getSettings();
  const { rows: cats } = await query(
    `SELECT c.name, c.slug, c.icon, c.description, (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND p.status <> 'hidden' AND NOT p.archived) AS count
     FROM categories c WHERE c.active ORDER BY c.sort, c.id`);
  const socials = Object.fromEntries(Object.entries(settings.socials).filter(([, v]) => v));
  return {
    business: settings.business, socials,
    home: { ...settings.home, hero_image: await imageUrl(query, settings.home.hero_image_id), about_image: await imageUrl(query, settings.home.about_image_id) },
    footer: settings.footer, seo: settings.seo,
    policies: { has_terms: !!settings.policies.terms.trim(), privacy: settings.policies.privacy, terms: settings.policies.terms },
    categories: cats.filter((c) => c.count > 0),
    faqs: await listFaqs(),
    distribution: { guidelines: settings.distribution.guidelines, min_lead_days: settings.distribution.min_lead_days, genres: settings.distribution.genres },
  };
}

