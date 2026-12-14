// Contact form and the owner's inbox. The owner email carries the sender as Reply-To, so the owner can answer
// straight from their mailbox. There is deliberately no automatic reply to the sender: an open form that emails
// any address it is given would be an easy way to send spam in this business's name.
import { getDb } from "./db.js";
import { bad, notFound, str } from "./http.js";
import { cleanContact, logActivity, activityFor, notesFor } from "./activity.js";
import { getSettings } from "./settings.js";
import { enqueueOwner } from "./notifications.js";
import { longText } from "./util.js";

export const TOPICS = {
  general: "General question",
  service: "A service or package",
  order: "An order I placed",
  distribution: "A release I submitted",
  custom: "A custom campaign",
  technical: "A problem with the website",
};
export const MESSAGE_STATUS = { new: "New", open: "Open", closed: "Closed" };

export async function createMessage(b) {
  // Honeypot: real visitors never see or fill this field.
  if (str(b.website, 200)) return { ok: true, ignored: true };
  const contact = cleanContact({ ...b, country: b.country || "—" }, { phoneRequired: false });
  const topic = TOPICS[b.topic] ? b.topic : "general";
  const body = longText(b.message, 5000);
  if (body.length < 10) throw bad("required", "Write your message (at least a sentence).", { field: "message" });
  const subject = str(b.subject, 150);
  const ref = str(b.reference, 20).toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const settings = await getSettings();
  const db = await getDb();
  return db.tx(async (q) => {
    const { rows: c } = await q(`SELECT id FROM customers WHERE email = $1`, [contact.email]);
    const customerId = c[0] ? Number(c[0].id) : null;
    const { rows } = await q(
      `INSERT INTO messages (customer_id, name, email, phone, topic, subject, body, related_reference) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [customerId, contact.name, contact.email, contact.phone, TOPICS[topic], subject, body, ref]);
    const id = Number(rows[0].id);
    if (customerId) await q(`UPDATE customers SET last_activity_at = now() WHERE id = $1`, [customerId]);
    await logActivity(q, { entity: "message", id, customerId, kind: "created", to: "new", note: subject || TOPICS[topic], actor: "customer" });
    await enqueueOwner(q, settings, { flag: "new_message", kind: "owner_message", refType: "message", refId: id, dedupeKey: `owner_message:${id}`, payload: { reply_to: contact.email } });
    return { ok: true, id };
  });
}

export async function adminMessages({ status = "", search = "", page = 1, per = 25, customer = null } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const s = str(search, 80);
  if (s) { vals.push(`%${s}%`); where.push(`(m.name ILIKE $1 OR m.email ILIKE $1 OR m.subject ILIKE $1 OR m.body ILIKE $1 OR m.related_reference ILIKE $1)`); }
  if (status === "open") where.push(`m.status IN ('new', 'open')`);
  else if (MESSAGE_STATUS[status]) { vals.push(status); where.push(`m.status = $${vals.length}`); }
  if (customer) { vals.push(Number(customer)); where.push(`m.customer_id = $${vals.length}`); }
  const size = Math.min(100, Math.max(5, Number(per) || 25));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM messages m WHERE ${where.join(" AND ")}`, vals);
  const { rows } = await query(
    `SELECT m.id, m.name, m.email, m.topic, m.subject, left(m.body, 160) AS preview, m.related_reference, m.status, m.created_at FROM messages m
     WHERE ${where.join(" AND ")} ORDER BY m.created_at DESC, m.id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  return { rows: rows.map((x) => ({ ...x, id: Number(x.id) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

// Finds what a reference points to, so the inbox can link a message to its order, submission or request.
export async function findReference(q, ref) {
  if (!ref) return null;
  const tries = [["order", "orders"], ["submission", "distribution_submissions"], ["request", "custom_requests"]];
  for (const [entity, table] of tries) {
    const { rows } = await q(`SELECT id FROM ${table} WHERE reference = $1`, [ref]);
    if (rows[0]) return { entity, id: Number(rows[0].id), reference: ref };
  }
  return null;
}

export async function adminMessage(id) {
  const { query } = await getDb();
  const { rows } = await query(`SELECT * FROM messages WHERE id = $1`, [Number(id)]);
  if (!rows[0]) throw notFound("That message doesn't exist.");
  const m = { ...rows[0], id: Number(rows[0].id), customer_id: rows[0].customer_id === null ? null : Number(rows[0].customer_id) };
  const { rows: emails } = await query(`SELECT id, kind, recipient, subject, status, last_error, sent_at, created_at FROM notifications WHERE ref_type = 'message' AND ref_id = $1 ORDER BY id DESC`, [m.id]);
  return {
    message: { ...m, status_label: MESSAGE_STATUS[m.status] },
    related: await findReference(query, m.related_reference),
    emails: emails.map((e) => ({ ...e, id: Number(e.id) })),
    activity: await activityFor(query, "message", m.id),
    notes: await notesFor(query, "message", m.id),
  };
}

export async function setMessageStatus(id, to, user) {
  if (!MESSAGE_STATUS[to]) throw bad("bad_status", "Unknown status.");
  const db = await getDb();
  return db.tx(async (q) => {
    const { rows } = await q(`SELECT id, status, customer_id FROM messages WHERE id = $1 FOR UPDATE`, [Number(id)]);
    if (!rows[0]) throw notFound("That message doesn't exist.");
    if (rows[0].status === to) return { id: Number(id), status: to };
    await q(`UPDATE messages SET status = $2, updated_at = now() WHERE id = $1`, [Number(id), to]);
    await logActivity(q, { entity: "message", id, customerId: rows[0].customer_id, kind: "status", from: rows[0].status, to, actor: `admin:${user.name}` });
    return { id: Number(id), status: to };
  });
}
