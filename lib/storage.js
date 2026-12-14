// Private object storage behind one small interface, so the rest of the app never cares where bytes live.
//
//   uploadTarget(key, {mime, size})  where the BROWSER sends the file (a short-lived presigned PUT URL)
//   stat(key)                        size of a stored object, or null
//   readHead(key, n)                 the first n bytes (to check what a file really is)
//   downloadUrl(key, {name})         a short-lived URL the browser can download or play from
//   remove(key)
//
// vercel-blob: a PRIVATE Vercel Blob store. Presigned URLs (issueSignedToken + presignUrl) let the browser
//   upload and download directly, so big audio files never pass through a serverless function.
// local: a folder on this computer, for development and tests. Its URLs are signed with SESSION_SECRET and
//   served by /api/storage/local (which refuses to work unless the local driver is active).
import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, open, stat as fsStat, unlink, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { env, storageConfig } from "./config.js";
import { HttpError } from "./http.js";

const UPLOAD_WINDOW_MS = 60 * 60_000;
const DOWNLOAD_WINDOW_MS = 10 * 60_000;
const BLOB_API_VERSION = env("VERCEL_BLOB_API_VERSION_OVERRIDE", "13");

export function requireStorage() {
  const cfg = storageConfig();
  if (!cfg.configured) throw new HttpError(503, "storage_not_configured", "File uploads aren't available yet. Please try again later or contact us.");
  return cfg;
}

