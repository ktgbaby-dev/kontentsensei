// Dashboard overview. Every number comes straight from the orders, payments, submissions and requests tables;
// nothing is estimated or padded. Revenue counts orders whose Paystack payment was verified, minus refunds.
import { getDb } from "./db.js";
import { isDate } from "./http.js";
import { ORDER_STATUS } from "./orders.js";
import { SUBMISSION_STATUS, REQUEST_STATUS } from "./templates.js";
import { now } from "./clock.js";

const DAY = 86_400_000;
const lagosDate = (ms) => new Date(ms + 3_600_000).toISOString().slice(0, 10);
const startOf = (d) => new Date(`${d}T00:00:00+01:00`).getTime();

export function resolveRange(from, to, nowMs = now()) {
  const today = lagosDate(nowMs);
  let t = isDate(to) ? to : today;
  let f = isDate(from) ? from : lagosDate(startOf(t) - 29 * DAY);
  if (f > t) [f, t] = [t, f];
  // Keep the chart readable and the queries cheap: at most two years.
  if (startOf(t) - startOf(f) > 731 * DAY) f = lagosDate(startOf(t) - 731 * DAY);
  return { from: f, to: t, fromIso: new Date(startOf(f)).toISOString(), toIso: new Date(startOf(t) + DAY).toISOString() };
}

