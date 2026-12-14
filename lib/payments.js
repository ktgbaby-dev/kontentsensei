// Paystack payment flow (https://paystack.com/docs/payments/accept-payments/).
//
//   start    unpaid order -> payments row (unique reference) -> Paystack initialize (server side, secret key)
//            -> authorization_url. A fresh attempt that is still open is reused instead of opening another.
//   verify   ONLY a server-side call to Paystack's verify endpoint can mark a payment successful. Amount and
//            currency must match what we asked for. The switch to "paid" is a conditional update, so the
//            return page, the webhook and the cron safety net can all run it and it still happens once.
//   retry    a failed or abandoned attempt gets a NEW reference on the SAME order (never a second order).
//   webhook  signature checked on the raw body; each event recorded once (payment_events.event_key).
import { randomBytes } from "node:crypto";
import { getDb } from "./db.js";
import { paystackConfig } from "./config.js";
import { HttpError, notFound } from "./http.js";
import { loadItems, loadOrder } from "./orders.js";
import { logActivity } from "./activity.js";
import { getSettings } from "./settings.js";
import { enqueue, enqueueOwner, flush } from "./notifications.js";
import { PaystackError, createRefund, fetchRefund, initializeTransaction, verifyTransaction } from "./paystack.js";
import { naira } from "./money.js";
import { now } from "./clock.js";

export const EXPIRED_REASON = "Payment was not completed in time";
const newPaymentRef = (order) => `${order.reference}-${randomBytes(5).toString("hex")}`;
const log = (event) => console.log(JSON.stringify({ event: "payment", ...event }));

export async function startPayment(orderId, { origin, nowMs = now() } = {}) {
  const db = await getDb();
  const prepared = await db.tx(async (q) => {
    const order = await loadOrder(q, "o.id = $1", [orderId], { lock: true });
    if (!order) throw notFound("That order doesn't exist.");
    if (["paid", "refund_pending", "refunded"].includes(order.payment_status)) throw new HttpError(409, "already_paid", "This order has already been paid.");
    if (order.status !== "pending_payment") throw new HttpError(409, "order_closed", "This order is closed. Please place a new order or contact us.");
    if (order.expires_at && new Date(order.expires_at).getTime() < nowMs) throw new HttpError(409, "order_expired", order.kind === "quote" ? "This quote has expired. Contact us for an updated quote." : "This order expired before it was paid. Please place it again.");
    const { rows: open } = await q(`SELECT * FROM payments WHERE order_id = $1 AND status = 'initialized' AND authorization_url IS NOT NULL AND created_at > $2 ORDER BY id DESC LIMIT 1`,
      [order.id, new Date(nowMs - 20 * 60_000).toISOString()]);
    if (open.length) return { order, reuse: open[0] };
    const reference = newPaymentRef(order);
    const { rows } = await q(`INSERT INTO payments (order_id, reference, amount_kobo) VALUES ($1, $2, $3) RETURNING *`, [order.id, reference, order.total_kobo]);
    await q(`UPDATE orders SET payment_status = 'pending', updated_at = now() WHERE id = $1 AND payment_status IN ('unpaid', 'failed', 'pending')`, [order.id]);
    return { order, payment: rows[0] };
  });
  if (prepared.reuse) return { authorizationUrl: prepared.reuse.authorization_url, reference: prepared.reuse.reference, reused: true };
  const { order, payment } = prepared;
  const items = await loadItems(db.query, order.id);
  const callbackUrl = `${origin}/order?ref=${encodeURIComponent(order.reference)}&t=${encodeURIComponent(order.access_token)}`;
  try {
    const init = await initializeTransaction({
      email: order.customer_email, amountKobo: order.total_kobo, reference: payment.reference, callbackUrl,
      metadata: {
        order_reference: order.reference,
        custom_fields: [
          { display_name: "Order", variable_name: "order_reference", value: order.reference },
          { display_name: "Item", variable_name: "item", value: items.map((i) => `${i.product_name}${i.package_name ? ` (${i.package_name})` : ""}`).join(", ").slice(0, 200) },
        ],
      },
    });
    await db.query(`UPDATE payments SET authorization_url = $2, access_code = $3, updated_at = now() WHERE id = $1`, [payment.id, init.authorizationUrl, init.accessCode]);
    log({ action: "initialized", order: order.reference, reference: payment.reference, amount: order.total_kobo });
    return { authorizationUrl: init.authorizationUrl, reference: payment.reference, reused: false };
  } catch (err) {
    await db.query(`UPDATE payments SET status = 'error', last_error = $2, updated_at = now() WHERE id = $1`, [payment.id, String(err.message).slice(0, 300)]);
    log({ action: "initialize_failed", order: order.reference, reference: payment.reference, error: err.message });
    throw new HttpError(502, "payment_unavailable", "We couldn't open the payment page just now. Your order is saved; please try paying again in a moment.", { order_reference: order.reference });
  }
}

