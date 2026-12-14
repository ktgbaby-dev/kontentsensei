// Orders: list and detail. "Paid" is only ever set by a verified Paystack payment; the owner moves paid orders through the work.
import {
  api, post, esc, naira, icon, head, loading, failed, fmtDateTime, pill, listPage, table, bindRows, kv, dialog, confirmDialog, field, toggle,
  ORDER_STATUS, PAYMENT_STATUS, ORDER_TONE, PAY_TONE, ATTEMPT_STATUS, ATTEMPT_TONE, TYPE_LABEL, SUB_LABEL, SUB_TONE, activityHtml, emailsHtml,
  notesCard, bindNotes, messageCard, bindMessage, resendLink, copyText, fullLink, toast, errMessage, busy, state, relTime, reportError,
} from "../core.js";

const opts = (map, all) => [["", all], ...Object.entries(map)];

export function list(el, { query }) {
  return listPage(el, {
    path: "/orders", query, title: "Orders", endpoint: "/api/admin/orders",
    sub: "Every checkout, from first click to completed work.",
    filters: [
      { type: "search", placeholder: "Reference, name or email" },
      { name: "status", label: "Status", options: [["", "All statuses"], ["open", "Open (paid, not finished)"], ...Object.entries(ORDER_STATUS)] },
      { name: "payment", label: "Payment", options: opts(PAYMENT_STATUS, "Any payment") },
      { name: "type", label: "Type", options: opts(TYPE_LABEL, "All types") },
      { type: "date", name: "from", label: "From" },
      { type: "date", name: "to", label: "To" },
    ],
    empty: { icon: "bag", title: "No orders yet", text: "Orders appear here as soon as someone starts a checkout." },
    rowHref: (o) => `#/orders/${o.id}`,
    columns: [
      { label: "Order", cell: (o) => `<div class="main"><a href="#/orders/${o.id}">${esc(o.reference)}</a></div><div class="sub">${esc(o.items || TYPE_LABEL[o.product_type] || "")}</div>${o.needs_attention ? `<div class="attn">${icon("alert")}Needs attention</div>` : ""}` },
      { label: "Customer", cell: (o) => `<div>${esc(o.customer_name)}</div><div class="sub">${esc(o.customer_email)}</div>` },
      { label: "Total", cls: "right", cell: (o) => `<span class="num">${naira(o.total_kobo)}</span>` },
      { label: "Status", cell: (o) => pill(ORDER_STATUS[o.status] || o.status, ORDER_TONE[o.status]) },
      { label: "Payment", cell: (o) => pill(PAYMENT_STATUS[o.payment_status] || o.payment_status, PAY_TONE[o.payment_status]) },
      { label: "Placed", cell: (o) => `<span class="nowrap">${fmtDateTime(o.created_at)}</span>` },
    ],
  });
}

const STATUS_HINT = {
  processing: "Payment received and the work is queued.",
  in_progress: "You're working on it.",
  awaiting_customer: "You need something from the customer. Say exactly what, and they'll see it on their order page and by email.",
  completed: "The work is finished and delivered.",
};