// ---------------------------------------------------------------- local driver helpers
const localRoot = () => resolve(storageConfig().localDir);
function localPath(key) {
  const root = localRoot();
  const p = resolve(root, ...String(key).split("/"));
  if (!p.startsWith(root + sep)) throw new HttpError(400, "bad_key", "Bad file key.");
  return p;
}
function sign(parts) {
  const secret = env("SESSION_SECRET");
  if (secret.length < 32) throw new HttpError(503, "not_configured", "SESSION_SECRET is not set.");
  return createHmac("sha256", secret).update(parts.join("\n")).digest("base64url");
}
function sigOk(expected, given) {
  const a = Buffer.from(String(expected)), b = Buffer.from(String(given || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- vercel blob helpers
async function blob() { return import("@vercel/blob"); }

export async function uploadTarget(key, { mime, size, origin }) {
  const cfg = requireStorage();
  if (cfg.driver === "vercel-blob") {
    const { issueSignedToken, presignUrl, parseStoreIdFromDelegationToken } = await blob();
    const validUntil = Date.now() + UPLOAD_WINDOW_MS;
    const signed = await issueSignedToken({ token: cfg.token, pathname: key, operations: ["put"], validUntil, allowedContentTypes: [mime], maximumSizeInBytes: size });
    const { presignedUrl } = await presignUrl(signed, { operation: "put", access: "private", pathname: key, validUntil, allowedContentTypes: [mime], maximumSizeInBytes: size, addRandomSuffix: false, allowOverwrite: false });
    return {
      method: "PUT", url: presignedUrl,
      headers: {
        "x-api-version": BLOB_API_VERSION,
        "x-vercel-blob-store-id": parseStoreIdFromDelegationToken(signed.delegationToken),
        "x-vercel-blob-access": "private",
        "x-content-type": mime,
        "x-content-length": String(size),
      },
    };
  }
  const exp = Date.now() + UPLOAD_WINDOW_MS;
  const sig = sign(["put", key, exp, size, mime]);
  const q = new URLSearchParams({ key, exp: String(exp), size: String(size), mime, sig });
  return { method: "PUT", url: `${origin}/api/storage/local?${q}`, headers: { "Content-Type": mime } };
}

export async function stat(key) {
  const cfg = requireStorage();
  if (cfg.driver === "vercel-blob") {
    const { head, BlobNotFoundError } = await blob();
    try {
      const h = await head(key, { token: cfg.token });
      return { size: Number(h.size), contentType: h.contentType };
    } catch (err) {
      if (err instanceof BlobNotFoundError || /not.?found/i.test(err?.message || "")) return null;
      throw err;
    }
  }
  try { const s = await fsStat(localPath(key)); return { size: s.size }; } catch { return null; }
}

export async function readHead(key, n = 65536) {
  const cfg = requireStorage();
  if (cfg.driver === "vercel-blob") {
    const url = await downloadUrl(key, { fresh: true });
    const res = await fetch(url, { headers: { Range: `bytes=0-${n - 1}` } });
    if (!res.ok && res.status !== 206) throw new Error(`Could not read the stored file (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.subarray(0, n);
  }
  const fh = await open(localPath(key), "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
}

export async function downloadUrl(key, { name = "", mime = "", inline = false, origin = "", fresh = false, ttlMs = DOWNLOAD_WINDOW_MS } = {}) {
  const cfg = requireStorage();
  const validUntil = Date.now() + ttlMs;
  if (cfg.driver === "vercel-blob") {
    const { issueSignedToken, presignUrl } = await blob();
    const signed = await issueSignedToken({ token: cfg.token, pathname: key, operations: ["get"], validUntil });
    const { presignedUrl } = await presignUrl(signed, { operation: "get", access: "private", pathname: key, validUntil, useCache: !fresh });
    return presignedUrl;
  }
  const flags = inline ? "1" : "0";
  const sig = sign(["get", key, validUntil, name, mime, flags]);
  const q = new URLSearchParams({ key, exp: String(validUntil), name, mime, inline: flags, sig });
  return `${origin}/api/storage/local?${q}`;
}

export async function remove(key) {
  const cfg = storageConfig();
  if (cfg.driver === "vercel-blob" && cfg.token) {
    const { del } = await blob();
    await del(key, { token: cfg.token });
    return;
  }
  if (cfg.driver === "local") await unlink(localPath(key)).catch(() => {});
}

// ---------------------------------------------------------------- local driver HTTP endpoints
export async function localPut(request) {
  if (storageConfig().driver !== "local") throw new HttpError(404, "not_found", "Not found.");
  const u = new URL(request.url);
  const key = u.searchParams.get("key") || "", exp = Number(u.searchParams.get("exp")), size = Number(u.searchParams.get("size")), mime = u.searchParams.get("mime") || "";
  if (!sigOk(sign(["put", key, exp, size, mime]), u.searchParams.get("sig")) || exp < Date.now()) throw new HttpError(403, "upload_link_expired", "This upload link has expired. Please try again.");
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > size) throw new HttpError(413, "too_large", "That file is larger than allowed.");
  const p = localPath(key);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, body, { flag: "wx" }).catch((err) => { if (err.code === "EEXIST") throw new HttpError(409, "exists", "This file was already uploaded."); throw err; });
  return new Response(JSON.stringify({ pathname: key }), { status: 200, headers: { "Content-Type": "application/json" } });
}

export async function localGet(request) {
  if (storageConfig().driver !== "local") throw new HttpError(404, "not_found", "Not found.");
  const u = new URL(request.url);
  const key = u.searchParams.get("key") || "", exp = Number(u.searchParams.get("exp")), name = u.searchParams.get("name") || "";
  const mime = u.searchParams.get("mime") || "", inline = u.searchParams.get("inline") === "1" ? "1" : "0";
  if (!sigOk(sign(["get", key, exp, name, mime, inline]), u.searchParams.get("sig")) || exp < Date.now()) throw new HttpError(403, "link_expired", "This download link has expired. Open it again from the page.");
  let s;
  try { s = await fsStat(localPath(key)); } catch { throw new HttpError(404, "not_found", "That file no longer exists."); }
  const filename = (name || key.split("/").pop()).replace(/["\\\r\n]/g, "");
  const safeInline = inline === "1" && /^(audio|image)\//.test(mime);
  const headers = { "Content-Length": String(s.size), "Content-Type": safeInline ? mime : "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!safeInline) headers["Content-Disposition"] = `attachment; filename="${filename}"`;
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(Readable.toWeb(createReadStream(localPath(key))), { status: 200, headers });
}
