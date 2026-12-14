// Music distribution submissions.
//
//   create     validate everything -> customer + order (pending payment) + submission (payment_pending) +
//              tracks + files, in ONE transaction; the caller then starts the Paystack payment.
//   paid       payments.js moves the submission to "submitted" when the payment is verified.
//   review     the owner moves it through Under review / Action required / Approved / Processing / Completed /
//              Rejected. Paying never approves a release by itself.
//   corrections when the owner asks for changes, the artist edits the same submission and sends it back.
//
// Nothing here talks to Spotify, Apple Music or any other store: there is no such integration. "Processing" and
// "Completed" are the owner's own updates about work done outside this system.
import { getDb } from "./db.js";
import { HttpError, bad, isDate, notFound, str } from "./http.js";
import { purchasable } from "./catalog.js";
import { cleanContact, logActivity, upsertCustomer, activityFor, notesFor } from "./activity.js";
import { getSettings } from "./settings.js";
import { insertOrder, itemFrom, loadOrder, tokenOk, ORDER_STATUS } from "./orders.js";
import { linkFiles, sessionFiles, fileLink, publicFile } from "./uploads.js";
import { enqueue, enqueueOwner } from "./notifications.js";
import { SUBMISSION_STATUS } from "./templates.js";
import { longText, newSubmissionRef, newToken } from "./util.js";
import { now } from "./clock.js";

export { SUBMISSION_STATUS };
export const RELEASE_TYPES = { single: "Single", ep: "EP", album: "Album" };
export const LINK_KEYS = ["spotify", "apple_music", "audiomack", "youtube", "instagram", "tiktok", "website"];

// The owner's review flow. payment_pending only leaves through a verified payment (or a rejection of spam).
export const SUBMISSION_FLOW = {
  payment_pending: ["rejected"],
  submitted: ["under_review", "action_required", "approved", "rejected"],
  under_review: ["action_required", "approved", "rejected"],
  action_required: ["under_review", "rejected"],
  approved: ["processing", "completed", "action_required", "rejected"],
  processing: ["completed", "action_required"],
  completed: ["processing"],
  rejected: ["under_review"],
};
// How the linked order follows the submission.
const ORDER_FOLLOWS = { under_review: "processing", action_required: "awaiting_customer", approved: "in_progress", processing: "in_progress", completed: "completed" };

const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{2}\d{5}$/;
const yes = (v) => v === true || v === "true" || v === "yes" || v === 1;

function lagosToday(nowMs) {
  return new Date(nowMs + 3_600_000).toISOString().slice(0, 10);
}
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