// Everything that happens the moment an order becomes paid, inside the payment transaction.
async function applyPaid(q, order, settings, { reference, paidAmount, channel, source }) {
  const items = await loadItems(q, order.id);
  const digitalOnly = items.length > 0 && items.every((i) => i.product_type === "digital");
  let attention = null;
  // A digital-only order is delivered (completed) straight away, but only if every product in it has a file or
  // access instructions to hand over. Otherwise it stays Paid and the owner is asked to add them.
  let delivered = false;
  if (digitalOnly) {
    const ids = items.map((i) => i.product_id).filter(Boolean);
    const { rows: empty } = await q(`SELECT p.name FROM products p WHERE p.id = ANY($1::bigint[]) AND p.delivery_note = ''
      AND NOT EXISTS (SELECT 1 FROM product_assets a JOIN files f ON f.id = a.file_id AND f.status = 'stored' WHERE a.product_id = p.id)`, [ids]);
    delivered = ids.length === items.length && empty.length === 0;
    if (!delivered) attention = `Paid, but there's nothing to deliver yet${empty.length ? ` for ${empty.map((r) => r.name).join(", ")}` : ""}. Add the files or access instructions in Products, then mark this order completed so the customer is emailed.`;
  }
  let next = order.status;
  if (order.status === "pending_payment") next = delivered ? "completed" : "paid";
  else if (order.status === "cancelled" && order.cancel_reason === EXPIRED_REASON) next = delivered ? "completed" : "paid";
  else if (order.status === "cancelled") attention = `A payment arrived after this order was cancelled (${order.cancel_reason || "no reason given"}). Refund it or reopen the order.`;
  await q(`UPDATE orders SET payment_status = 'paid', status = $2, paid_at = now(), completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END,
             cancelled_at = CASE WHEN $2 <> 'cancelled' THEN NULL ELSE cancelled_at END, cancel_reason = CASE WHEN $2 <> 'cancelled' THEN NULL ELSE cancel_reason END,
             needs_attention = COALESCE($3, needs_attention), updated_at = now() WHERE id = $1`, [order.id, next, attention]);
  await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", from: order.payment_status, to: "paid", note: `Payment of ${naira(paidAmount)} confirmed with Paystack (${reference}${channel ? `, ${channel}` : ""})`, actor: `paystack:${source}`, isPublic: true });
  if (next !== order.status) await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to: next, note: next === "completed" ? "Delivered: your files and instructions are ready below" : "", actor: "system", isPublic: true });
  await q(`UPDATE customers SET last_activity_at = now() WHERE id = $1`, [order.customer_id]);

  const { rows: prior } = await q(`SELECT count(*)::int AS n FROM orders WHERE customer_id = $1 AND id <> $2 AND payment_status IN ('paid', 'refund_pending', 'refunded')`, [order.customer_id, order.id]);
  const newCustomer = prior[0].n === 0;
  const { rows: subs } = await q(`SELECT * FROM distribution_submissions WHERE order_id = $1 FOR UPDATE`, [order.id]);
  const sub = subs[0];
  if (sub && sub.status === "payment_pending") {
    await q(`UPDATE distribution_submissions SET status = 'submitted', submitted_at = now(), updated_at = now() WHERE id = $1`, [sub.id]);
    await logActivity(q, { entity: "submission", id: sub.id, customerId: order.customer_id, kind: "status", from: "payment_pending", to: "submitted", note: "Payment confirmed; your release is with our team", actor: "system", isPublic: true });
  }
  if (order.request_id) {
    const r = await q(`UPDATE custom_requests SET status = 'paid', updated_at = now() WHERE id = $1 AND status IN ('new', 'reviewing', 'quoted') RETURNING id`, [order.request_id]);
    if (r.rowCount) await logActivity(q, { entity: "request", id: order.request_id, customerId: order.customer_id, kind: "status", to: "paid", note: `Quote paid (order ${order.reference})`, actor: "system", isPublic: true });
  }
  if (next === "cancelled") {
    await enqueueOwner(q, settings, { kind: "owner_alert", refType: "order", refId: order.id, dedupeKey: `owner_alert:${order.id}:late:${reference}`, payload: { title: `Payment on a cancelled order (${order.reference})`, message: attention, path: `orders/${order.id}` } });
    return;
  }
  if (sub) {
    await enqueue(q, { kind: "submission_received", refType: "submission", refId: sub.id, recipient: sub.email, dedupeKey: `submission_received:${sub.id}` });
    await enqueueOwner(q, settings, { flag: "new_submission", kind: "owner_submission", refType: "submission", refId: sub.id, dedupeKey: `owner_submission:${sub.id}:new`, payload: { kind: "new" } });
  } else {
    await enqueue(q, { kind: "order_paid", refType: "order", refId: order.id, recipient: order.customer_email, dedupeKey: `order_paid:${order.id}` });
    await enqueueOwner(q, settings, { flag: "new_order", kind: "owner_order_paid", refType: "order", refId: order.id, dedupeKey: `owner_order_paid:${order.id}`, payload: { payment_reference: reference, new_customer: newCustomer } });
  }
  if (newCustomer) await enqueueOwner(q, settings, { flag: "new_customer", kind: "owner_customer", refType: "customer", refId: order.customer_id, dedupeKey: `owner_customer:${order.customer_id}` });
}

