// Custom requests: read the brief, send a quote the customer can pay online, or decline/close.
import {
  api, post, esc, naira, icon, head, loading, failed, fmtDateTime, pill, listPage, kv, dialog, field, toggle, safeUrl,
  REQ_STATUS, REQ_TONE, ORDER_TONE, PAY_TONE, PAYMENT_STATUS, activityHtml, emailsHtml, notesCard, bindNotes, messageCard, bindMessage,
  resendLink, copyText, fullLink, toast, busy, reportError, clearErrors, koboToNaira, linesOf, state, table,
} from "../core.js";

export function list(el, { query }) {
  return listPage(el, {
    path: "/requests", query, title: "Custom requests", endpoint: "/api/admin/requests",
    sub: "Briefs from people who want something tailored. Reply with a quote they can pay online.",
    filters: [{ type: "search", placeholder: "Reference, name or email" }, { name: "status", label: "Status", options: [["", "All statuses"], ...Object.entries(REQ_STATUS)] }],
    empty: { icon: "spark", title: "No custom requests yet", text: "They arrive from the Request a custom package form." },
    rowHref: (r) => `#/requests/${r.id}`,
    columns: [
      { label: "Request", cell: (r) => `<div class="main"><a href="#/requests/${r.id}">${esc(r.name)}</a></div><div class="sub">${esc(r.reference)}${r.project_type ? ` · ${esc(r.project_type)}` : ""}</div>` },
      { label: "Email", cell: (r) => esc(r.email) },
      { label: "Budget", cell: (r) => esc(r.budget || "") || '<span class="sub">Not given</span>' },
      { label: "Quote", cls: "right", cell: (r) => (r.quote_amount_kobo ? `<span class="num">${naira(r.quote_amount_kobo)}</span>` : '<span class="sub">None yet</span>') },
      { label: "Status", cell: (r) => pill(REQ_STATUS[r.status] || r.status, REQ_TONE[r.status]) },
      { label: "Received", cell: (r) => `<span class="nowrap">${fmtDateTime(r.created_at)}</span>` },
    ],
  });
}