// Validates the release, the tracks and which files they use. Returns clean values plus the file ids it needs.
export function cleanRelease(b, { settings, maxTracks, nowMs }) {
  const rel = b.release || {};
  const title = str(rel.title, 150);
  if (!title) throw bad("required", "Enter the release title.", { field: "release.title" });
  const type = RELEASE_TYPES[rel.type] ? rel.type : null;
  if (!type) throw bad("required", "Choose the release type.", { field: "release.type" });
  const primary = str(rel.primary_genre, 40);
  if (!settings.distribution.genres.includes(primary)) throw bad("required", "Choose the primary genre.", { field: "release.primary_genre" });
  const secondary = str(rel.secondary_genre, 40);
  if (secondary && (!settings.distribution.genres.includes(secondary) || secondary === primary)) throw bad("invalid_choice", "Choose a different secondary genre, or leave it empty.", { field: "release.secondary_genre" });
  const date = str(rel.release_date, 10);
  const earliest = addDays(lagosToday(nowMs), settings.distribution.min_lead_days);
  if (!isDate(date)) throw bad("required", "Choose the release date.", { field: "release.release_date" });
  if (date < earliest) throw bad("too_soon", `Choose a release date on or after ${earliest} so there is time to review and deliver it.`, { field: "release.release_date" });
  if (date > addDays(lagosToday(nowMs), 730)) throw bad("too_far", "Choose a release date within the next two years.", { field: "release.release_date" });
  const language = str(rel.language, 40);
  if (!language) throw bad("required", "Enter the language of the lyrics (or Instrumental).", { field: "release.language" });
  const copyright = str(rel.copyright_holder, 120);
  if (!copyright) throw bad("required", "Enter who owns the recording rights, as it should appear in the ℗ line.", { field: "release.copyright_holder" });
  if (!yes(b.rights_confirmed)) throw bad("rights_required", "Please confirm you own or control the rights to this release.", { field: "rights_confirmed" });

  const links = {};
  for (const k of LINK_KEYS) {
    const v = str(b.artist?.links?.[k], 300);
    if (!v) continue;
    try { const u = new URL(v); if (!/^https?:$/.test(u.protocol)) throw 0; links[k] = u.toString(); } catch { throw bad("invalid_url", "Use full links that start with https://", { field: `artist.links.${k}` }); }
  }

  const list = Array.isArray(b.tracks) ? b.tracks : [];
  if (!list.length) throw bad("required", "Add at least one track.", { field: "tracks" });
  const limit = maxTracks || 50;
  if (list.length > limit) throw bad("too_many_tracks", `Your package covers up to ${limit} track${limit === 1 ? "" : "s"}. Remove some tracks or choose a bigger package.`, { field: "tracks" });
  if (type === "single" && list.length > 3) throw bad("too_many_tracks", "A single can have up to 3 tracks. Choose EP or Album for more.", { field: "release.type" });
  if (type !== "single" && list.length < 2) throw bad("too_few_tracks", `An ${RELEASE_TYPES[type]} needs at least 2 tracks. Choose Single for one track.`, { field: "release.type" });
  const isrcs = new Set();
  const tracks = list.map((t, i) => {
    const n = i + 1;
    const f = (k) => `tracks.${i}.${k}`;
    const tt = str(t?.title, 150);
    if (!tt) throw bad("required", `Enter a title for track ${n}.`, { field: f("title") });
    const artist = str(t?.primary_artist, 150);
    if (!artist) throw bad("required", `Enter the primary artist for track ${n}.`, { field: f("primary_artist") });
    const writers = str(t?.songwriters, 400);
    if (!writers) throw bad("required", `List the songwriters for track ${n}.`, { field: f("songwriters") });
    let isrc = str(t?.isrc, 20).toUpperCase().replace(/[-\s]/g, "");
    if (isrc && !ISRC.test(isrc)) throw bad("invalid_isrc", `The ISRC for track ${n} doesn't look right. It has 12 characters, like NGABC2600001. Leave it empty if you don't have one.`, { field: f("isrc") });
    if (isrc && isrcs.has(isrc)) throw bad("invalid_isrc", `Track ${n} has the same ISRC as another track.`, { field: f("isrc") });
    if (isrc) isrcs.add(isrc);
    const audio = str(t?.audio_file, 40);
    if (!audio) throw bad("required", `Upload the audio file for track ${n}.`, { field: f("audio_file") });
    return { track_number: n, title: tt, version: str(t?.version, 80), primary_artist: artist, featured_artists: str(t?.featured_artists, 300), songwriters: writers, producers: str(t?.producers, 400), isrc: isrc || null, explicit: yes(t?.explicit), audio_file: audio };
  });
  const artwork = str(b.artwork_file, 40);
  if (!artwork) throw bad("required", "Upload your cover artwork.", { field: "artwork_file" });
  const docs = (Array.isArray(b.documents) ? b.documents : []).slice(0, 5).map((d) => ({ file: str(d?.file, 40), label: str(d?.label, 120) })).filter((d) => d.file);
  return {
    release: { title, type, primary_genre: primary, secondary_genre: secondary, release_date: date, language, explicit: yes(rel.explicit) || tracks.some((t) => t.explicit), copyright_holder: copyright },
    artist: { bio: longText(b.artist?.bio, 3000), links },
    tracks, artwork, docs,
  };
}

function cleanArtist(b) {
  const a = b.artist || {};
  let contact;
  try {
    contact = cleanContact({ name: a.artist_name, email: a.email, phone: a.phone, country: a.country });
  } catch (err) {
    // Point the error at the form's own field names (the artist name is the "name" here).
    if (err.extra?.field === "name") { err.message = "Enter the artist name."; err.extra.field = "artist.artist_name"; }
    else if (err.extra?.field) err.extra.field = `artist.${err.extra.field}`;
    throw err;
  }
  return { artist_name: contact.name, legal_name: str(a.legal_name, 120), email: contact.email, phone: contact.phone, country: contact.country, record_label: str(a.record_label, 120) };
}