// Asks Paystack for the truth about one payment reference and applies it. Idempotent.
export async function verifyAndApply(reference, { origin, source = "callback" } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM payments WHERE reference = $1`, [reference]);
  if (!rows.length) throw notFound("We don't recognise that payment reference.");
  const payment = rows[0];
  if (payment.status === "success" || payment.status === "mismatch") return { status: payment.status, already: true, orderId: Number(payment.order_id) };
  let tx;
  try {
    tx = await verifyTransaction(reference);
  } catch (err) {
    if (err instanceof PaystackError && (err.status === 400 || err.status === 404)) return { status: "not_found", orderId: Number(payment.order_id) };
    log({ action: "verify_failed", reference, source, error: err.message });
    throw new HttpError(502, "verify_unavailable", "We couldn't confirm the payment with Paystack just now. Please refresh in a moment.");
  }
  const settings = await getSettings();
  const expected = Number(payment.amount_kobo);
  const requested = Number(tx.requested_amount ?? tx.amount);
  const paidAmount = Number(tx.amount);

  if (tx.status === "success") {
    const amountOk = String(tx.currency).toUpperCase() === "NGN" && requested === expected && paidAmount >= expected && tx.reference === reference;
    const result = await db.tx(async (q) => {
      const { rows: claimed } = await q(
        `UPDATE payments SET status = $2, paid_amount_kobo = $3, paid_at = $4, verified_at = now(), provider_transaction_id = $5,
           gateway_response = $6, channel = $7, raw = $8::text::jsonb, updated_at = now()
         WHERE id = $1 AND status NOT IN ('success', 'mismatch') RETURNING id`,
        [payment.id, amountOk ? "success" : "mismatch", paidAmount, tx.paid_at || tx.paidAt || new Date().toISOString(), String(tx.id ?? ""), tx.gateway_response || null, tx.channel || null, JSON.stringify(slim(tx))]);
      if (!claimed.length) return { status: "already" };
      const order = await loadOrder(q, "o.id = $1", [payment.order_id], { lock: true });
      if (!amountOk) {
        const msg = `Paystack reports ${naira(requested)} ${tx.currency} for ${reference}, but the order total is ${naira(expected)} NGN. The order was NOT marked paid.`;
        await q(`UPDATE orders SET needs_attention = $2, updated_at = now() WHERE id = $1`, [order.id, msg]);
        await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", note: `Amount mismatch on ${reference}; not marked paid`, actor: `paystack:${source}` });
        await enqueueOwner(q, settings, { kind: "owner_alert", refType: "order", refId: order.id, dedupeKey: `owner_alert:${order.id}:mismatch:${reference}`, payload: { title: `Payment amount didn't match (${order.reference})`, message: `${msg} Check it in your Paystack dashboard before doing any work.`, path: `orders/${order.id}` } });
        return { status: "mismatch", order };
      }
      if (["paid", "refund_pending", "refunded"].includes(order.payment_status)) {
        const msg = `A second payment (${reference}, ${naira(paidAmount)}) succeeded for this order, which was already paid. Refund the extra payment in Paystack.`;
        await q(`UPDATE orders SET needs_attention = $2, updated_at = now() WHERE id = $1`, [order.id, msg]);
        await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", note: `Extra successful payment ${reference}`, actor: `paystack:${source}` });
        await enqueueOwner(q, settings, { kind: "owner_alert", refType: "order", refId: order.id, dedupeKey: `owner_alert:${order.id}:duplicate:${reference}`, payload: { title: `Order ${order.reference} was paid twice`, message: msg, path: `orders/${order.id}` } });
        return { status: "duplicate", order };
      }
      await applyPaid(q, order, settings, { reference, paidAmount, channel: tx.channel, source });
      return { status: "success", order };
    });
    log({ action: "verified", reference, source, result: result.status });
    if (result.order) await flush(origin);
    if (result.status === "already") {
      const { rows: again } = await db.query(`SELECT status FROM payments WHERE id = $1`, [payment.id]);
      return { status: again[0]?.status === "mismatch" ? "mismatch" : "success", already: true, orderId: Number(payment.order_id) };
    }
    return { status: result.status, orderId: Number(payment.order_id) };
  }

  if (["failed", "abandoned", "reversed"].includes(tx.status)) {
    await db.tx(async (q) => {
      const { rows: upd } = await q(`UPDATE payments SET status = $2, gateway_response = $3, verified_at = now(), raw = $4::text::jsonb, updated_at = now() WHERE id = $1 AND status IN ('initialized', 'pending', 'error') RETURNING id`,
        [payment.id, tx.status, tx.gateway_response || null, JSON.stringify(slim(tx))]);
      if (!upd.length) return;
      const order = await loadOrder(q, "o.id = $1", [payment.order_id], { lock: true });
      if (order.payment_status === "pending") {
        await q(`UPDATE orders SET payment_status = 'failed', updated_at = now() WHERE id = $1`, [order.id]);
        await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", from: "pending", to: "failed", note: `Payment ${tx.status === "abandoned" ? "was cancelled" : "didn't go through"}${tx.gateway_response ? ` (${tx.gateway_response})` : ""}`, actor: `paystack:${source}`, isPublic: true });
      }
    });
    return { status: tx.status, orderId: Number(payment.order_id) };
  }
  await db.query(`UPDATE payments SET status = 'pending', updated_at = now() WHERE id = $1 AND status IN ('initialized', 'error')`, [payment.id]);
  return { status: "pending", orderId: Number(payment.order_id) };
}