export async function detail(el, { params }) {
  const id = Number(params[0]);
  el.innerHTML = loading();
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/orders/${id}`); } catch (err) { return failed(el, err, load); }
    render(el, d, load);
  };
  await load();
}

function render(el, d, reload) {
  const o = d.order;
  const isOwner = state.user.role === "owner";
  const nextWork = (o.next || []).filter((s) => s !== "cancelled");
  const canCancel = (o.next || []).includes("cancelled");
  const canVerify = ["unpaid", "pending", "failed"].includes(o.payment_status) && d.payments.length > 0;
  const canRefund = isOwner && o.payment_status === "paid";
  const link = fullLink(d.customer_link);
  const intake = Array.isArray(o.intake) ? o.intake.filter((x) => x && (x.value ?? "") !== "") : [];

  el.innerHTML = `${head({
    title: `Order ${o.reference}`, back: { href: "#/orders", label: "Orders" },
    sub: `#${o.order_number} · placed ${fmtDateTime(o.created_at)}${o.kind === "quote" ? " · from a custom quote" : ""}`,
    pills: `${pill(o.status_label, ORDER_TONE[o.status])}${o.payment_label !== o.status_label ? pill(o.payment_label, PAY_TONE[o.payment_status]) : ""}`,
    actions: `<button class="btn btn-ghost btn-sm" type="button" data-copy>${icon("copy")}Copy customer link</button><a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener">${icon("ext")}Customer view</a>`,
  })}
  ${o.needs_attention ? `<div class="notice warn" style="margin-bottom:18px">${icon("alert")}<div><strong>Needs attention</strong><p>${esc(o.needs_attention)}</p><p><button class="btn-link" type="button" data-clear-attn>Mark as handled</button></p></div></div>` : ""}
  <div class="a-cols"><div>
    <div class="a-card"><h2>Move the work along</h2>
      ${nextWork.length ? `<form class="a-form" data-status novalidate style="gap:14px">
        <div class="field"><label for="o-next">New status</label><select class="select" id="o-next" name="status" data-field="status">${nextWork.map((s) => `<option value="${s}">${esc(ORDER_STATUS[s])}</option>`).join("")}</select><p class="hint" data-hint>${esc(STATUS_HINT[nextWork[0]] || "")}</p></div>
        ${field({ name: "note", label: "Note for the customer", type: "textarea", cls: "short", opt: true, hint: "Shown on their order page and in the email." })}
        ${toggle({ name: "notify", label: "Email the customer about this change", checked: true })}
        <div class="btn-row"><button class="btn btn-primary btn-sm" type="submit">Update status</button></div></form>`
      : `<p class="muted">${o.payment_status !== "paid" && o.status === "pending_payment" ? "This order hasn't been paid, so there's no work to start. It can only be cancelled." : o.status === "completed" ? "This order is complete." : "No further status changes are possible."}</p>`}
      <div class="btn-row" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line-2)">
        ${canVerify ? `<button class="btn btn-ghost btn-sm" type="button" data-verify>${icon("refresh")}Check payment with Paystack</button>` : ""}
        ${o.payment_status === "refund_pending" ? `<button class="btn btn-ghost btn-sm" type="button" data-refund-check>${icon("refresh")}Check refund status</button>` : ""}
        <button class="btn btn-ghost btn-sm" type="button" data-resend>${icon("mail")}Email the customer their link</button>
        ${canCancel ? `<button class="btn btn-ghost btn-sm" type="button" data-cancel>${icon("close")}Cancel order</button>` : ""}
        ${canRefund ? `<button class="btn btn-ghost btn-sm" type="button" data-refund style="color:var(--bad)">${icon("refresh")}Refund</button>` : ""}
      </div></div>

    <div class="a-card"><h2>What was ordered</h2>
      ${table([
        { label: "Item", cell: (i) => `<div class="main">${esc(i.product_name)}</div>${i.package_name ? `<div class="sub">${esc(i.package_name)}</div>` : ""}${i.delivery_period ? `<div class="sub">Delivery: ${esc(i.delivery_period)}</div>` : ""}` },
        { label: "Qty", cls: "right", cell: (i) => `<span class="num">${i.quantity}</span>` },
        { label: "Price", cls: "right", cell: (i) => `<span class="num">${naira(i.unit_price_kobo)}</span>${i.regular_unit_kobo > i.unit_price_kobo ? `<div class="sub"><s>${naira(i.regular_unit_kobo)}</s></div>` : ""}` },
        { label: "Total", cls: "right", cell: (i) => `<span class="num">${naira(i.line_total_kobo)}</span>` },
      ], d.items)}
      <div style="margin-top:12px">${kv([
        o.discount_kobo ? ["Discount", `−${naira(o.discount_kobo)}`] : null,
        ["Total", `<span class="num">${naira(o.total_kobo)}</span>`],
      ].filter(Boolean))}</div>
      ${d.items.some((i) => i.deliverables?.length) ? `<h3 class="gap-top" style="font-size:.95rem">Deliverables promised</h3><ul class="check-list">${[...new Set(d.items.flatMap((i) => i.deliverables || []))].map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    </div>

    ${intake.length || o.customer_note ? `<div class="a-card"><h2>The customer's brief</h2>${kv([...intake.map((x) => [x.label || x.key, esc(x.value)]), ["Anything else", esc(o.customer_note || "")]])}</div>` : ""}

    ${d.submission || d.request ? `<div class="a-card"><h2>Linked records</h2><ul class="a-list">
      ${d.submission ? `<li><div><a class="t" href="#/distribution/${d.submission.id}">Release ${esc(d.submission.reference)}</a><div class="d">Distribution submission</div></div>${pill(SUB_LABEL[d.submission.status] || d.submission.status, SUB_TONE[d.submission.status])}</li>` : ""}
      ${d.request ? `<li><div><a class="t" href="#/requests/${d.request.id}">Request ${esc(d.request.reference)}</a><div class="d">Custom request this quote came from</div></div></li>` : ""}</ul></div>` : ""}

    <div class="a-card"><h2>Payments</h2>${d.payments.length ? table([
      { label: "Paystack reference", cell: (p) => `<span class="mono">${esc(p.reference)}</span><div class="sub">${fmtDateTime(p.created_at)}</div>` },
      { label: "Amount", cls: "right", cell: (p) => `<span class="num">${naira(p.paid_amount_kobo ?? p.amount_kobo)}</span>` },
      { label: "Result", cell: (p) => `${pill(ATTEMPT_STATUS[p.status] || p.status, ATTEMPT_TONE[p.status])}${p.gateway_response ? `<div class="sub">${esc(p.gateway_response)}</div>` : ""}${p.last_error ? `<div class="sub">${esc(p.last_error)}</div>` : ""}` },
      { label: "Method", cell: (p) => esc(p.channel || "") },
    ], d.payments) : `<p class="muted">The customer hasn't started a payment yet.</p>`}
      ${d.refunds.length ? `<h3 class="gap-top" style="font-size:.95rem">Refunds</h3><ul class="a-list">${d.refunds.map((r) => `<li><div><div class="t">${naira(r.amount_kobo)}</div><div class="d">${fmtDateTime(r.created_at)}${r.last_error ? ` · ${esc(r.last_error)}` : ""}</div></div>${pill(String(r.status || "").replace(/_/g, " "), r.status === "processed" ? "ok" : r.status === "failed" ? "bad" : "warn")}</li>`).join("")}</ul>` : ""}
    </div>

    <div class="a-card"><h2>History</h2>${activityHtml(d.activity)}</div>
  </div><div>
    <div class="a-card"><h2>Customer</h2>${kv([
      ["Name", d.customer ? `<a href="#/customers/${d.customer.id}">${esc(o.customer_name)}</a>` : esc(o.customer_name)],
      ["Email", `<a href="mailto:${esc(o.customer_email)}">${esc(o.customer_email)}</a>`],
      ["Phone", esc(o.customer_phone || "")],
      ["Country", esc(o.customer_country || "")],
      ["Paid orders", d.customer ? String(d.customer.paid_orders) : ""],
    ])}</div>
    <div class="a-card"><h2>Key dates</h2>${kv([
      ["Placed", fmtDateTime(o.created_at)], ["Paid", fmtDateTime(o.paid_at)], ["Completed", fmtDateTime(o.completed_at)],
      ["Cancelled", o.cancelled_at ? `${fmtDateTime(o.cancelled_at)}${o.cancel_reason ? `<div class="small muted">${esc(o.cancel_reason)}</div>` : ""}` : ""],
      ["Unpaid link expires", o.payment_status !== "paid" && o.expires_at ? fmtDateTime(o.expires_at) : ""],
      ["Downloads", d.downloads?.n ? `${d.downloads.n}${d.downloads.last ? ` · last ${relTime(d.downloads.last)}` : ""}` : ""],
    ])}</div>
    ${messageCard("order", o.id, { to: o.customer_email, subject: `About your order ${o.reference}` })}
    ${notesCard("order", o.id, d.notes)}
    <div class="a-card"><h2>Emails</h2>${emailsHtml(d.emails)}</div>
  </div></div>`;

  bindRows(el);
  bindNotes(el, reload);
  bindMessage(el, reload);
  const $ = (s) => el.querySelector(s);
  $("[data-copy]").addEventListener("click", () => copyText(link));
  $("[data-resend]").addEventListener("click", () => resendLink("order", o.id));

  const statusForm = $("[data-status]");
  if (statusForm) {
    statusForm.status.addEventListener("change", () => { $("[data-hint]").textContent = STATUS_HINT[statusForm.status.value] || ""; });
    statusForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = statusForm.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
      try {
        await post(`/api/admin/orders/${o.id}/status`, { status: statusForm.status.value, note: statusForm.note.value, notify: statusForm.notify.checked });
        toast(`Order moved to ${ORDER_STATUS[statusForm.status.value]}.`, "ok");
        state.refreshBadges?.(); reload();
      } catch (err) { busy(btn, false); reportError(statusForm, err); }
    });
  }

  $("[data-clear-attn]")?.addEventListener("click", async () => {
    try { await post(`/api/admin/orders/${o.id}/clear-attention`); toast("Marked as handled.", "ok"); state.refreshBadges?.(); reload(); }
    catch (err) { toast(errMessage(err), "bad"); }
  });

  $("[data-verify]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget; busy(btn, true, "Checking…");
    try {
      const out = await post(`/api/admin/orders/${o.id}/verify-payment`);
      const paid = out.order?.payment_status === "paid";
      toast(paid ? "Paystack confirmed the payment. The order is now paid." : `Paystack says: ${out.result?.message || out.result?.status || "not paid yet"}.`, paid ? "ok" : "");
      reload();
    } catch (err) { busy(btn, false); toast(errMessage(err), "bad"); }
  });

  $("[data-refund-check]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget; busy(btn, true, "Checking…");
    try { const out = await post(`/api/admin/orders/${o.id}/refund-check`); toast(`Refund status: ${String(out.refund?.status || "unchanged").replace(/_/g, " ")}.`); reload(); }
    catch (err) { busy(btn, false); toast(errMessage(err), "bad"); }
  });

  $("[data-cancel]")?.addEventListener("click", async () => {
    const paid = o.payment_status === "paid";
    const done = await dialog({
      title: `Cancel order ${o.reference}?`, submit: "Cancel order", tone: "danger", cancel: "Keep order",
      body: `${paid ? `<div class="notice warn">${icon("alert")}<div>This order has been paid. Cancelling does <strong>not</strong> refund the customer. Use Refund if you need to return their money.</div></div>` : ""}
        ${field({ name: "note", label: "Reason", type: "textarea", cls: "short", opt: !paid, hint: "The customer sees this." })}${toggle({ name: "notify", label: "Email the customer", checked: true })}`,
      onSubmit: (form) => post(`/api/admin/orders/${o.id}/cancel`, { reason: form.note.value, notify: form.notify.checked }),
    });
    if (done) { toast("Order cancelled.", "ok"); state.refreshBadges?.(); reload(); }
  });

  $("[data-refund]")?.addEventListener("click", async () => {
    const done = await dialog({
      title: `Refund ${naira(o.total_kobo)}?`, submit: `Refund ${naira(o.total_kobo)}`, tone: "danger", cancel: "Don't refund",
      body: `<p>Paystack will return the full payment to ${esc(o.customer_name)}'s original payment method. This can't be undone from here.</p><p class="small muted">Refunds usually take a few working days to reach the customer. The order shows "Refund in progress" until Paystack confirms it.</p>`,
      onSubmit: () => post(`/api/admin/orders/${o.id}/refund`, { confirm: true }),
    });
    if (done) { toast("Refund sent to Paystack.", "ok"); reload(); }
  });
}