async function saveTracksAndFiles(q, subId, clean, files, { existing = new Map() } = {}) {
  const fileId = (pid) => (files.get(pid) || existing.get(pid))?.id;
  const usedIds = [];
  await q(`DELETE FROM tracks WHERE submission_id = $1`, [subId]);
  for (const t of clean.tracks) {
    const audio = files.get(t.audio_file) || existing.get(t.audio_file);
    if (!audio || audio.kind !== "audio") throw bad("file_missing", `Upload the audio file for track ${t.track_number} again.`, { field: `tracks.${t.track_number - 1}.audio_file` });
    usedIds.push(audio.id);
    await q(`INSERT INTO tracks (submission_id, track_number, title, version, primary_artist, featured_artists, songwriters, producers, isrc, explicit, audio_file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [subId, t.track_number, t.title, t.version, t.primary_artist, t.featured_artists, t.songwriters, t.producers, t.isrc, t.explicit, audio.id]);
  }
  const art = files.get(clean.artwork) || existing.get(clean.artwork);
  if (!art || art.kind !== "artwork") throw bad("file_missing", "Upload your cover artwork again.", { field: "artwork_file" });
  usedIds.push(art.id);
  await q(`UPDATE distribution_submissions SET artwork_file_id = $2 WHERE id = $1`, [subId, art.id]);
  await q(`DELETE FROM submission_documents WHERE submission_id = $1`, [subId]);
  for (const d of clean.docs) {
    const doc = files.get(d.file) || existing.get(d.file);
    if (!doc || doc.kind !== "document") throw bad("file_missing", "One of your documents needs to be uploaded again.", { field: "documents" });
    usedIds.push(doc.id);
    await q(`INSERT INTO submission_documents (submission_id, file_id, label) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [subId, doc.id, d.label]);
  }
  await linkFiles(q, usedIds);
  return fileId;
}

const fileRefs = (clean) => [...clean.tracks.map((t) => t.audio_file), clean.artwork, ...clean.docs.map((d) => d.file)];

export async function createSubmission(b, { nowMs = now() } = {}) {
  const settings = await getSettings();
  const artist = cleanArtist(b);
  const clientKey = typeof b.client_key === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(b.client_key) ? b.client_key : null;
  const db = await getDb();
  if (clientKey) {
    const existing = await loadOrder(db.query, "o.client_key = $1", [clientKey]);
    if (existing) {
      if (existing.customer_email !== artist.email) throw new HttpError(409, "duplicate_request", "This form was already sent. Please reload the page.");
      const { rows } = await db.query(`SELECT * FROM distribution_submissions WHERE order_id = $1`, [existing.id]);
      return { order: existing, submission: rows[0], duplicate: true };
    }
  }
  return db.tx(async (q) => {
    const { product, pkg, price, maxTracks } = await purchasable(q, { slug: b.product, packageId: b.package_id, quantity: 1, expectType: "distribution" });
    const clean = cleanRelease(b, { settings, maxTracks, nowMs });
    const files = await sessionFiles(q, b.session_key, fileRefs(clean));
    for (const f of files.values()) if (f.linked_at) throw bad("file_used", `"${f.original_name}" is already part of another submission. Upload it again.`);
    const customer = await upsertCustomer(q, { email: artist.email, name: artist.legal_name || artist.artist_name, phone: artist.phone, country: artist.country, artist_name: artist.artist_name });
    const contact = { name: artist.legal_name || artist.artist_name, email: artist.email, phone: artist.phone, country: artist.country };
    const order = await insertOrder(q, {
      customerId: customer.id, contact, productType: "distribution", price, item: itemFrom(product, pkg), clientKey,
      intake: [{ key: "release", label: "Release", value: `${clean.release.title} (${RELEASE_TYPES[clean.release.type]}, ${clean.tracks.length} track${clean.tracks.length === 1 ? "" : "s"})` }],
      expiresAt: new Date(nowMs + settings.commerce.unpaid_expiry_days * 86_400_000).toISOString(),
    });
    let reference = newSubmissionRef();
    for (let i = 0; i < 5 && (await q(`SELECT 1 FROM distribution_submissions WHERE reference = $1`, [reference])).rows.length; i++) reference = newSubmissionRef();
    const r = clean.release;
    const { rows } = await q(
      `INSERT INTO distribution_submissions (reference, access_token, order_id, customer_id, product_id, package_id, service_name, max_tracks,
         artist_name, legal_name, email, phone, country, record_label, release_title, release_type, primary_genre, secondary_genre, release_date, language, explicit,
         artist_bio, artist_links, copyright_holder, rights_confirmed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::text::jsonb,$24,now()) RETURNING *`,
      [reference, newToken(), order.id, customer.id, product.id, pkg?.id ?? null, `${product.name}${pkg ? ` · ${pkg.name}` : ""}`, maxTracks,
        artist.artist_name, artist.legal_name, artist.email, artist.phone, artist.country, artist.record_label, r.title, r.type, r.primary_genre, r.secondary_genre, r.release_date, r.language, r.explicit,
        clean.artist.bio, JSON.stringify(clean.artist.links), r.copyright_holder]);
    const sub = rows[0];
    await saveTracksAndFiles(q, sub.id, clean, files);
    await logActivity(q, { entity: "order", id: order.id, customerId: customer.id, kind: "created", to: "pending_payment", note: `Distribution order placed for "${r.title}"`, actor: "customer", isPublic: true });
    await logActivity(q, { entity: "submission", id: sub.id, customerId: customer.id, kind: "created", to: "payment_pending", note: "Release details and files received; waiting for payment", actor: "customer", isPublic: true });
    return { order, submission: sub, duplicate: false };
  });
}