const slim = (tx) => ({ id: tx.id, status: tx.status, reference: tx.reference, amount: tx.amount, requested_amount: tx.requested_amount, currency: tx.currency, channel: tx.channel, paid_at: tx.paid_at, gateway_response: tx.gateway_response, domain: tx.domain });

// The customer's return page asks about the order; check its latest open payment with Paystack.
export async function refreshOrderPayment(orderId, { origin } = {}) {
  const { query } = await getDb();
  const { rows } = await query(`SELECT reference FROM payments WHERE order_id = $1 AND status IN ('initialized', 'pending') ORDER BY id DESC LIMIT 3`, [orderId]);
  const out = [];
  for (const r of rows) {
    try { out.push((await verifyAndApply(r.reference, { origin, source: "return" })).status); } catch (err) { out.push(`error:${err.code || err.message}`); }
  }
  return out;
}

// ---------- webhooks ----------
export async function handleWebhookEvent(event, { origin } = {}) {
  const type = String(event?.event || "");
  const data = event?.data || {};
  const key = `${type}:${data.id ?? data.reference ?? data.refund_reference ?? ""}:${data.status ?? ""}`;
  const db = await getDb();
  const reference = data.reference || data.transaction_reference || data.transaction?.reference || null;
  const { rows } = await db.query(
    `INSERT INTO payment_events (event_key, event_type, reference, payload) VALUES ($1, $2, $3, $4::text::jsonb) ON CONFLICT (event_key) DO NOTHING RETURNING id`,
    [key, type, reference, JSON.stringify(event)]);
  if (!rows.length) return { duplicate: true };
  const eventId = rows[0].id;
  let result = "ignored";
  try {
    if (type === "charge.success" && data.reference) {
      const { rows: known } = await db.query(`SELECT 1 FROM payments WHERE reference = $1`, [data.reference]);
      result = known.length ? (await verifyAndApply(data.reference, { origin, source: "webhook" })).status : "unknown_reference";
    } else if (type.startsWith("refund.")) {
      result = await applyRefundEvent(data, origin);
    }
  } catch (err) {
    await db.query(`DELETE FROM payment_events WHERE id = $1`, [eventId]); // let Paystack's retry be processed
    throw err;
  }
  await db.query(`UPDATE payment_events SET processed_at = now(), result = $2 WHERE id = $1`, [eventId, result]);
  return { duplicate: false, result };
}