export async function overview({ from = "", to = "" } = {}, { nowMs = now() } = {}) {
  const { query } = await getDb();
  const range = resolveRange(from, to, nowMs);
  const R = [range.fromIso, range.toIso];
  const nowIso = new Date(nowMs).toISOString();
  const monthStart = new Date(`${lagosDate(nowMs).slice(0, 7)}-01T00:00:00+01:00`).toISOString();

  const one = async (sql, params = []) => (await query(sql, params)).rows[0];
  const revenue = await one(
    `SELECT COALESCE(sum(total_kobo), 0)::bigint AS gross, count(*)::int AS n FROM orders WHERE paid_at >= $1 AND paid_at < $2 AND payment_status IN ('paid', 'refund_pending', 'refunded')`, R);
  const refunded = await one(`SELECT COALESCE(sum(r.amount_kobo), 0)::bigint AS n FROM refunds r WHERE r.status = 'processed' AND r.updated_at >= $1 AND r.updated_at < $2`, R);
  const month = await one(
    `SELECT COALESCE(sum(total_kobo), 0)::bigint AS gross FROM orders WHERE paid_at >= $1 AND payment_status IN ('paid', 'refund_pending', 'refunded')`, [monthStart]);
  const monthRefunds = await one(`SELECT COALESCE(sum(amount_kobo), 0)::bigint AS n FROM refunds WHERE status = 'processed' AND updated_at >= $1`, [monthStart]);
  const orders = await one(
    `SELECT count(*)::int AS created, count(*) FILTER (WHERE status = 'completed')::int AS completed FROM orders WHERE created_at >= $1 AND created_at < $2`, R);
  const now_ = await one(
    `SELECT count(*) FILTER (WHERE status IN ('paid', 'processing', 'in_progress', 'awaiting_customer'))::int AS open,
            count(*) FILTER (WHERE status = 'awaiting_customer')::int AS awaiting,
            count(*) FILTER (WHERE status = 'pending_payment' AND (expires_at IS NULL OR expires_at > $1))::int AS unpaid,
            COALESCE(sum(total_kobo) FILTER (WHERE status = 'pending_payment' AND (expires_at IS NULL OR expires_at > $1)), 0)::bigint AS unpaid_kobo,
            count(*) FILTER (WHERE needs_attention IS NOT NULL)::int AS attention
     FROM orders`, [nowIso]);
  const subs = await one(
    `SELECT count(*) FILTER (WHERE status IN ('submitted', 'under_review'))::int AS to_review, count(*) FILTER (WHERE status = 'action_required')::int AS action_required,
            count(*) FILTER (WHERE status IN ('approved', 'processing'))::int AS in_progress FROM distribution_submissions`);
  const reqs = await one(`SELECT count(*) FILTER (WHERE status IN ('new', 'reviewing'))::int AS open, count(*) FILTER (WHERE status = 'quoted')::int AS quoted FROM custom_requests`);
  const inbox = await one(`SELECT count(*) FILTER (WHERE status = 'new')::int AS new FROM messages`);
  const customers = await one(
    `SELECT count(DISTINCT customer_id)::int AS paying FROM orders WHERE paid_at >= $1 AND paid_at < $2 AND payment_status IN ('paid', 'refund_pending', 'refunded')`, R);
  const newCustomers = await one(`SELECT count(*)::int AS n FROM customers WHERE created_at >= $1 AND created_at < $2`, R);

  // Revenue series: daily for ranges up to ~3 months, monthly beyond that.
  const days = Math.round((startOf(range.to) - startOf(range.from)) / DAY) + 1;
  const monthly = days > 92;
  const bucket = monthly ? `to_char(paid_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM')` : `to_char(paid_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD')`;
  const { rows: seriesRows } = await query(
    `SELECT ${bucket} AS k, COALESCE(sum(total_kobo), 0)::bigint AS kobo, count(*)::int AS n FROM orders
     WHERE paid_at >= $1 AND paid_at < $2 AND payment_status IN ('paid', 'refund_pending', 'refunded') GROUP BY 1 ORDER BY 1`, R);
  const byKey = new Map(seriesRows.map((r) => [r.k, r]));
  const series = [];
  if (monthly) {
    let [y, m] = range.from.slice(0, 7).split("-").map(Number);
    const end = range.to.slice(0, 7);
    for (let guard = 0; guard < 30; guard++) {
      const k = `${y}-${String(m).padStart(2, "0")}`;
      series.push({ key: k, kobo: Number(byKey.get(k)?.kobo || 0), orders: byKey.get(k)?.n || 0 });
      if (k === end) break;
      m++; if (m > 12) { m = 1; y++; }
    }
  } else {
    for (let i = 0; i < days; i++) {
      const k = lagosDate(startOf(range.from) + i * DAY);
      series.push({ key: k, kobo: Number(byKey.get(k)?.kobo || 0), orders: byKey.get(k)?.n || 0 });
    }
  }

  const { rows: recentPayments } = await query(
    `SELECT p.id, p.reference, p.paid_amount_kobo, p.amount_kobo, p.channel, p.paid_at, o.id AS order_id, o.reference AS order_reference, o.customer_name,
       (SELECT string_agg(i.product_name, ', ') FROM order_items i WHERE i.order_id = o.id) AS items
     FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.status = 'success' ORDER BY p.paid_at DESC NULLS LAST, p.id DESC LIMIT 8`);
  const { rows: recentActivity } = await query(
    `SELECT a.id, a.entity_type, a.entity_id, a.kind, a.from_value, a.to_value, a.note, a.actor, a.created_at,
       CASE a.entity_type WHEN 'order' THEN (SELECT reference FROM orders WHERE id = a.entity_id)
         WHEN 'submission' THEN (SELECT reference FROM distribution_submissions WHERE id = a.entity_id)
         WHEN 'request' THEN (SELECT reference FROM custom_requests WHERE id = a.entity_id)
         WHEN 'message' THEN (SELECT name FROM messages WHERE id = a.entity_id) END AS label
     FROM activity a ORDER BY a.created_at DESC, a.id DESC LIMIT 12`);
  const { rows: attention } = await query(`SELECT id, reference, customer_name, needs_attention, updated_at FROM orders WHERE needs_attention IS NOT NULL ORDER BY updated_at DESC LIMIT 10`);

  const statusLabel = (type, v) => (type === "order" ? ORDER_STATUS[v] : type === "submission" ? SUBMISSION_STATUS[v] : type === "request" ? REQUEST_STATUS[v] : v);
  return {
    range: { from: range.from, to: range.to, monthly },
    revenue: { gross_kobo: Number(revenue.gross), refunded_kobo: Number(refunded.n), net_kobo: Number(revenue.gross) - Number(refunded.n), paid_orders: revenue.n },
    month: { net_kobo: Number(month.gross) - Number(monthRefunds.n), label: lagosDate(nowMs).slice(0, 7) },
    orders: { created: orders.created, completed: orders.completed, open: now_.open, awaiting_customer: now_.awaiting, attention: now_.attention },
    outstanding: { count: now_.unpaid, kobo: Number(now_.unpaid_kobo) },
    submissions: { to_review: subs.to_review, action_required: subs.action_required, in_progress: subs.in_progress },
    requests: { open: reqs.open, quoted: reqs.quoted },
    messages: { new: inbox.new },
    customers: { paying: customers.paying, new: newCustomers.n },
    series,
    recent_payments: recentPayments.map((p) => ({ ...p, id: Number(p.id), order_id: Number(p.order_id) })),
    recent_activity: recentActivity.map((a) => ({ ...a, id: Number(a.id), entity_id: Number(a.entity_id), to_label: statusLabel(a.entity_type, a.to_value) })),
    attention: attention.map((o) => ({ ...o, id: Number(o.id) })),
  };
}

// Small counts for the dashboard's navigation badges.
export async function badges() {
  const { query } = await getDb();
  const { rows } = await query(
    `SELECT (SELECT count(*)::int FROM orders WHERE status IN ('paid') OR needs_attention IS NOT NULL) AS orders,
            (SELECT count(*)::int FROM distribution_submissions WHERE status = 'submitted') AS distribution,
            (SELECT count(*)::int FROM custom_requests WHERE status = 'new') AS requests,
            (SELECT count(*)::int FROM messages WHERE status = 'new') AS messages,
            (SELECT count(*)::int FROM notifications WHERE status = 'failed' AND attempts >= max_attempts) AS emails`);
  return rows[0];
}