// ---------- the artist's submission page ----------
async function filesOf(q, sub) {
  const { rows: tr } = await q(`SELECT t.*, f.public_id, f.original_name, f.size, f.mime, f.status AS file_status, f.kind FROM tracks t LEFT JOIN files f ON f.id = t.audio_file_id WHERE t.submission_id = $1 ORDER BY t.track_number`, [sub.id]);
  const { rows: art } = await q(`SELECT * FROM files WHERE id = $1`, [sub.artwork_file_id]);
  const { rows: docs } = await q(`SELECT d.label, f.* FROM submission_documents d JOIN files f ON f.id = d.file_id WHERE d.submission_id = $1 ORDER BY f.id`, [sub.id]);
  return { tracks: tr, artwork: art[0] || null, docs };
}

export async function loadSubmission(q, where, params, { lock = false } = {}) {
  const { rows } = await q(`SELECT * FROM distribution_submissions s WHERE ${where} ${lock ? "FOR UPDATE" : ""}`, params);
  if (!rows[0]) return null;
  const s = rows[0];
  for (const k of ["id", "order_id", "customer_id", "product_id", "package_id", "artwork_file_id"]) if (s[k] !== null) s[k] = Number(s[k]);
  return s;
}

export async function publicSubmission(reference, token, { origin } = {}) {
  const db = await getDb();
  const sub = await loadSubmission(db.query, "s.reference = $1", [str(reference, 20).toUpperCase()]);
  if (!sub || !tokenOk(sub.access_token, token)) throw notFound("We couldn't find that submission. Check the link in your email.");
  const f = await filesOf(db.query, sub);
  const order = sub.order_id ? await loadOrder(db.query, "o.id = $1", [sub.order_id]) : null;
  const settings = await getSettings();
  const timeline = await activityFor(db.query, "submission", sub.id, { publicOnly: true });
  return {
    reference: sub.reference, status: sub.status, status_label: SUBMISSION_STATUS[sub.status], service_name: sub.service_name, max_tracks: sub.max_tracks, revision: sub.revision,
    editable: sub.status === "action_required", action_message: sub.status === "action_required" ? sub.action_message : null,
    rejection_reason: sub.status === "rejected" ? sub.rejection_reason : null, completion_note: sub.status === "completed" ? sub.completion_note : null,
    artist: { artist_name: sub.artist_name, legal_name: sub.legal_name, email: sub.email, phone: sub.phone, country: sub.country, record_label: sub.record_label, bio: sub.artist_bio, links: sub.artist_links },
    release: { title: sub.release_title, type: sub.release_type, primary_genre: sub.primary_genre, secondary_genre: sub.secondary_genre, release_date: sub.release_date, language: sub.language, explicit: sub.explicit, copyright_holder: sub.copyright_holder },
    tracks: f.tracks.map((t) => ({ track_number: t.track_number, title: t.title, version: t.version, primary_artist: t.primary_artist, featured_artists: t.featured_artists, songwriters: t.songwriters, producers: t.producers, isrc: t.isrc, explicit: t.explicit, audio: t.public_id ? { id: t.public_id, name: t.original_name, size: Number(t.size) } : null })),
    artwork: f.artwork ? publicFile(f.artwork) : null,
    documents: f.docs.map((d) => ({ ...publicFile(d), label: d.label })),
    order: order ? { reference: order.reference, token: order.access_token, payment_status: order.payment_status, status: order.status, total_kobo: order.total_kobo, can_pay: order.status === "pending_payment" } : null,
    submitted_at: sub.submitted_at, created_at: sub.created_at,
    timeline: timeline.map((t) => ({ kind: t.kind, to: t.to_value, label: t.kind === "status" ? SUBMISSION_STATUS[t.to_value] || t.to_value : null, note: t.note, at: t.created_at })),
    genres: settings.distribution.genres, min_lead_days: settings.distribution.min_lead_days,
    help: { email: settings.business.email, whatsapp: settings.business.whatsapp },
  };
}