// ---------- refunds ----------
const REFUND_STATUS = { pending: "pending", processing: "processing", "needs-attention": "needs_attention", failed: "failed", processed: "processed" };

async function applyRefundStatus(q, refund, status, raw, settings) {
  const s = REFUND_STATUS[status] || status;
  await q(`UPDATE refunds SET status = $2, raw = COALESCE($3::text::jsonb, raw), updated_at = now() WHERE id = $1`, [refund.id, s, raw ? JSON.stringify(raw) : null]);
  const order = await loadOrder(q, "o.id = $1", [refund.order_id], { lock: true });
  if (s === "processed" && order.payment_status !== "refunded") {
    await q(`UPDATE orders SET payment_status = 'refunded', status = 'refunded', updated_at = now() WHERE id = $1`, [order.id]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", from: order.payment_status, to: "refunded", note: `Refund ${refund.reference} processed by Paystack`, actor: "paystack" });
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "status", from: order.status, to: "refunded", note: "Your payment has been refunded", actor: "system", isPublic: true });
    if (settings.notifications.customer_order_status.refunded) await enqueue(q, { kind: "order_status", refType: "order", refId: order.id, recipient: order.customer_email, dedupeKey: `order_status:${order.id}:refunded`, payload: { status: "refunded" } });
  } else if (s === "failed" && order.payment_status === "refund_pending") {
    await q(`UPDATE orders SET payment_status = 'paid', needs_attention = $2, updated_at = now() WHERE id = $1`, [order.id, `Refund ${refund.reference} failed at Paystack. The money is back in your Paystack balance.`]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", from: "refund_pending", to: "paid", note: `Refund ${refund.reference} failed`, actor: "paystack" });
  } else if (s === "needs_attention") {
    await q(`UPDATE orders SET needs_attention = $2, updated_at = now() WHERE id = $1`, [order.id, `Refund ${refund.reference} needs the customer's bank details in your Paystack dashboard.`]);
  }
  return s;
}

async function applyRefundEvent(data, origin) {
  const db = await getDb();
  const settings = await getSettings();
  const ref = data.refund_reference || data.reference;
  const txRef = data.transaction_reference || data.transaction?.reference;
  const out = await db.tx(async (q) => {
    let { rows } = ref ? await q(`SELECT * FROM refunds WHERE reference = $1 FOR UPDATE`, [ref]) : { rows: [] };
    if (!rows.length && txRef) ({ rows } = await q(`SELECT r.* FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE p.reference = $1 ORDER BY r.id DESC LIMIT 1 FOR UPDATE`, [txRef]));
    if (!rows.length) return "unknown_refund";
    return `refund_${await applyRefundStatus(q, rows[0], data.status, data, settings)}`;
  });
  await flush(origin);
  return out;
}

