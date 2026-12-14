// Outgoing email. The `notifications` table is the single source of truth: every message has a dedupe_key so
// it can only exist once, and sending starts with a conditional claim (pending/failed -> sending), so the
// webhook, the return page and the cron job can all run delivery without ever sending a message twice.
// Failures are retried with back-off; nothing is lost if the email service is briefly down.
import { getDb } from "./db.js";
import { emailConfig } from "./config.js";
import { resend, sendEmail } from "./email.js";
import { getSettings, ownerRecipients } from "./settings.js";
import { loadItems, loadOrder } from "./orders.js";
import * as T from "./templates.js";
import { now } from "./clock.js";

export const BACKOFF_MIN = [2, 10, 30, 120, 360];
const CLAIM_STALE_MS = 5 * 60_000;
const log = (event) => console.log(JSON.stringify({ event: "notification", ...event }));

export async function enqueue(q, { refType = null, refId = null, kind, recipient, dedupeKey, payload = {} }) {
  if (!recipient) return null;
  const { rows } = await q(
    `INSERT INTO notifications (ref_type, ref_id, kind, recipient, dedupe_key, payload) VALUES ($1,$2,$3,$4,$5,$6::text::jsonb)
     ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [refType, refId === null ? null : Number(refId), kind, recipient, dedupeKey, JSON.stringify(payload)]);
  return rows[0] ? Number(rows[0].id) : null;
}

// Owner alerts go to every owner address, if the owner wants that kind of email.
export async function enqueueOwner(q, settings, { flag = null, ...n }) {
  if (flag && settings.notifications[flag] === false) return null;
  const owners = ownerRecipients(settings);
  if (!owners.length) return null;
  return enqueue(q, { ...n, recipient: owners.join(", ") });
}

const RENDER = {
  order_paid: T.orderPaid, order_status: T.orderStatus, submission_received: T.submissionReceived, submission_status: T.submissionStatus,
  request_received: T.requestReceived, quote: T.quoteSent, message: T.directMessage, access_link: T.accessLink,
  owner_order_paid: T.ownerOrderPaid, owner_submission: T.ownerSubmission, owner_request: T.ownerRequest, owner_message: T.ownerMessage,
  owner_customer: T.ownerCustomer, owner_alert: T.ownerAlert, test: T.testEmail,
};

async function context(q, n) {
  const ctx = { payload: n.payload || {} };
  if (n.ref_type === "order") {
    ctx.order = await loadOrder(q, "o.id = $1", [n.ref_id]);
    if (!ctx.order) return null;
    ctx.items = await loadItems(q, ctx.order.id);
  }
  if (n.ref_type === "submission") {
    const { rows } = await q(`SELECT * FROM distribution_submissions WHERE id = $1`, [n.ref_id]);
    if (!rows[0]) return null;
    ctx.submission = { ...rows[0], id: Number(rows[0].id) };
    ctx.tracks = (await q(`SELECT track_number, title FROM tracks WHERE submission_id = $1 ORDER BY track_number`, [n.ref_id])).rows;
    if (rows[0].order_id) ctx.order = await loadOrder(q, "o.id = $1", [rows[0].order_id]);
  }
  if (n.ref_type === "request") {
    const { rows } = await q(`SELECT * FROM custom_requests WHERE id = $1`, [n.ref_id]);
    if (!rows[0]) return null;
    ctx.request = { ...rows[0], id: Number(rows[0].id) };
    if (n.payload?.order_id) ctx.order = await loadOrder(q, "o.id = $1", [n.payload.order_id]);
  }
  if (n.ref_type === "message") {
    const { rows } = await q(`SELECT * FROM messages WHERE id = $1`, [n.ref_id]);
    if (!rows[0]) return null;
    ctx.message = { ...rows[0], id: Number(rows[0].id) };
  }
  if (n.ref_type === "customer") {
    const { rows } = await q(`SELECT * FROM customers WHERE id = $1`, [n.ref_id]);
    if (!rows[0]) return null;
    ctx.customer = { ...rows[0], id: Number(rows[0].id) };
  }
  return ctx;
}

// Why a claimed message should no longer go out (null = send it).
function skipReason(n, ctx) {
  if (!ctx) return "the record no longer exists";
  if (n.kind === "order_status" && ctx.order.status !== n.payload.status) return `order moved on to ${ctx.order.status}`;
  if (n.kind === "submission_status" && ctx.submission.status !== n.payload.status) return `submission moved on to ${ctx.submission.status}`;
  if (n.kind === "quote" && ctx.order && ctx.order.status !== "pending_payment") return "quote is no longer open";
  return null;
}

const nextAttempt = (attempts, nowMs) => new Date(nowMs + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000).toISOString();

export async function deliver(id, { origin, nowMs = now() } = {}) {
  const db = await getDb();
  const { rows } = await db.query(
    `UPDATE notifications SET status = 'sending', attempts = attempts + 1, updated_at = now()
     WHERE id = $1 AND status IN ('pending', 'failed') AND attempts < max_attempts AND (next_attempt_at IS NULL OR next_attempt_at <= $2)
     RETURNING *`, [id, new Date(nowMs).toISOString()]);
  if (!rows.length) return { id, result: "not_claimable" };
  const n = { ...rows[0], id: Number(rows[0].id), ref_id: rows[0].ref_id === null ? null : Number(rows[0].ref_id) };
  const finish = async (status, f = {}) => {
    await db.query(
      `UPDATE notifications SET status = $2, provider_id = COALESCE($3, provider_id), last_error = $4, next_attempt_at = $5, sent_at = $6, subject = COALESCE($7, subject),
         attempts = CASE WHEN $8 THEN max_attempts ELSE attempts END, updated_at = now() WHERE id = $1`,
      [n.id, status, f.providerId ?? null, f.error ?? null, f.nextAttemptAt ?? null, f.sentAt ?? null, f.subject ?? null, !!f.dead]);
    log({ id: n.id, kind: n.kind, ref: n.ref_type ? `${n.ref_type}:${n.ref_id}` : null, status, error: f.error });
    return { id: n.id, result: status, error: f.error };
  };
  try {
    const settings = await getSettings();
    const ctx = n.ref_type ? await context(db.query, n) : { payload: n.payload || {} };
    const reason = n.ref_type ? skipReason(n, ctx) : null;
    if (reason) return finish("skipped", { error: reason });
    if (!emailConfig().configured) return finish("skipped", { error: "email is not set up yet (RESEND_API_KEY missing)" });
    const to = n.recipient.split(",").map((s) => s.trim()).filter(Boolean);
    const render = RENDER[n.kind];
    if (!render) return finish("failed", { error: `unknown email kind ${n.kind}`, dead: true });
    const m = render({ ...ctx, settings, origin: origin || n.payload?.origin || "", link: n.payload?.link });
    const res = await sendEmail({ to, subject: m.subject, html: m.html, text: m.text, settings, replyTo: n.payload?.reply_to, idempotencyKey: `ks-notification-${n.id}` });
    if (res.ok) return finish("sent", { providerId: res.data?.id, sentAt: new Date(nowMs).toISOString(), subject: m.subject });
    if (res.retryable && n.attempts < n.max_attempts) return finish("failed", { error: res.error, nextAttemptAt: nextAttempt(n.attempts, nowMs), subject: m.subject });
    return finish("failed", { error: res.error, dead: true, subject: m.subject });
  } catch (err) {
    return finish("failed", { error: `internal error: ${err.message}`, nextAttemptAt: nextAttempt(n.attempts, nowMs) });
  }
}

// Sends everything that is due. Runs right after important events and from the daily safety-net job.
export async function processDue({ origin, nowMs = now(), refType = null, refId = null, limit = 50 } = {}) {
  const db = await getDb();
  const summary = { stale_reset: 0, delivered: {} };
  const stale = await db.query(
    `UPDATE notifications SET status = 'failed', last_error = 'interrupted while sending', next_attempt_at = $1, updated_at = now()
     WHERE status = 'sending' AND updated_at < $2 AND attempts < max_attempts`,
    [new Date(nowMs).toISOString(), new Date(nowMs - CLAIM_STALE_MS).toISOString()]);
  summary.stale_reset = stale.rowCount;
  const { rows } = await db.query(
    `SELECT id FROM notifications WHERE status IN ('pending', 'failed') AND attempts < max_attempts AND (next_attempt_at IS NULL OR next_attempt_at <= $1)
       AND send_at <= $1 AND ($2::text IS NULL OR (ref_type = $2 AND ref_id = $3)) ORDER BY send_at, id LIMIT $4`,
    [new Date(nowMs).toISOString(), refType, refId, limit]);
  for (const r of rows) {
    const out = await deliver(Number(r.id), { origin, nowMs });
    summary.delivered[out.result] = (summary.delivered[out.result] || 0) + 1;
  }
  return summary;
}

// Fire-and-wait helper used right after an action: send what was just queued, never fail the action.
export async function flush(origin, refType = null, refId = null) {
  try { await processDue({ origin, refType, refId: refId === null ? null : Number(refId) }); } catch (err) { log({ action: "flush_failed", error: err.message }); }
}

export async function retryNotification(id) {
  const { query } = await getDb();
  const r = await query(`UPDATE notifications SET status = 'pending', attempts = 0, next_attempt_at = NULL, last_error = NULL, updated_at = now() WHERE id = $1 AND status IN ('failed', 'skipped') RETURNING id`, [id]);
  return r.rowCount > 0;
}

export async function listNotifications({ status = "", page = 1, per = 30 } = {}) {
  const { query } = await getDb();
  const valid = ["pending", "sending", "sent", "failed", "cancelled", "skipped"].includes(status);
  const size = Math.min(100, Math.max(10, Number(per) || 30));
  const pg = Math.max(1, Number(page) || 1);
  const { rows: cnt } = await query(`SELECT count(*)::int AS n FROM notifications WHERE ($1::text IS NULL OR status = $1)`, [valid ? status : null]);
  const { rows } = await query(`SELECT id, ref_type, ref_id, kind, recipient, subject, status, attempts, max_attempts, last_error, sent_at, created_at FROM notifications WHERE ($1::text IS NULL OR status = $1) ORDER BY id DESC LIMIT ${size} OFFSET ${(pg - 1) * size}`, [valid ? status : null]);
  return { rows: rows.map((r) => ({ ...r, id: Number(r.id), ref_id: r.ref_id === null ? null : Number(r.ref_id) })), total: cnt[0].n, page: pg, pages: Math.max(1, Math.ceil(cnt[0].n / size)) };
}

export async function sendTestEmail(origin) {
  const settings = await getSettings();
  const owners = ownerRecipients(settings);
  if (!owners.length) return { ok: false, error: "Add a notification email in Settings first." };
  if (!emailConfig().configured) return { ok: false, error: "Email isn't set up yet (RESEND_API_KEY is missing)." };
  const db = await getDb();
  const id = await enqueue(db.query, { kind: "test", recipient: owners.join(", "), dedupeKey: `test:${now()}:${Math.random().toString(36).slice(2)}`, payload: { origin } });
  const out = await deliver(id, { origin });
  return out.result === "sent" ? { ok: true, to: owners } : { ok: false, error: out.error || out.result };
}

export { resend };
