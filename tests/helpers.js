// Test harness: one in-memory Postgres (PGlite), the local Paystack + Resend test doubles, local file storage in a
// temporary folder, and a tiny HTTP server around the real router (so the Paystack double can deliver webhooks
// and the browser-style uploads can PUT to the local storage endpoint).
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMockPaystack } from "../dev/mock-paystack.js";
import { startMockResend } from "../dev/mock-resend.js";

export const SK = "sk_test_unit_double_0000000000000";
export const WHSEC = "whsec_unit_double_000000000000000";
export const OWNER = "owner@kontent.test";

export async function startHarness() {
  const storageDir = mkdtempSync(join(tmpdir(), "ks-test-"));
  Object.assign(process.env, {
    DATABASE_URL: "pglite:memory",
    SESSION_SECRET: "test-session-secret-0123456789abcdefghij",
    CRON_SECRET: "test-cron-secret-0123456789",
    ADMIN_SETUP_TOKEN: "test-setup-token-0123456789",
    PAYSTACK_SECRET_KEY: SK,
    PAYSTACK_WEBHOOK_SECRET: WHSEC,
    RESEND_API_KEY: "re_test_double",
    EMAIL_FROM: "KONTENT SENSEI <hello@kontent.test>",
    OWNER_NOTIFICATION_EMAIL: "",
    STORAGE_DRIVER: "local",
    LOCAL_STORAGE_DIR: storageDir,
  });
  delete process.env.BLOB_READ_WRITE_TOKEN;
  const { handle } = await import("../lib/router.js");
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const response = await handle(request);
    const headers = {};
    for (const [k, v] of response.headers) if (k !== "set-cookie") headers[k] = v;
    const cookies = response.headers.getSetCookie?.() ?? [];
    if (cookies.length) headers["set-cookie"] = cookies;
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.SITE_URL = base;
  const paystack = await startMockPaystack({ secretKey: SK, webhookSecret: WHSEC, webhookUrl: `${base}/api/paystack/webhook` });
  const resend = await startMockResend({ apiKey: "re_test_double" });
  process.env.PAYSTACK_BASE_URL = paystack.url;
  process.env.RESEND_BASE_URL = resend.url;

  const { getDb, closeDb } = await import("../lib/db.js");
  await getDb(); // migrate once

  const DASH = { "X-Requested-With": "ks-admin" };
  let cookie = "";
  async function api(method, path, { body, headers = {}, admin = false, raw = false, cookie: c } = {}) {
    const h = { ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (admin) h["X-Requested-With"] = "ks-admin";
    const useCookie = c !== undefined ? c : admin ? cookie : "";
    if (useCookie) h.Cookie = useCookie;
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    if (raw) return res;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }

  async function reset() {
    const db = await getDb();
    await db.query(`TRUNCATE notifications, download_events, activity, notes, messages, submission_documents, tracks, distribution_submissions, payment_events, refunds, payments,
      order_items, orders, custom_requests, customers, product_assets, product_packages, products, files, media, settings, rate_limits, job_runs, admin_users RESTART IDENTITY CASCADE`);
    await db.query(`ALTER SEQUENCE order_number_seq RESTART WITH 1001`);
    resend.state.emails.length = 0; resend.state.byKey.clear(); resend.state.failNext = 0; resend.state.rejectAll = false;
    paystack.state.amountOverride = null; paystack.state.currencyOverride = null; paystack.state.failNextInit = 0; paystack.state.webhookMode = "both"; paystack.state.webhooks.length = 0;
    cookie = "";
  }

  async function signInOwner() {
    const { createUser } = await import("../lib/auth.js");
    await createUser({ email: OWNER, name: "Owner", role: "owner", password: "owner-password-123" }).catch(() => {});
    const r = await api("POST", "/api/admin/login", { headers: DASH, body: { email: OWNER, password: "owner-password-123" } });
    cookie = (r.headers.get("set-cookie") || "").split(";")[0];
    return r;
  }
  const setCookie = (c) => { cookie = c; };

  // Uploads a file the way the browser does: ask for a target, PUT the bytes, confirm.
  async function upload(kind, name, bytes, sessionKey, { type = "" } = {}) {
    const start = await api("POST", "/api/uploads", { body: { kind, name, size: bytes.length, type, session_key: sessionKey } });
    if (start.status !== 200) return start;
    const put = await fetch(start.data.upload.url, { method: start.data.upload.method, headers: start.data.upload.headers, body: bytes });
    if (!put.ok) return { status: put.status, data: await put.text() };
    return api("POST", `/api/uploads/${start.data.file.id}/complete`, { body: { session_key: sessionKey } });
  }

  async function close() {
    await new Promise((r) => server.close(r));
    await paystack.close();
    await resend.close();
    await closeDb();
    rmSync(storageDir, { recursive: true, force: true });
  }
  return { base, api, reset, signInOwner, setCookie, upload, paystack, resend, close, getDb };
}

// ---------- tiny but real file headers (enough for the server's checks) ----------
export function png(width, height) {
  const buf = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8); buf.write("IHDR", 12, "latin1"); buf.writeUInt32BE(width, 16); buf.writeUInt32BE(height, 20);
  return buf;
}
export const wav = () => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WAVEfmt "), Buffer.alloc(200)]);
export const pdf = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100, 0x20)]);
export const exe = () => Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100)]);

export const lagosDate = (ms) => new Date(ms + 3_600_000).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