export async function refundOrder(orderId, { actorId, actor, origin } = {}) {
  const db = await getDb();
  const settings = await getSettings();
  const prepared = await db.tx(async (q) => {
    const order = await loadOrder(q, "o.id = $1", [orderId], { lock: true });
    if (!order) throw notFound("That order doesn't exist.");
    if (order.payment_status !== "paid") throw new HttpError(409, "not_refundable", order.payment_status === "refund_pending" ? "A refund is already in progress." : "Only paid orders can be refunded.");
    const { rows: pays } = await q(`SELECT * FROM payments WHERE order_id = $1 AND status = 'success' ORDER BY id DESC LIMIT 1`, [order.id]);
    if (!pays.length) throw new HttpError(409, "no_payment", "No verified payment was found for this order.");
    const reference = `RF-${order.reference}-${randomBytes(4).toString("hex")}`;
    const { rows } = await q(`INSERT INTO refunds (order_id, payment_id, reference, amount_kobo, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [order.id, pays[0].id, reference, pays[0].paid_amount_kobo ?? pays[0].amount_kobo, actorId ?? null]);
    await q(`UPDATE orders SET payment_status = 'refund_pending', updated_at = now() WHERE id = $1`, [order.id]);
    await logActivity(q, { entity: "order", id: order.id, customerId: order.customer_id, kind: "payment", from: "paid", to: "refund_pending", note: `Refund ${reference} requested`, actor });
    return { order, payment: pays[0], refund: rows[0] };
  });
  try {
    const r = await createRefund({ transaction: prepared.payment.reference, reference: prepared.refund.reference });
    await db.tx(async (q) => applyRefundStatus(q, prepared.refund, r?.status || "pending", r, settings));
    await flush(origin);
    return { reference: prepared.refund.reference, status: r?.status || "pending" };
  } catch (err) {
    await db.tx(async (q) => {
      await q(`UPDATE refunds SET status = 'error', last_error = $2, updated_at = now() WHERE id = $1`, [prepared.refund.id, String(err.message).slice(0, 300)]);
      await q(`UPDATE orders SET payment_status = 'paid', updated_at = now() WHERE id = $1 AND payment_status = 'refund_pending'`, [prepared.order.id]);
      await logActivity(q, { entity: "order", id: prepared.order.id, kind: "payment", from: "refund_pending", to: "paid", note: `Refund request failed: ${err.message}`, actor: "system" });
    });
    throw new HttpError(502, "refund_failed", `Paystack didn't accept the refund: ${err.message}`);
  }
}

export async function refreshRefund(orderId, { origin } = {}) {
  const db = await getDb();
  const settings = await getSettings();
  const { rows } = await db.query(`SELECT * FROM refunds WHERE order_id = $1 AND status NOT IN ('processed', 'failed', 'error') ORDER BY id DESC LIMIT 1`, [orderId]);
  if (!rows.length) throw new HttpError(409, "no_open_refund", "There's no refund in progress for this order.");
  const r = await fetchRefund(rows[0].reference);
  if (!r) return { status: rows[0].status };
  const status = await db.tx(async (q) => applyRefundStatus(q, rows[0], r.status, r, settings));
  await flush(origin);
  return { status };
}

// ---------- safety nets for the daily job ----------
export async function reconcilePending({ origin, nowMs = now(), limit = 25 } = {}) {
  if (!paystackConfig().configured) return { checked: 0 };
  const { query } = await getDb();
  const { rows } = await query(
    `SELECT p.reference FROM payments p JOIN orders o ON o.id = p.order_id
     WHERE p.status IN ('initialized', 'pending') AND p.authorization_url IS NOT NULL
       AND p.created_at < $1 AND p.created_at > $2 AND o.payment_status IN ('pending', 'failed', 'unpaid')
     ORDER BY p.created_at LIMIT $3`,
    [new Date(nowMs - 10 * 60_000).toISOString(), new Date(nowMs - 7 * 24 * 3_600_000).toISOString(), limit]);
  const out = { checked: 0, results: {} };
  for (const r of rows) {
    try { const v = await verifyAndApply(r.reference, { origin, source: "reconcile" }); out.results[v.status] = (out.results[v.status] || 0) + 1; }
    catch { out.results.error = (out.results.error || 0) + 1; }
    out.checked++;
  }
  return out;
}

// Unpaid orders past their expiry are closed so they stop cluttering the dashboard (customer details stay).
export async function expireUnpaid({ nowMs = now() } = {}) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT o.id FROM orders o WHERE o.status = 'pending_payment' AND o.payment_status IN ('unpaid', 'pending', 'failed') AND o.expires_at < $1
       AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status IN ('success', 'mismatch', 'initialized', 'pending') AND p.created_at > $2)
     LIMIT 200`, [new Date(nowMs).toISOString(), new Date(nowMs - 3_600_000).toISOString()]);
  for (const r of rows) {
    await db.tx(async (q) => {
      const { rows: o } = await q(`UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, updated_at = now() WHERE id = $1 AND status = 'pending_payment' RETURNING customer_id`, [r.id, EXPIRED_REASON]);
      if (o.length) await logActivity(q, { entity: "order", id: r.id, customerId: o[0].customer_id, kind: "status", from: "pending_payment", to: "cancelled", note: EXPIRED_REASON, actor: "system", isPublic: true });
    });
  }
  return { expired: rows.length };
}
