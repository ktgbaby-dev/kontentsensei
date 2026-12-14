// Payments: every Paystack attempt, successful or not, with totals for the filtered range.
import { esc, naira, listPage, pill, fmtDateTime, ATTEMPT_STATUS, ATTEMPT_TONE } from "../core.js";

export function list(el, { query }) {
  return listPage(el, {
    path: "/payments", query, title: "Payments", endpoint: "/api/admin/payments",
    sub: "Every Paystack payment attempt. Only verified, successful payments count as money received.",
    filters: [
      { type: "search", placeholder: "Paystack or order reference, name or email" },
      { name: "status", label: "Result", options: [["", "All results"], ...Object.entries(ATTEMPT_STATUS)] },
      { type: "date", name: "from", label: "From" }, { type: "date", name: "to", label: "To" },
    ],
    empty: { icon: "card", title: "No payments yet", text: "Each time a customer goes to Paystack, the attempt is recorded here." },
    rowHref: (p) => `#/orders/${p.order_id}`,
    extra: (box, d) => { box.innerHTML = `<div class="stats"><div class="stat"><div class="label">Received (verified)</div><div class="value">${naira(d.collected_kobo)}</div><div class="note">Matching the filters above</div></div><div class="stat"><div class="label">Refunded</div><div class="value">${naira(d.refunded_kobo)}</div></div></div>`; },
    columns: [
      { label: "Paystack reference", cell: (p) => `<div class="mono">${esc(p.reference)}</div><div class="sub">Order <a href="#/orders/${p.order_id}">${esc(p.order_reference)}</a></div>` },
      { label: "Customer", cell: (p) => `<div>${esc(p.customer_name)}</div><div class="sub">${esc(p.customer_email)}</div>` },
      { label: "Amount", cls: "right", cell: (p) => `<span class="num">${naira(p.paid_amount_kobo ?? p.amount_kobo)}</span>` },
      { label: "Result", cell: (p) => `${pill(p.status_label || ATTEMPT_STATUS[p.status], ATTEMPT_TONE[p.status])}${p.gateway_response && p.status !== "success" ? `<div class="sub">${esc(p.gateway_response)}</div>` : ""}` },
      { label: "Method", cell: (p) => esc(p.channel || "") },
      { label: "When", cell: (p) => `<span class="nowrap">${fmtDateTime(p.paid_at || p.created_at)}</span>` },
    ],
  });
}