// The artist sends the submission back after the owner asked for changes.
export async function resubmit(reference, token, b, { nowMs = now(), origin } = {}) {
  const db = await getDb();
  const settings = await getSettings();
  const out = await db.tx(async (q) => {
    const sub = await loadSubmission(q, "s.reference = $1", [str(reference, 20).toUpperCase()], { lock: true });
    if (!sub || !tokenOk(sub.access_token, token)) throw notFound("We couldn't find that submission.");
    if (sub.status !== "action_required") throw new HttpError(409, "not_editable", "This submission can't be changed right now.");
    const artist = cleanArtist(b);
    const clean = cleanRelease(b, { settings, maxTracks: sub.max_tracks, nowMs: Math.min(nowMs, new Date(sub.created_at).getTime()) });
    const current = await filesOf(q, sub);
    const existing = new Map();
    for (const t of current.tracks) if (t.public_id) existing.set(t.public_id, { id: Number(t.audio_file_id), kind: "audio" });
    if (current.artwork) existing.set(current.artwork.public_id, { id: Number(current.artwork.id), kind: "artwork" });
    for (const d of current.docs) existing.set(d.public_id, { id: Number(d.id), kind: "document" });
    const fresh = fileRefs(clean).filter((id) => !existing.has(id));
    const files = await sessionFiles(q, b.session_key, fresh);
    for (const f of files.values()) if (f.linked_at) throw bad("file_used", `"${f.original_name}" is already part of another submission. Upload it again.`);
    const r = clean.release;
    await q(`UPDATE distribution_submissions SET artist_name = $2, legal_name = $3, phone = $4, country = $5, record_label = $6, release_title = $7, release_type = $8, primary_genre = $9, secondary_genre = $10,
               release_date = $11, language = $12, explicit = $13, artist_bio = $14, artist_links = $15::text::jsonb, copyright_holder = $16, rights_confirmed_at = now(),
               artist_message = $17, status = 'submitted', revision = revision + 1, submitted_at = now(), updated_at = now() WHERE id = $1`,
      [sub.id, artist.artist_name, artist.legal_name, artist.phone, artist.country, artist.record_label, r.title, r.type, r.primary_genre, r.secondary_genre, r.release_date, r.language, r.explicit, clean.artist.bio, JSON.stringify(clean.artist.links), r.copyright_holder, longText(b.message, 2000)]);
    await saveTracksAndFiles(q, sub.id, clean, files, { existing });
    await logActivity(q, { entity: "submission", id: sub.id, customerId: sub.customer_id, kind: "customer_update", from: "action_required", to: "submitted", note: longText(b.message, 2000) || "Updated details sent back for review", actor: "customer", isPublic: true });
    if (sub.order_id) {
      const order = await loadOrder(q, "o.id = $1", [sub.order_id], { lock: true });
      if (order?.status === "awaiting_customer") {
        await q(`UPDATE orders SET status = 'processing', updated_at = now() WHERE id = $1`, [order.id]);
        await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: "awaiting_customer", to: "processing", note: "The artist sent the corrected release", actor: "system", isPublic: true });
      }
    }
    const { rows: rev } = await q(`SELECT revision FROM distribution_submissions WHERE id = $1`, [sub.id]);
    await enqueueOwner(q, settings, { flag: "new_submission", kind: "owner_submission", refType: "submission", refId: sub.id, dedupeKey: `owner_submission:${sub.id}:rev${rev[0].revision}`, payload: { kind: "resubmitted" } });
    return sub;
  });
  return out;
}

