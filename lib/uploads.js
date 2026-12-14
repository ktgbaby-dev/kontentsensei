// Upload tickets and checks for private files.
//
//   1. createUpload   the browser says what it wants to upload (kind, name, size, type). We check the type and
//                     size against the rules for that kind, create a `files` row (pending) and hand back a
//                     short-lived URL to PUT the bytes to.
//   2. the browser uploads the file directly to storage.
//   3. completeUpload we look at what actually arrived: the size, and the first bytes (so a renamed .exe can't
//                     pass as a .wav). Only then is the file "stored". Bad files are deleted and rejected.
//
// Customer uploads belong to an upload session (a random key the page keeps while the form is open); a file
// can only be attached to a submission by the same session. Files never attached are deleted by the cron.
import { randomBytes } from "node:crypto";
import { getDb } from "./db.js";
import { storageConfig } from "./config.js";
import { HttpError, bad, int, notFound, str } from "./http.js";
import { remove, readHead, stat, uploadTarget, requireStorage, downloadUrl } from "./storage.js";
import { sha256 } from "./util.js";
import { imageSize } from "./media.js";

export const KIND_RULES = {
  audio: { label: "audio file", exts: { wav: ["audio/wav", "audio/x-wav", "audio/wave"], flac: ["audio/flac", "audio/x-flac"], aif: ["audio/aiff", "audio/x-aiff"], aiff: ["audio/aiff", "audio/x-aiff"], mp3: ["audio/mpeg", "audio/mp3"] }, sniff: "audio" },
  artwork: { label: "cover artwork", exts: { jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"] }, sniff: "image" },
  document: { label: "document", exts: { pdf: ["application/pdf"], jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"] }, sniff: "document" },
  product_file: { label: "product file", exts: { pdf: ["application/pdf"], zip: ["application/zip", "application/x-zip-compressed"], docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"], epub: ["application/epub+zip"], mp3: ["audio/mpeg"], wav: ["audio/wav", "audio/x-wav"], mp4: ["video/mp4"], jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"], txt: ["text/plain"], csv: ["text/csv"] }, sniff: "any" },
};
export const MIN_ARTWORK_PX = 1400; // hard floor; 3000 × 3000 is recommended in the guidelines

const CANONICAL_MIME = { wav: "audio/wav", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff", mp3: "audio/mpeg", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", pdf: "application/pdf", zip: "application/zip", docx: KIND_RULES.product_file.exts.docx[0], xlsx: KIND_RULES.product_file.exts.xlsx[0], pptx: KIND_RULES.product_file.exts.pptx[0], epub: "application/epub+zip", mp4: "video/mp4", txt: "text/plain", csv: "text/csv" };

export function publicRules() {
  const lim = storageConfig().limits;
  return Object.fromEntries(Object.entries(KIND_RULES).map(([k, r]) => [k, { extensions: Object.keys(r.exts), max_bytes: lim[k] }]));
}

const safeName = (name) => {
  const base = String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return (base || "file").slice(-80);
};

// What the first bytes say the file is.
export function sniff(buf) {
  const s4 = buf.subarray(0, 4).toString("latin1");
  if (s4 === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WAVE") return "wav";
  if (s4 === "fLaC") return "flac";
  if (s4 === "FORM" && /^AIF[FC]$/.test(buf.subarray(8, 12).toString("latin1"))) return "aiff";
  if (buf.subarray(0, 3).toString("latin1") === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "mp3";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (s4 === "PK\u0003\u0004") return "zip";
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return "mp4";
  if (buf.subarray(0, 2).toString("latin1") === "MZ" || buf.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return "executable";
  return "unknown";
}

const SNIFF_OK = {
  wav: ["wav"], flac: ["flac"], aif: ["aiff"], aiff: ["aiff"], mp3: ["mp3"],
  jpg: ["jpeg"], jpeg: ["jpeg"], png: ["png"], pdf: ["pdf"],
  zip: ["zip"], docx: ["zip"], xlsx: ["zip"], pptx: ["zip"], epub: ["zip"], mp4: ["mp4"],
  txt: ["unknown"], csv: ["unknown"],
};

export async function createUpload({ kind, name, size, type, sessionKey = null, adminId = null, origin }) {
  const cfg = requireStorage();
  const rules = KIND_RULES[kind];
  if (!rules) throw bad("bad_kind", "Unknown file type.");
  if (kind === "product_file" && !adminId) throw new HttpError(403, "forbidden", "Not allowed.");
  if (!adminId && (typeof sessionKey !== "string" || sessionKey.length < 20 || sessionKey.length > 100)) throw bad("no_session", "Please reload the page and try again.");
  const original = str(name, 200);
  const ext = (original.split(".").pop() || "").toLowerCase();
  if (!original.includes(".") || !rules.exts[ext]) throw bad("file_type", `That ${rules.label} type isn't accepted. Use ${Object.keys(rules.exts).map((e) => e.toUpperCase()).join(", ")}.`, { field: kind });
  const bytes = int(size);
  const max = cfg.limits[kind];
  if (!Number.isInteger(bytes) || bytes < 1) throw bad("file_empty", "That file is empty.", { field: kind });
  if (bytes > max) throw bad("file_too_large", `That file is too large. The limit for a ${rules.label} is ${Math.round(max / 1024 / 1024)} MB.`, { field: kind });
  const mime = CANONICAL_MIME[ext];
  const publicId = randomBytes(12).toString("base64url");
  const key = `ks/${kind}/${new Date().toISOString().slice(0, 7)}/${publicId}/${safeName(original)}`;
  const { query } = await getDb();
  const { rows } = await query(
    `INSERT INTO files (public_id, driver, storage_key, kind, original_name, mime, declared_size, session_hash, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [publicId, cfg.driver, key, kind, original, mime, bytes, sessionKey ? sha256(sessionKey) : null, adminId ? `admin:${adminId}` : "customer"]);
  const upload = await uploadTarget(key, { mime, size: bytes, origin });
  return { file: { id: publicId, kind, name: original, size: bytes, mime }, upload, row_id: Number(rows[0].id) };
}

async function reject(file, reason) {
  const { query } = await getDb();
  await remove(file.storage_key).catch(() => {});
  await query(`UPDATE files SET status = 'rejected', reject_reason = $2, deleted_at = now() WHERE id = $1`, [file.id, reason]);
  throw new HttpError(422, "file_rejected", reason, { field: file.kind });
}

export async function completeUpload(publicId, { sessionKey = null, adminId = null } = {}) {
  requireStorage();
  const { query } = await getDb();
  const { rows } = await query(`SELECT * FROM files WHERE public_id = $1`, [str(publicId, 40)]);
  const file = rows[0];
  if (!file) throw notFound("We couldn't find that upload. Please try again.");
  const mine = adminId ? true : file.session_hash && sessionKey && file.session_hash === sha256(sessionKey);
  if (!mine) throw notFound("We couldn't find that upload. Please try again.");
  if (file.status === "stored") return publicFile(file);
  if (file.status !== "pending") throw new HttpError(409, "upload_closed", file.reject_reason || "This upload can't be used. Please upload the file again.");
  const s = await stat(file.storage_key);
  if (!s) throw new HttpError(409, "upload_missing", "The file didn't finish uploading. Please try again.");
  if (s.size > Number(file.declared_size) || s.size < 1) return reject(file, "The uploaded file doesn't match the size we expected. Please upload it again.");
  const ext = (file.original_name.split(".").pop() || "").toLowerCase();
  const head = await readHead(file.storage_key, 65536);
  const found = sniff(head);
  if (found === "executable") return reject(file, "That file type isn't allowed.");
  if (KIND_RULES[file.kind].sniff !== "any" || ["jpg", "jpeg", "png", "pdf", "wav", "mp3"].includes(ext)) {
    if (!(SNIFF_OK[ext] || []).includes(found)) return reject(file, `That file doesn't look like a real .${ext} file. Export it again and upload the new file.`);
  }
  let width = null, height = null;
  if (file.kind === "artwork") {
    ({ width, height } = imageSize(head, found === "png" ? "image/png" : "image/jpeg"));
    if (width && height) {
      if (width !== height) return reject(file, `Cover artwork must be square. This image is ${width} × ${height} pixels.`);
      if (width < MIN_ARTWORK_PX) return reject(file, `Cover artwork is too small (${width} × ${height}). Use at least ${MIN_ARTWORK_PX} × ${MIN_ARTWORK_PX} pixels; 3000 × 3000 is recommended.`);
    }
  }
  const { rows: upd } = await query(`UPDATE files SET status = 'stored', size = $2, width = $3, height = $4, completed_at = now() WHERE id = $1 AND status = 'pending' RETURNING *`, [file.id, s.size, width, height]);
  return publicFile(upd[0] || file);
}

export const publicFile = (f) => ({ id: f.public_id, kind: f.kind, name: f.original_name, size: Number(f.size ?? f.declared_size), mime: f.mime, status: f.status, width: f.width, height: f.height });

// Files a customer uploaded in this session, ready to be attached (stored, not attached yet).
export async function sessionFiles(q, sessionKey, publicIds) {
  const ids = [...new Set(publicIds.filter(Boolean).map((x) => String(x).slice(0, 40)))];
  if (!ids.length) return new Map();
  if (typeof sessionKey !== "string" || sessionKey.length < 20) throw bad("no_session", "Please reload the page and upload your files again.");
  const { rows } = await q(`SELECT * FROM files WHERE public_id = ANY($1::text[]) AND session_hash = $2`, [ids, sha256(sessionKey)]);
  const map = new Map(rows.map((r) => [r.public_id, r]));
  for (const id of ids) {
    const f = map.get(id);
    if (!f) throw bad("file_missing", "One of your files couldn't be found. Please upload it again.");
    if (f.status !== "stored") throw bad("file_not_ready", `"${f.original_name}" hasn't finished uploading yet.`);
  }
  return map;
}

export async function linkFiles(q, ids) {
  if (ids.length) await q(`UPDATE files SET linked_at = COALESCE(linked_at, now()) WHERE id = ANY($1::bigint[])`, [ids.map(Number)]);
}

export async function fileLink(fileRow, { origin, inline = false } = {}) {
  if (!fileRow || fileRow.status !== "stored") throw notFound("That file isn't available.");
  return downloadUrl(fileRow.storage_key, { name: fileRow.original_name, mime: fileRow.mime, inline, origin });
}

// Cron: delete uploads nobody attached to anything within two days (abandoned forms, replaced files).
export async function cleanOrphans({ olderThanHours = 48, limit = 100 } = {}) {
  const { query } = await getDb();
  const cutoff = new Date(Date.now() - olderThanHours * 3_600_000).toISOString();
  const { rows } = await query(`SELECT id, storage_key FROM files WHERE linked_at IS NULL AND status IN ('pending', 'stored') AND created_at < $1 ORDER BY id LIMIT $2`, [cutoff, limit]);
  let removed = 0;
  for (const f of rows) {
    try {
      await remove(f.storage_key);
      await query(`UPDATE files SET status = 'deleted', deleted_at = now() WHERE id = $1`, [f.id]);
      removed++;
    } catch (err) {
      console.error(JSON.stringify({ event: "orphan_cleanup_failed", id: Number(f.id), message: err.message }));
    }
  }
  return { removed };
}
