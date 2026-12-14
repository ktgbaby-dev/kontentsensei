import { api, boot, esc, icon, naira, notice, busy, fmtDate, fmtDateTime, fmtSize, lines, pill, timelineHtml, helpLine, ORDER_TONE, SUB_TONE, SUB_LABEL, toast } from "/assets/js/app.js";

await boot({ title: "Your order" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const ref = (params.get("ref") || "").toUpperCase();
const token = params.get("t") || "";
const payRef = params.get("reference") || params.get("trxref") || "";
const box = $("order");

function show(html) { $("loading")?.remove(); box.hidden = false; box.innerHTML = html; }

if (!ref || !token) {
  $("o-title").textContent = "Find your order";
  show(`<div class="state-card"><span class="icon-tile">${icon("search")}</span><h2>Use the link in your email</h2><p class="lead">Your order page opens from the secure link we emailed you. Lost it? We can send it again.</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a></div></div>`);
} else {
  // Coming back from Paystack: confirm the payment with our server (which asks Paystack directly) before showing anything.
  if (payRef) {
    $("o-title").textContent = "Confirming your payment…";
    try { await api(`/api/orders/${encodeURIComponent(ref)}/verify`, { method: "POST", body: { t: token, payment_reference: payRef } }); } catch { /* the page below still shows the true state */ }
    const u = new URL(location.href);
    u.searchParams.delete("reference"); u.searchParams.delete("trxref");
    history.replaceState(null, "", u);
  }
  load(payRef ? 0 : -1);
}

async function load(polls) {
  let o;
  try {
    o = await api(`/api/orders/${encodeURIComponent(ref)}?t=${encodeURIComponent(token)}`);
  } catch (err) {
    $("o-title").textContent = err.status === 404 ? "Order not found" : "Something went wrong";
    show(`<div class="state-card bad"><span class="icon-tile">${icon("x")}</span><h2>${esc(err.status === 404 ? "We couldn't find that order" : "We couldn't load your order")}</h2><p class="lead">${esc(err.status === 404 ? "Check the link in your email. If you've lost it, we can send it again." : err.message)}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a><a class="btn btn-ghost" href="/contact">Contact us</a></div></div>`);
    return;
  }
  render(o);
  // Paystack can take a few seconds to confirm (bank transfers especially). Check again a few times.
  if (polls >= 0 && o.payment_status === "pending" && polls < 6) setTimeout(async () => {
    try { await api(`/api/orders/${encodeURIComponent(ref)}/verify`, { method: "POST", body: { t: token } }); } catch { /* ignore */ }
    load(polls + 1);
  }, 4000);
}

const STEPS = ["pending_payment", "paid", "in_progress", "completed"];
function tracker(o) {
  const bad = ["cancelled", "refunded"].includes(o.status);
  const at = o.status === "completed" ? 3 : ["processing", "in_progress", "awaiting_customer"].includes(o.status) ? 2 : o.status === "paid" ? 1 : 0;
  return `<div class="tracker" aria-hidden="true">${STEPS.map((_, i) => `<span class="${bad ? "bad" : i <= at && (i > 0 || o.payment_status === "paid") ? "on" : ""}"></span>`).join("")}</div>
    <div class="tracker-labels" aria-hidden="true"><span>Order placed</span><span>Paid</span><span>In progress</span><span>Completed</span></div>`;
}

function headline(o) {
  if (o.status === "cancelled") return "This order was cancelled.";
  if (o.status === "refunded" || o.payment_status === "refunded") return "This order was refunded.";
  if (o.payment_status === "refund_pending") return "A refund for this order is being processed.";
  if (o.status === "completed") return "Your order is complete.";
  if (o.status === "awaiting_customer") return "We need something from you to continue. See the latest message below.";
  if (o.payment_status === "paid") {
    if (o.product_type !== "digital") return "Payment confirmed. Thank you! We'll keep you updated here and by email.";
    const ready = o.delivery && (o.delivery.files.length || o.delivery.instructions.length);
    return ready ? "Payment confirmed. Your files are ready below." : "Payment confirmed. We're getting your files ready and will email you as soon as they're available.";
  }
  if (o.expired) return "This order expired before it was paid.";
  if (o.payment_status === "pending") return "We're waiting for Paystack to confirm your payment.";
  if (o.payment_status === "failed") return "Your payment didn't go through. You can try again below.";
  return "Your order is saved. Complete your payment to get started.";
}

function payPanel(o) {
  if (o.payment_status === "paid" || ["cancelled", "refunded"].includes(o.status)) return "";
  if (o.expired) return notice("warn", `This order wasn't paid in time, so it has closed. ${o.kind === "quote" ? `<a href="/contact">Contact us</a> for an updated quote.` : `<a href="/services">Place it again</a> whenever you're ready.`}`);
  const fail = o.payment_status === "failed" && o.last_payment?.message ? `<p><b>Paystack said:</b> ${esc(o.last_payment.message)}</p>` : "";
  const pending = o.payment_status === "pending"
    ? notice("", `<p>If you've just paid, this page updates by itself in a few seconds. If you closed the payment page without paying, you can open it again.</p>`, "clock") : "";
  const failed = params.get("payfail") ? notice("bad", "We couldn't open the payment page just now. Your order is saved, so please try again.") : o.payment_status === "failed" ? notice("bad", `<p>Your last payment attempt didn't go through.</p>${fail}`) : "";
  return `<div class="card" style="margin-bottom:24px">
    ${pending}${failed}
    <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-top:${pending || failed ? "16px" : "0"}">
      <div><div class="small muted">Amount to pay</div><div class="price" style="font-size:1.6rem">${naira(o.total_kobo)}</div>${o.expires_at ? `<div class="small muted">Pay by ${fmtDateTime(o.expires_at)}</div>` : ""}</div>
      ${o.can_pay ? `<button class="btn btn-primary" id="pay">${icon("card")} ${o.payment_status === "unpaid" ? "Pay now" : "Try payment again"}</button>` : ""}
    </div></div>`;
}

function delivery(o) {
  const d = o.delivery;
  if (!d) return "";
  const files = d.expired
    ? notice("warn", "The download window for this order has ended. Contact us if you need the files again.")
    : d.files.length
      ? `<div style="display:grid;gap:10px">${d.files.map((f) => `<div class="file-row"><span class="f-icon">${icon("file")}</span><div class="f-main"><div class="f-name">${esc(f.label)}</div><div class="f-meta">${esc(f.name)} · ${fmtSize(f.size)}</div></div><a class="btn btn-dark btn-sm" href="/api/orders/${encodeURIComponent(o.reference)}/files/${encodeURIComponent(f.id)}?t=${encodeURIComponent(token)}" rel="noopener">${icon("download")} Download</a></div>`).join("")}</div>`
      : notice("", "Your files are being prepared. We'll email you as soon as they're ready.");
  const notes = d.instructions.map((n) => `<div class="notice" style="margin-top:14px">${icon("info")}<div><p><b>${esc(n.product)}</b></p><p class="msg">${lines(n.text)}</p></div></div>`).join("");
  return `<section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Your downloads</h2>
    ${d.available_until && !d.expired ? `<p class="small muted">Available until ${fmtDate(d.available_until)}.</p>` : ""}${files}${notes}</section>`;
}

function render(o) {
  // A paid release submission: the draft kept in this tab is finished with.
  if (o.submission && o.payment_status === "paid") ["ks-release-draft", "ks-release-ck", "ks-upload-session"].forEach((k) => sessionStorage.removeItem(k));
  $("o-title").innerHTML = `Order <span class="hl">${esc(o.reference)}</span>`;
  $("o-lead").textContent = headline(o);
  document.title = `Order ${o.reference} · KONTENT SENSEI`;
  const items = o.items.map((i) => `<li><span>${esc(i.product_name)}${i.package_name ? `<br><small class="muted">${esc(i.package_name)}</small>` : ""}${i.quantity > 1 ? `<br><small class="muted">${i.quantity} × ${naira(i.unit_price_kobo)}</small>` : ""}</span><strong>${naira(i.line_total_kobo)}</strong></li>`).join("");
  const deliverables = [...new Set(o.items.flatMap((i) => i.deliverables || []))];
  const intake = (o.intake || []).map((a) => `<dt>${esc(a.label)}</dt><dd>${lines(a.value)}</dd>`).join("");
  const sub = o.submission ? `<div class="card" style="margin-bottom:24px;display:flex;justify-content:space-between;gap:16px;align-items:center;flex-wrap:wrap">
      <div><h3 style="margin:0 0 4px">Your release submission</h3><p class="muted small" style="margin:0">${esc(o.submission.reference)} · ${pill(SUB_LABEL[o.submission.status] || o.submission.status, SUB_TONE[o.submission.status])}</p></div>
      <a class="btn btn-dark btn-sm" href="/submission?ref=${encodeURIComponent(o.submission.reference)}&t=${encodeURIComponent(o.submission.token)}">View submission</a></div>` : "";
  const quote = o.quote ? `<div class="card" style="margin-bottom:24px"><h3 style="margin:0 0 6px">${esc(o.quote.title || "Your custom quote")}</h3>${o.quote.message ? `<p class="muted" style="margin:0">${lines(o.quote.message)}</p>` : ""}<p class="small muted" style="margin:10px 0 0">Request ${esc(o.quote.request_reference)}</p></div>` : "";
  show(`
    <div class="layout-aside">
      <div>
        <div class="card" style="margin-bottom:24px">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px">${pill(o.status_label, ORDER_TONE[o.status])} ${o.payment_label === o.status_label ? "" : pill(o.payment_label, o.payment_status === "paid" ? "ok" : o.payment_status === "failed" ? "bad" : o.payment_status === "refunded" ? "navy" : "warn")}</div>
          ${tracker(o)}
        </div>
        ${payPanel(o)}
        ${delivery(o)}
        ${sub}${quote}
        ${deliverables.length && o.payment_status === "paid" ? `<section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">What you'll get</h2><ul class="check-list">${deliverables.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></section>` : ""}
        ${intake ? `<section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Your brief</h2><dl class="kv">${intake}</dl></section>` : ""}
        ${o.note ? `<section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Your note</h2><p style="margin:0">${lines(o.note)}</p></section>` : ""}
        <section class="card"><h2 style="font-size:1.3rem">Updates</h2>${timelineHtml(o.timeline)}</section>
      </div>
      <aside class="sticky">
        <div class="card">
          <h3>Summary</h3>
          <ul class="summary-list" style="margin-top:14px">${items}
            ${o.discount_kobo > 0 ? `<li><span>Discount</span><strong style="color:var(--cyan-ink)">− ${naira(o.discount_kobo)}</strong></li>` : ""}
          </ul>
          <div class="summary-total"><span>Total</span><span class="price">${naira(o.total_kobo)}</span></div>
          <dl class="kv" style="margin-top:16px">
            <dt>Reference</dt><dd>${esc(o.reference)}</dd>
            <dt>Placed</dt><dd>${fmtDateTime(o.created_at)}</dd>
            ${o.paid_at ? `<dt>Paid</dt><dd>${fmtDateTime(o.paid_at)}</dd>` : ""}
            <dt>Name</dt><dd>${esc(o.customer.name)}</dd>
            <dt>Email</dt><dd>${esc(o.customer.email)}</dd>
          </dl>
        </div>
        <p class="small muted" style="margin-top:16px">${helpLine(o.help)} Quote your reference, ${esc(o.reference)}.</p>
        <p class="small muted">Keep this page's link private: anyone with it can see your order.</p>
      </aside>
    </div>`);
  $("pay")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    busy(btn, true, "Opening payment…");
    try {
      const out = await api(`/api/orders/${encodeURIComponent(ref)}/pay`, { method: "POST", body: { t: token } });
      location.href = out.authorization_url;
    } catch (err) {
      busy(btn, false);
      toast(err.message, "bad");
      if (["already_paid", "order_closed", "order_expired"].includes(err.code)) load(-1);
    }
  });
}