// ---------- owner ----------
export async function adminSubmissions({ search = "", status = "", page = 1, per = 25, customer = null } = {}) {
  const { query } = await getDb();
  const where = ["true"], vals = [];
  const s = str(search, 80);
  if (s) { vals.push(`%${s}%`); where.push(`(s.reference ILIKE $${vals.length} OR s.artist_name ILIKE $${vals.length} OR s.release_title ILIKE $${vals.length} OR s.email ILIKE $${vals.length})`); }
  if (status === "open") where.push(`s.status IN ('submitted', 'under_review', 'action_required', 'approved', 'processing')`);
  else if (status === "pending_review") where.push(`s.status IN ('submitted', 'under_review')`);
  else if (SUBMISSION_STATUS[status]) { vals.push(status); where.push(`s.status = $${vals.length}`); }
  if (customer) { vals.push(Number(customer)); where.push(`s.customer_id = $${vals.length}`); }
  const size = Math.min(100, Math.max(5, Number(per) || 25));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM distribution_submissions s WHERE ${where.join(" AND ")}`, vals);
  const { rows } = await query(
    `SELECT s.id, s.reference, s.status, s.artist_name, s.release_title, s.release_type, s.release_date, s.primary_genre, s.service_name, s.revision, s.created_at, s.submitted_at,
       o.reference AS order_reference, o.payment_status, o.total_kobo, (SELECT count(*)::int FROM tracks t WHERE t.submission_id = s.id) AS track_count
     FROM distribution_submissions s LEFT JOIN orders o ON o.id = s.order_id WHERE ${where.join(" AND ")}
     ORDER BY COALESCE(s.submitted_at, s.created_at) DESC, s.id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, vals);
  return { rows: rows.map((r) => ({ ...r, id: Number(r.id) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

export async function adminSubmission(id, { origin } = {}) {
  const { query } = await getDb();
  const sub = await loadSubmission(query, "s.id = $1", [Number(id)]);
  if (!sub) throw notFound("That submission doesn't exist.");
  const f = await filesOf(query, sub);
  const order = sub.order_id ? await loadOrder(query, "o.id = $1", [sub.order_id]) : null;
  const { rows: emails } = await query(`SELECT id, kind, recipient, subject, status, last_error, sent_at, created_at FROM notifications WHERE ref_type = 'submission' AND ref_id = $1 ORDER BY id DESC`, [sub.id]);
  const fileOut = (row) => (row && row.public_id ? { id: row.public_id, name: row.original_name, size: Number(row.size ?? row.declared_size), status: row.file_status || row.status, mime: row.mime, width: row.width, height: row.height } : null);
  return {
    submission: { ...sub, access_token: undefined, status_label: SUBMISSION_STATUS[sub.status], next: SUBMISSION_FLOW[sub.status] || [] },
    customer_link: `/submission?ref=${encodeURIComponent(sub.reference)}&t=${encodeURIComponent(sub.access_token)}`,
    tracks: f.tracks.map((t) => ({ id: Number(t.id), track_number: t.track_number, title: t.title, version: t.version, primary_artist: t.primary_artist, featured_artists: t.featured_artists, songwriters: t.songwriters, producers: t.producers, isrc: t.isrc, explicit: t.explicit, audio: fileOut({ ...t, file_status: t.file_status }) })),
    artwork: fileOut(f.artwork), documents: f.docs.map((d) => ({ ...fileOut(d), label: d.label })),
    order: order ? { id: order.id, reference: order.reference, status: order.status, status_label: ORDER_STATUS[order.status], payment_status: order.payment_status, total_kobo: order.total_kobo, paid_at: order.paid_at } : null,
    emails: emails.map((e) => ({ ...e, id: Number(e.id) })),
    activity: await activityFor(query, "submission", sub.id),
    notes: await notesFor(query, "submission", sub.id),
  };
}

export async function setSubmissionStatus(id, to, { message = "", user } = {}) {
  const db = await getDb();
  const settings = await getSettings();
  const text = longText(message, 4000);
  return db.tx(async (q) => {
    const sub = await loadSubmission(q, "s.id = $1", [Number(id)], { lock: true });
    if (!sub) throw notFound("That submission doesn't exist.");
    if (!(SUBMISSION_FLOW[sub.status] || []).includes(to)) throw new HttpError(409, "bad_transition", `A submission that is "${SUBMISSION_STATUS[sub.status]}" can't be moved to "${SUBMISSION_STATUS[to] || to}".`);
    if (to === "action_required" && !text) throw bad("required", "Tell the artist exactly what to change.", { field: "message" });
    if (to === "rejected" && !text) throw bad("required", "Give the reason for rejecting this release.", { field: "message" });
    await q(`UPDATE distribution_submissions SET status = $2, action_message = CASE WHEN $2 = 'action_required' THEN $3 ELSE action_message END,
               rejection_reason = CASE WHEN $2 = 'rejected' THEN $3 ELSE rejection_reason END, completion_note = CASE WHEN $2 = 'completed' THEN NULLIF($3, '') ELSE completion_note END,
               completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END, updated_at = now() WHERE id = $1`, [sub.id, to, text]);
    await logActivity(q, { entity: "submission", id: sub.id, customerId: sub.customer_id, kind: "status", from: sub.status, to, note: text, actor: `admin:${user.name}`, isPublic: true });
    // The linked order follows along, so the order list stays truthful.
    if (sub.order_id) {
      const order = await loadOrder(q, "o.id = $1", [sub.order_id], { lock: true });
      const follow = ORDER_FOLLOWS[to];
      if (order && order.payment_status === "paid" && follow && order.status !== follow && !["cancelled", "refunded"].includes(order.status)) {
        await q(`UPDATE orders SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END, updated_at = now() WHERE id = $1`, [order.id, follow]);
        await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to: follow, note: `Release ${SUBMISSION_STATUS[to].toLowerCase()}`, actor: `admin:${user.name}`, isPublic: true });
      }
      if (order && to === "rejected" && order.payment_status === "paid") {
        await q(`UPDATE orders SET needs_attention = $2, updated_at = now() WHERE id = $1`, [order.id, "The release was rejected. Decide whether to refund this order."]);
      }
    }
    const always = to === "action_required";
    if (always || settings.notifications.customer_submission_status[to]) {
      const { rows: n } = await q(`SELECT count(*)::int AS n FROM activity WHERE entity_type = 'submission' AND entity_id = $1 AND kind = 'status'`, [sub.id]);
      await enqueue(q, { kind: "submission_status", refType: "submission", refId: sub.id, recipient: sub.email, dedupeKey: `submission_status:${sub.id}:${to}:${n[0].n}`, payload: { status: to, message: text } });
    }
    return { id: sub.id, status: to };
  });
}

// Short-lived links to the artist's files, for the owner (play or download).
export async function submissionFileLink(subId, publicId, { origin, inline = false } = {}) {
  const { query } = await getDb();
  const { rows } = await query(
    `SELECT f.* FROM files f WHERE f.public_id = $2 AND (
       f.id IN (SELECT audio_file_id FROM tracks WHERE submission_id = $1) OR f.id = (SELECT artwork_file_id FROM distribution_submissions WHERE id = $1)
       OR f.id IN (SELECT file_id FROM submission_documents WHERE submission_id = $1))`, [Number(subId), str(publicId, 40)]);
  if (!rows.length) throw notFound("That file isn't part of this submission.");
  return fileLink(rows[0], { origin, inline });
}

export const submissionMeta = () => ({ release_types: RELEASE_TYPES, link_keys: LINK_KEYS });