export async function detail(el, { params }) {
  const id = Number(params[0]);
  el.innerHTML = loading();
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/requests/${id}`); } catch (err) { return failed(el, err, load); }
    render(el, d, load);
  };
  await load();
}

function render(el, d, reload) {
  const r = d.request;
  const quotable = ["new", "reviewing", "quoted"].includes(r.status);
  const link = fullLink(d.customer_link);
  const links = String(r.links || "").split(/\s+/).map(safeUrl).filter(Boolean);
  const openOrder = d.orders.find((o) => o.payment_status !== "paid" && o.status === "pending_payment");

  el.innerHTML = `${head({
    title: `Request from ${r.name}`, back: { href: "#/requests", label: "Custom requests" },
    sub: `${esc(r.reference)} · received ${fmtDateTime(r.created_at)}`, pills: pill(r.status_label, REQ_TONE[r.status]),
    actions: `<button class="btn btn-ghost btn-sm" type="button" data-copy>${icon("copy")}Copy customer link</button><a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener">${icon("ext")}Customer view</a>`,
  })}
  <div class="a-cols"><div>
    <div class="a-card"><h2>The brief</h2>${kv([
      ["Project", esc(r.project_type || "")], ["Artist / label", esc(r.artist_name || "")], ["Brief", esc(r.brief)], ["Goals", esc(r.goals || "")],
      ["Budget", esc(r.budget || "")], ["Timeline", esc(r.timeline || "")],
      ["Links", links.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(u.replace(/^https:\/\//, "").slice(0, 60))}</a>`).join("<br>")],
      ["Asked about", d.product ? esc(d.product.name) : ""],
    ])}</div>

    ${r.quote_title ? `<div class="a-card"><h2>Current quote</h2>${kv([["Title", esc(r.quote_title)], ["Amount", `<span class="num">${naira(r.quote_amount_kobo)}</span>`], ["Message", esc(r.quote_message || "")], ["Sent", fmtDateTime(r.quoted_at)]])}
      ${openOrder ? `<p class="small muted gap-top">Valid until ${fmtDateTime(openOrder.expires_at)}. The customer pays from their request page.</p>` : ""}</div>` : ""}

    ${quotable ? `<div class="a-card"><h2>${r.quote_title ? "Send an updated quote" : "Send a quote"}</h2>
      <p class="small muted" style="margin-top:-6px">The customer gets an email with a secure link to pay with Paystack. ${r.quote_title ? "The new quote replaces the old one." : ""}</p>
      <form class="a-form" data-quote novalidate style="gap:14px"><div class="form-grid">
        ${field({ name: "title", label: "Quote title", value: r.quote_title || "", hint: "e.g. Debut single launch campaign", full: true })}
        ${field({ name: "amount", label: "Amount (₦)", value: koboToNaira(r.quote_amount_kobo), attrs: 'inputmode="decimal"' })}
        ${field({ name: "delivery_period", label: "Delivery time", opt: true, attrs: 'placeholder="e.g. 4 weeks"' })}
        ${field({ name: "deliverables", label: "What they'll get", type: "textarea", cls: "short", opt: true, full: true, hint: "One per line." })}
        ${field({ name: "message", label: "Message", value: r.quote_message || "", type: "textarea", opt: true, full: true, hint: "Explain the plan and what's included." })}
      </div><div class="btn-row"><button class="btn btn-primary btn-sm" type="submit">${icon("mail")}Send quote</button></div></form></div>` : ""}

    ${d.orders.length ? `<div class="a-card"><h2>Orders from this request</h2>${table([
      { label: "Order", cell: (o) => `<a class="main" href="#/orders/${o.id}">${esc(o.reference)}</a><div class="sub">${fmtDateTime(o.created_at)}</div>` },
      { label: "Total", cls: "right", cell: (o) => `<span class="num">${naira(o.total_kobo)}</span>` },
      { label: "Status", cell: (o) => pill(o.status_label, ORDER_TONE[o.status]) },
      { label: "Payment", cell: (o) => pill(PAYMENT_STATUS[o.payment_status] || o.payment_status, PAY_TONE[o.payment_status]) },
    ], d.orders, (o) => `#/orders/${o.id}`)}</div>` : ""}

    <div class="a-card"><h2>History</h2>${activityHtml(d.activity)}</div>
  </div><div>
    <div class="a-card"><h2>Status</h2>${r.status === "paid" ? `<p class="muted">Paid. Manage the work from its order.</p>` : `<div class="btn-row">
      ${r.status === "new" ? `<button class="btn btn-ghost btn-sm" type="button" data-set="reviewing">Mark as reviewing</button>` : ""}
      ${["new", "reviewing", "quoted"].includes(r.status) ? `<button class="btn btn-ghost btn-sm" type="button" data-set="declined" style="color:var(--bad)">Decline</button><button class="btn btn-ghost btn-sm" type="button" data-set="closed">Close</button>` : ""}
      ${["declined", "closed"].includes(r.status) ? `<button class="btn btn-ghost btn-sm" type="button" data-set="new">Reopen</button>` : ""}</div>
      ${r.decline_reason && r.status === "declined" ? `<p class="small gap-top"><strong>Reason given:</strong> ${esc(r.decline_reason)}</p>` : ""}`}</div>
    <div class="a-card"><h2>Contact</h2>${kv([["Name", d.request.customer_id ? `<a href="#/customers/${d.request.customer_id}">${esc(r.name)}</a>` : esc(r.name)], ["Email", `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`], ["Phone", esc(r.phone || "")], ["Country", esc(r.country || "")]])}</div>
    ${messageCard("request", r.id, { to: r.email, subject: `About your request ${r.reference}` })}
    ${notesCard("request", r.id, d.notes)}
    <div class="a-card"><h2>Emails</h2>${emailsHtml(d.emails)}<button class="btn-link" type="button" data-resend style="margin-top:10px">Email them their link again</button></div>
  </div></div>`;

  bindNotes(el, reload);
  bindMessage(el, reload);
  el.querySelector("[data-copy]").addEventListener("click", () => copyText(link));
  el.querySelector("[data-resend]").addEventListener("click", () => resendLink("request", r.id));

  const qf = el.querySelector("[data-quote]");
  qf?.addEventListener("submit", async (e) => {
    e.preventDefault(); clearErrors(qf);
    const btn = qf.querySelector('button[type="submit"]'); busy(btn, true, "Sending…");
    try {
      await post(`/api/admin/requests/${r.id}/quote`, { title: qf.title.value, amount: qf.amount.value, delivery_period: qf.delivery_period.value, deliverables: qf.deliverables.value, message: qf.message.value });
      toast("Quote sent. The customer can pay it from their email.", "ok"); state.refreshBadges?.(); reload();
    } catch (err) { busy(btn, false); reportError(qf, err); }
  });

  el.querySelectorAll("[data-set]").forEach((b) => b.addEventListener("click", async () => {
    const to = b.dataset.set;
    const titles = { reviewing: "Mark as reviewing?", declined: "Decline this request?", closed: "Close this request?", new: "Reopen this request?" };
    const done = await dialog({
      title: titles[to], submit: to === "declined" ? "Decline" : "Confirm", tone: to === "declined" ? "danger" : "primary",
      body: to === "declined" ? `${field({ name: "reason", label: "Reason", type: "textarea", cls: "short", hint: "The customer sees this." })}${toggle({ name: "notify", label: "Email the customer", checked: true })}`
        : to === "closed" ? `<p class="muted" style="margin:0">Use this when the conversation ended without a quote. Any unpaid quote stops working.</p>${toggle({ name: "notify", label: "Email the customer", checked: false })}`
        : `<p class="muted" style="margin:0">${to === "reviewing" ? "The customer sees that you're looking at their brief." : "It goes back to New."}</p>`,
      onSubmit: (f) => post(`/api/admin/requests/${r.id}/status`, { status: to, reason: f.reason?.value || "", notify: f.notify ? f.notify.checked : true }),
    });
    if (done) { toast(`Request ${REQ_STATUS[to].toLowerCase()}.`, "ok"); state.refreshBadges?.(); reload(); }
  }));
}

