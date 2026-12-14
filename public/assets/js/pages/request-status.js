import { api, boot, esc, icon, naira, notice, busy, fmtDateTime, lines, pill, timelineHtml, helpLine, REQ_TONE, toast } from "/assets/js/app.js";

await boot({ title: "Your request" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const ref = (params.get("ref") || "").toUpperCase();
const token = params.get("t") || "";
const box = $("req");
const show = (html) => { $("loading")?.remove(); box.hidden = false; box.innerHTML = html; };

const ABOUT = {
  new: "We've received your request. We'll review it and email you a quote.",
  reviewing: "We're reviewing your request and preparing your quote.",
  quoted: "Your quote is ready. Check it below and pay securely when you're happy.",
  paid: "Thank you! Your quote is paid and the work is under way.",
  declined: "We're not able to take on this request.",
  closed: "This request is closed.",
};

if (!ref || !token) {
  $("r-title").textContent = "Find your request";
  show(`<div class="state-card"><span class="icon-tile">${icon("search")}</span><h2>Use the link in your email</h2><p class="lead">Your request page opens from the secure link we emailed you. Lost it? We can send it again.</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a></div></div>`);
} else {
  try {
    render(await api(`/api/requests/${encodeURIComponent(ref)}?t=${encodeURIComponent(token)}`));
  } catch (err) {
    $("r-title").textContent = err.status === 404 ? "Request not found" : "Something went wrong";
    show(`<div class="state-card bad"><span class="icon-tile">${icon("x")}</span><h2>${esc(err.status === 404 ? "We couldn't find that request" : "We couldn't load your request")}</h2><p class="lead">${esc(err.status === 404 ? "Check the link in your email. If you've lost it, we can send it again." : err.message)}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a></div></div>`);
  }
}

function quoteCard(q) {
  const orderUrl = `/order?ref=${encodeURIComponent(q.order_reference)}&t=${encodeURIComponent(q.order_token)}`;
  const paid = ["paid", "refund_pending", "refunded"].includes(q.payment_status);
  const canPay = !paid && !q.expired && q.order_status === "pending_payment";
  return `<section class="card" style="margin-bottom:24px;border-color:var(--cyan)">
    <p class="eyebrow" style="margin:0 0 6px">Your quote</p>
    <h2 style="font-size:1.4rem;margin:0 0 10px">${esc(q.title || "Custom package")}</h2>
    ${q.message ? `<p style="white-space:pre-line">${lines(q.message)}</p>` : ""}
    <div class="summary-total"><span>Total</span><span class="price">${naira(q.total_kobo)}</span></div>
    ${q.expired ? notice("warn", `This quote has expired. <a href="/contact?topic=custom">Contact us</a> for an updated one.`)
      : canPay ? `${q.expires_at ? `<p class="small muted">Valid until ${fmtDateTime(q.expires_at)}.</p>` : ""}<div class="btn-row"><button class="btn btn-primary" id="pay" data-ref="${esc(q.order_reference)}" data-t="${esc(q.order_token)}">${icon("card")} Pay ${naira(q.total_kobo)} securely</button><a class="btn btn-ghost" href="${orderUrl}">View order</a></div>`
      : paid ? `<div class="btn-row" style="margin-top:12px"><a class="btn btn-dark" href="${orderUrl}">Follow your order</a></div>` : ""}
  </section>`;
}

function render(r) {
  $("r-title").innerHTML = `Request <span class="hl">${esc(r.reference)}</span>`;
  $("r-lead").textContent = ABOUT[r.status] || "";
  const sent = params.get("sent") ? notice("ok", "Your request has been sent. We've emailed you a copy with a link back to this page.", "check") : "";
  if (params.get("sent")) { const u = new URL(location.href); u.searchParams.delete("sent"); history.replaceState(null, "", u); }
  show(`
    ${sent ? `<div style="margin-bottom:24px">${sent}</div>` : ""}
    <div class="layout-aside">
      <div>
        <div class="card" style="margin-bottom:24px">${pill(r.status_label, REQ_TONE[r.status])}
          ${r.status === "declined" && r.decline_reason ? `<div class="notice bad" style="margin-top:16px">${icon("x")}<div><p class="msg">${lines(r.decline_reason)}</p></div></div>` : ""}</div>
        ${r.quote ? quoteCard(r.quote) : ""}
        <section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Your brief</h2>
          <dl class="kv">${[["Project", r.project_type], ["Brief", r.brief], ["Goals", r.goals], ["Budget", r.budget], ["Timing", r.timeline_text]].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${lines(v)}</dd>`).join("")}</dl></section>
        <section class="card"><h2 style="font-size:1.3rem">Updates</h2>${timelineHtml(r.timeline)}</section>
      </div>
      <aside class="sticky"><div class="card"><h3>Summary</h3><dl class="kv" style="margin-top:14px"><dt>Reference</dt><dd>${esc(r.reference)}</dd><dt>Sent</dt><dd>${fmtDateTime(r.created_at)}</dd><dt>Name</dt><dd>${esc(r.name)}</dd></dl></div>
        <p class="small muted" style="margin-top:16px">${helpLine(r.help)} Quote your reference, ${esc(r.reference)}.</p></aside>
    </div>`);
  $("pay")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    busy(b, true, "Opening payment…");
    try {
      const out = await api(`/api/orders/${encodeURIComponent(b.dataset.ref)}/pay`, { method: "POST", body: { t: b.dataset.t } });
      location.href = out.authorization_url;
    } catch (err) {
      busy(b, false);
      toast(err.message, "bad");
    }
  });
}
