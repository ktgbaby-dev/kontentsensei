// Customers: everyone who ordered, submitted, asked for a quote or wrote in, with their full history.
import {
  api, esc, naira, icon, head, loading, failed, fmtDateTime, pill, listPage, kv, table, bindRows, field, selectField, countryOptions,
  ORDER_TONE, PAY_TONE, PAYMENT_STATUS, SUB_TONE, REQ_TONE, MSG_STATUS, MSG_TONE, activityHtml, notesCard, bindNotes, messageCard, bindMessage,
  toast, busy, reportError, clearErrors, relTime,
} from "../core.js";

export function list(el, { query }) {
  return listPage(el, {
    path: "/customers", query, title: "Customers", endpoint: "/api/admin/customers",
    sub: "Private customer records. Only people with a dashboard login can see them.",
    filters: [{ type: "search", placeholder: "Name, email, phone or artist name" }],
    empty: { icon: "users", title: "No customers yet", text: "A customer record is created the first time someone orders, submits a release, asks for a quote or sends a message." },
    rowHref: (c) => `#/customers/${c.id}`,
    columns: [
      { label: "Customer", cell: (c) => `<div class="main"><a href="#/customers/${c.id}">${esc(c.name)}</a></div><div class="sub">${esc(c.email)}${c.artist_name ? ` · ${esc(c.artist_name)}` : ""}</div>` },
      { label: "Country", cell: (c) => esc(c.country || "") },
      { label: "Paid orders", cls: "right", cell: (c) => `<span class="num">${c.paid_orders}</span>` },
      { label: "Spent", cls: "right", cell: (c) => `<span class="num">${naira(c.spent_kobo)}</span>` },
      { label: "Releases", cls: "right", cell: (c) => `<span class="num">${c.submissions}</span>` },
      { label: "Last active", cell: (c) => `<span class="nowrap">${relTime(c.last_activity_at || c.created_at)}</span>` },
    ],
  });
}

export async function detail(el, { params }) {
  const id = Number(params[0]);
  el.innerHTML = loading();
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/customers/${id}`); } catch (err) { return failed(el, err, load); }
    render(el, d, load);
  };
  await load();
}

function render(el, d, reload) {
  const c = d.customer;
  const section = (title, rows, cols, href) => (rows.length ? `<div class="a-card"><h2>${title}</h2>${table(cols, rows, href)}</div>` : "");
  el.innerHTML = `${head({ title: c.name, back: { href: "#/customers", label: "Customers" }, sub: `${esc(c.email)} · customer since ${fmtDateTime(c.created_at)}` })}
  <div class="stats"><div class="stat"><div class="label">Spent</div><div class="value">${naira(d.totals.spent_kobo)}</div></div><div class="stat"><div class="label">Paid orders</div><div class="value">${d.totals.paid_orders}</div></div><div class="stat"><div class="label">Releases</div><div class="value">${d.submissions.length}</div></div><div class="stat"><div class="label">Last active</div><div class="value" style="font-size:1.1rem">${esc(relTime(c.last_activity_at || c.created_at))}</div></div></div>
  <div class="a-cols"><div>
    ${section("Orders", d.orders, [
      { label: "Order", cell: (o) => `<a class="main" href="#/orders/${o.id}">${esc(o.reference)}</a><div class="sub">${esc(o.items || "")}</div>` },
      { label: "Total", cls: "right", cell: (o) => `<span class="num">${naira(o.total_kobo)}</span>` },
      { label: "Status", cell: (o) => pill(o.status_label, ORDER_TONE[o.status]) },
      { label: "Payment", cell: (o) => pill(o.payment_label || PAYMENT_STATUS[o.payment_status], PAY_TONE[o.payment_status]) },
      { label: "Placed", cell: (o) => `<span class="nowrap">${fmtDateTime(o.created_at)}</span>` },
    ], (o) => `#/orders/${o.id}`)}
    ${section("Releases", d.submissions, [
      { label: "Release", cell: (s) => `<a class="main" href="#/distribution/${s.id}">${esc(s.release_title || "Untitled")}</a><div class="sub">${esc(s.reference)}</div>` },
      { label: "Status", cell: (s) => pill(s.status_label, SUB_TONE[s.status]) },
      { label: "Started", cell: (s) => `<span class="nowrap">${fmtDateTime(s.created_at)}</span>` },
    ], (s) => `#/distribution/${s.id}`)}
    ${section("Custom requests", d.requests, [
      { label: "Request", cell: (r) => `<a class="main" href="#/requests/${r.id}">${esc(r.reference)}</a>` },
      { label: "Status", cell: (r) => pill(r.status_label, REQ_TONE[r.status]) },
      { label: "Received", cell: (r) => `<span class="nowrap">${fmtDateTime(r.created_at)}</span>` },
    ], (r) => `#/requests/${r.id}`)}
    ${section("Messages", d.messages, [
      { label: "Message", cell: (m) => `<a class="main" href="#/messages/${m.id}">${esc(m.subject || m.topic || "Message")}</a>` },
      { label: "Status", cell: (m) => pill(MSG_STATUS[m.status] || m.status, MSG_TONE[m.status]) },
      { label: "Received", cell: (m) => `<span class="nowrap">${fmtDateTime(m.created_at)}</span>` },
    ], (m) => `#/messages/${m.id}`)}
    <div class="a-card"><h2>History</h2>${activityHtml(d.activity)}</div>
  </div><div>
    <div class="a-card"><h2>Details</h2><form class="a-form" data-edit novalidate style="gap:14px">
      ${field({ name: "name", label: "Name", value: c.name })}
      <div class="field"><label>Email</label><p style="margin:0;font-weight:600"><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p><p class="hint">The email can't be changed: it's how the customer's records are linked.</p></div>
      ${field({ name: "phone", label: "Phone", value: c.phone || "", type: "tel", opt: true })}
      <div class="field"><label for="c-country">Country</label><select class="select" id="c-country" name="country" data-field="country"><option value="">Not given</option>${countryOptions(c.country || "")}</select></div>
      ${field({ name: "artist_name", label: "Artist or label name", value: c.artist_name || "", opt: true })}
      <div><button class="btn btn-ghost btn-sm" type="submit">Save details</button></div></form></div>
    ${messageCard("customer", c.id, { to: c.email, shownOnPage: false })}
    ${notesCard("customer", c.id, d.notes)}
  </div></div>`;
  bindRows(el);
  bindNotes(el, reload);
  bindMessage(el, reload);
  const f = el.querySelector("[data-edit]");
  f.addEventListener("submit", async (e) => {
    e.preventDefault(); clearErrors(f);
    const btn = f.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try { await api(`/api/admin/customers/${c.id}`, { method: "PUT", body: { name: f.name.value, phone: f.phone.value, country: f.country.value, artist_name: f.artist_name.value } }); toast("Customer details saved.", "ok"); reload(); }
    catch (err) { busy(btn, false); reportError(f, err); }
  });
}

