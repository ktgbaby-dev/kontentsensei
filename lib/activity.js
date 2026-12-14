// Activity timeline, internal notes and customer records.
import { getDb } from "./db.js";
import { bad, isEmail, normPhone, notFound, str } from "./http.js";

export async function logActivity(q, { entity, id, customerId = null, kind, from = null, to = null, note = "", actor, isPublic = false }) {
  await q(
    `INSERT INTO activity (entity_type, entity_id, customer_id, kind, from_value, to_value, note, actor, public) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [entity, Number(id), customerId ? Number(customerId) : null, kind, from, to, String(note || "").slice(0, 4000), actor, !!isPublic]);
}

export async function activityFor(q, entity, id, { publicOnly = false } = {}) {
  const { rows } = await q(
    `SELECT id, kind, from_value, to_value, note, actor, public, created_at FROM activity WHERE entity_type = $1 AND entity_id = $2 ${publicOnly ? "AND public" : ""} ORDER BY created_at, id`,
    [entity, Number(id)]);
  return rows.map((r) => ({ ...r, id: Number(r.id), actor: publicOnly ? undefined : r.actor }));
}

// ---------- internal notes (dashboard only) ----------
const NOTE_TABLES = { order: "orders", submission: "distribution_submissions", request: "custom_requests", customer: "customers", message: "messages" };

export async function addNote(entity, id, body, user) {
  if (!NOTE_TABLES[entity]) throw bad("bad_entity", "Unknown record type.");
  const text = typeof body === "string" ? body.replace(/\r\n/g, "\n").trim().slice(0, 4000) : "";
  if (!text) throw bad("required", "Write the note first.", { field: "body" });
  const { query } = await getDb();
  const { rows: exists } = await query(`SELECT 1 FROM ${NOTE_TABLES[entity]} WHERE id = $1`, [Number(id)]);
  if (!exists.length) throw notFound("That record doesn't exist.");
  const { rows } = await query(`INSERT INTO notes (entity_type, entity_id, body, author_id, author_name) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [entity, Number(id), text, user.id, user.name]);
  return { ...rows[0], id: Number(rows[0].id) };
}

export async function notesFor(q, entity, id) {
  const { rows } = await q(`SELECT id, body, author_name, created_at FROM notes WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at DESC, id DESC`, [entity, Number(id)]);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

export async function deleteNote(noteId, user) {
  const { query } = await getDb();
  const r = await query(`DELETE FROM notes WHERE id = $1 AND (author_id = $2 OR $3) RETURNING id`, [Number(noteId), user.id, user.role === "owner"]);
  if (!r.rowCount) throw notFound("That note doesn't exist, or it isn't yours to delete.");
}

// ---------- customers ----------
// Validates the contact details every form collects. `phoneRequired` is true for purchases.
export function cleanContact(b, { phoneRequired = true } = {}) {
  const name = str(b.name, 80);
  if (name.length < 2) throw bad("required", "Enter your name.", { field: "name" });
  const email = str(b.email, 254).toLowerCase();
  if (!isEmail(email)) throw bad("invalid_email", "Enter a valid email address.", { field: "email" });
  const rawPhone = str(b.phone, 40);
  const phone = rawPhone ? normPhone(rawPhone) : "";
  if ((phoneRequired || rawPhone) && !phone) throw bad("invalid_phone", "Enter a valid phone number, with the country code if you're outside Nigeria.", { field: "phone" });
  const country = str(b.country, 60);
  if (!country) throw bad("required", "Choose your country.", { field: "country" });
  return { name, email, phone, country };
}

export async function upsertCustomer(q, { email, name, phone = "", country = "", artist_name = "" }) {
  const { rows } = await q(
    `INSERT INTO customers (email, name, phone, country, artist_name) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name,
       phone = COALESCE(NULLIF(EXCLUDED.phone, ''), customers.phone),
       country = COALESCE(NULLIF(EXCLUDED.country, ''), customers.country),
       artist_name = COALESCE(NULLIF(EXCLUDED.artist_name, ''), customers.artist_name),
       last_activity_at = now(), updated_at = now()
     RETURNING id, (xmax = 0) AS inserted`,
    [email, name, phone, country, artist_name]);
  return { id: Number(rows[0].id), isNew: rows[0].inserted === true };
}
