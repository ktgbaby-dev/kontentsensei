// Settings: alerts and customer emails, order rules, team logins, and the email log / automation.
import {
  api, post, esc, icon, head, loading, failed, field, toggle, dialog, confirmDialog, table, pill, toast, errMessage, busy, reportError, clearErrors,
  fmtDateTime, relTime, state, hrefWith, ORDER_STATUS, SUB_LABEL, EMAIL_STATUS, EMAIL_TONE, copyText, go,
} from "../core.js";

const ALL_TABS = [["notifications", "Notifications", true], ["orders", "Orders and quotes", true], ["team", "Team", true], ["emails", "Email log", false]];
const JOB_LABEL = { cron: "Scheduled run", "dev-cron": "Scheduled run (local)", manual: "Run by hand" };
const ENTITY_PATH = { order: "orders", submission: "distribution", request: "requests", message: "messages", customer: "customers" };

export async function view(el, { params, query }) {
  const isOwner = state.user.role === "owner";
  const tabs = ALL_TABS.filter(([, , ownerOnly]) => isOwner || !ownerOnly);
  const tab = tabs.some(([t]) => t === params[0]) ? params[0] : tabs[0][0];
  el.innerHTML = `${head({ title: "Settings", sub: isOwner ? "How the business runs behind the scenes." : "Some settings are only available to the owner account." })}
    <nav class="tabs" aria-label="Settings sections">${tabs.map(([t, l]) => `<a href="#/settings/${t}"${t === tab ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav><div data-tab>${loading()}</div>`;
  const box = el.querySelector("[data-tab]");
  const reload = () => view(el, { params: [tab], query });
  try {
    if (tab === "emails") return await emails(box, query, reload);
    if (tab === "team") return await team(box, reload);
    const d = await api("/api/admin/settings");
    if (tab === "notifications") notifications(box, d);
    else orderRules(box, d);
  } catch (err) { failed(box, err, reload); }
}

function saveForm(box, html, section, collect) {
  box.innerHTML = `<form class="a-form" novalidate>${html}<div class="save-bar"><span class="msg" data-msg></span><button class="btn btn-primary" type="submit">Save</button></div></form>`;
  const form = box.querySelector("form");
  form.addEventListener("input", () => { form.querySelector("[data-msg]").textContent = "Unsaved changes."; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); clearErrors(form);
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try { await api(`/api/admin/settings/${section}`, { method: "PUT", body: collect(form) }); busy(btn, false); form.querySelector("[data-msg]").textContent = "Saved."; toast("Saved.", "ok"); }
    catch (err) { busy(btn, false); reportError(form, err); }
  });
  return form;
}

function notifications(box, d) {
  const n = d.settings.notifications;
  const orderKeys = Object.keys(n.customer_order_status), subKeys = Object.keys(n.customer_submission_status);
  saveForm(box, `
    <fieldset><legend>Alerts to you</legend><p class="hint-top">Where alerts about new business go. Up to 5 addresses, separated by commas.</p>
      ${field({ name: "owner_emails", label: "Send alerts to", value: n.owner_emails, hint: d.system.email ? "" : "Emails can't go out until RESEND_API_KEY is added in the hosting settings." })}
      <div class="form-grid gap-top">${toggle({ name: "new_order", label: "A new paid order", checked: n.new_order })}${toggle({ name: "new_submission", label: "A release is submitted or resubmitted", checked: n.new_submission })}
      ${toggle({ name: "new_request", label: "A new custom request", checked: n.new_request })}${toggle({ name: "new_message", label: "A message from the contact form", checked: n.new_message })}
      ${toggle({ name: "new_customer", label: "A first-time customer pays", checked: n.new_customer })}</div></fieldset>
    <fieldset><legend>Emails to customers about their order</legend><p class="hint-top">Customers always get their order confirmation and receipt. Choose which status changes also send an email. You can still choose per change on each order.</p>
      <div class="form-grid">${orderKeys.map((k) => toggle({ name: `o_${k}`, label: ORDER_STATUS[k] || k, checked: n.customer_order_status[k] })).join("")}</div></fieldset>
    <fieldset><legend>Emails to artists about their release</legend><p class="hint-top">"Action required" always sends an email, because the artist has to do something.</p>
      <div class="form-grid">${subKeys.map((k) => toggle({ name: `s_${k}`, label: SUB_LABEL[k] || k, checked: n.customer_submission_status[k] })).join("")}</div></fieldset>`, "notifications", (f) => ({
    owner_emails: f.elements.owner_emails.value,
    new_order: f.elements.new_order.checked, new_submission: f.elements.new_submission.checked, new_request: f.elements.new_request.checked, new_message: f.elements.new_message.checked, new_customer: f.elements.new_customer.checked,
    customer_order_status: Object.fromEntries(orderKeys.map((k) => [k, f.elements[`o_${k}`].checked])),
    customer_submission_status: Object.fromEntries(subKeys.map((k) => [k, f.elements[`s_${k}`].checked])),
  }));
}

function orderRules(box, d) {
  const c = d.settings.commerce;
  saveForm(box, `<fieldset><legend>Orders and quotes</legend><div class="form-grid">
    ${field({ name: "unpaid_expiry_days", label: "Unpaid orders expire after (days)", value: c.unpaid_expiry_days, type: "number", attrs: 'min="1" max="60"', hint: "After this, an unpaid checkout can't be paid and is cancelled automatically." })}
    ${field({ name: "quote_valid_days", label: "Quotes are valid for (days)", value: c.quote_valid_days, type: "number", attrs: 'min="1" max="90"' })}
    ${field({ name: "download_days", label: "Download links work for (days)", value: c.download_days, type: "number", attrs: 'min="0" max="3650"', hint: "For digital products. 0 means no limit." })}
  </div></fieldset>`, "commerce", (f) => ({ unpaid_expiry_days: f.elements.unpaid_expiry_days.value, quote_valid_days: f.elements.quote_valid_days.value, download_days: f.elements.download_days.value }));
}

async function showTempPassword(user, temp) {
  await dialog({
    title: `Temporary password for ${user.name}`, submit: "", cancel: "Done",
    body: `<p>Give this to ${esc(user.name)} privately. They'll choose their own password when they first sign in. It won't be shown again.</p>
      <div class="muted-box"><span class="mono" style="font-size:1.1rem;word-break:break-all">${esc(temp)}</span></div>
      <div><button class="btn btn-ghost btn-sm" type="button" data-copy-temp>${icon("copy")}Copy password</button></div>
      <p class="small muted">Sign-in page: ${esc(location.origin)}/admin</p>`,
  });
}

async function team(box, reload) {
  const { users } = await api("/api/admin/users");
  box.innerHTML = `<div class="card-head"><p class="muted" style="margin:0">Team members can manage orders, releases, products and content. Only the owner can refund, delete, manage logins and change these settings.</p><button class="btn btn-primary btn-sm" type="button" data-new>${icon("plus")}Add a login</button></div>
    <div class="a-table-wrap">${table([
      { label: "Person", cell: (u) => `<div class="main">${esc(u.name)}${u.id === state.user.id ? ' <span class="badge-soft">You</span>' : ""}</div><div class="sub">${esc(u.email)}</div>` },
      { label: "Role", cell: (u) => (u.role === "owner" ? "Owner" : "Team member") },
      { label: "Status", cell: (u) => (u.active ? (u.must_change_password ? pill("Hasn't signed in yet", "warn") : pill("Active", "ok")) : pill("Switched off", "navy")) },
      { label: "Last sign-in", cell: (u) => (u.last_login_at ? relTime(u.last_login_at) : "Never") },
      { label: "", cls: "actions", cell: (u) => (u.id === state.user.id ? "" : `<button class="btn btn-ghost btn-sm" type="button" data-reset="${u.id}">Reset password</button> <button class="btn btn-ghost btn-sm" type="button" data-active="${u.id}:${u.active ? 0 : 1}">${u.active ? "Switch off" : "Switch on"}</button>`) },
    ], users)}</div>`;
  box.querySelector("[data-new]").addEventListener("click", async () => {
    const out = await dialog({
      title: "Add a login", submit: "Create login",
      body: `${field({ name: "name", label: "Name" })}${field({ name: "email", label: "Email address", type: "email" })}<div class="field"><span class="label">Role</span><label class="check"><input type="radio" name="role" value="staff" checked> Team member</label><label class="check"><input type="radio" name="role" value="owner"> Owner (full access)</label></div>`,
      onSubmit: (f, data) => post("/api/admin/users", data),
    });
    if (out) { await showTempPassword(out.user, out.temporaryPassword); reload(); }
  });
  box.onclick = async (e) => {
    const r = e.target.closest("[data-reset]"), a = e.target.closest("[data-active]");
    try {
      if (r) {
        const u = users.find((x) => x.id === Number(r.dataset.reset));
        if (!(await confirmDialog(`Reset ${esc(u.name)}'s password?`, "Their current password stops working and they're signed out. You'll get a temporary password to give them.", "Reset password"))) return;
        const out = await post(`/api/admin/users/${u.id}/reset`);
        await showTempPassword(u, out.temporaryPassword); reload();
      } else if (a) {
        const [id, on] = a.dataset.active.split(":").map(Number);
        const u = users.find((x) => x.id === id);
        if (!on && !(await confirmDialog(`Switch off ${esc(u.name)}'s login?`, "They're signed out and can't sign in until you switch it back on.", "Switch off", "danger"))) return;
        await post(`/api/admin/users/${id}/active`, { active: !!on }); toast(on ? "Login switched on." : "Login switched off.", "ok"); reload();
      }
    } catch (err) { toast(errMessage(err), "bad"); }
  };
}
document.addEventListener("click", copyHandler);
function copyHandler(e) {
  const b = e.target.closest("[data-copy-temp]");
  if (b) copyText(b.closest("form").querySelector(".mono").textContent);
}

async function emails(box, query, reload) {
  const isOwner = state.user.role === "owner";
  const params = new URLSearchParams(Object.entries({ status: query.status || "", page: query.page || "" }).filter(([, v]) => v));
  const d = await api(`/api/admin/notifications${params.toString() ? `?${params}` : ""}`);
  box.innerHTML = `${d.email_configured ? "" : `<div class="notice warn" style="margin-bottom:16px">${icon("alert")}<div><strong>Emails aren't set up.</strong> Nothing is being delivered. Add RESEND_API_KEY and EMAIL_FROM in the hosting settings, then retry the emails below.</div></div>`}
    <div class="filters"><div class="field"><label for="e-status">Status</label><select class="select" id="e-status">${[["", "All emails"], ...Object.entries(EMAIL_STATUS)].map(([v, l]) => `<option value="${v}"${(query.status || "") === v ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      ${isOwner ? `<div class="btn-row" style="margin-left:auto"><button class="btn btn-ghost btn-sm" type="button" data-test>${icon("mail")}Send a test email</button><button class="btn btn-ghost btn-sm" type="button" data-run>${icon("refresh")}Run daily tasks now</button></div>` : ""}</div>
    ${d.rows.length ? `<div class="a-table-wrap">${table([
      { label: "Email", cell: (m) => `<div class="main">${esc(m.subject)}</div><div class="sub">To ${esc(m.recipient)}${m.ref_type && ENTITY_PATH[m.ref_type] && m.ref_id ? ` · <a href="#/${ENTITY_PATH[m.ref_type]}/${m.ref_id}">open record</a>` : ""}</div>${m.last_error ? `<div class="sub" style="color:var(--bad)">${esc(m.last_error)}</div>` : ""}` },
      { label: "Status", cell: (m) => `${pill(EMAIL_STATUS[m.status] || m.status, EMAIL_TONE[m.status])}${m.attempts > 1 ? `<div class="sub">${m.attempts} attempts</div>` : ""}` },
      { label: "When", cell: (m) => `<span class="nowrap">${fmtDateTime(m.sent_at || m.created_at)}</span>` },
      { label: "", cls: "actions", cell: (m) => (["failed", "skipped"].includes(m.status) ? `<button class="btn btn-ghost btn-sm" type="button" data-retry="${m.id}">Retry</button>` : "") },
    ], d.rows)}</div>
    ${d.pages > 1 ? `<div class="pager"><span>Page ${d.page} of ${d.pages}</span><div class="btn-row">${d.page > 1 ? `<a class="btn btn-ghost btn-sm" href="${hrefWith("/settings/emails", { ...query, page: d.page - 1 })}">Previous</a>` : ""}${d.page < d.pages ? `<a class="btn btn-ghost btn-sm" href="${hrefWith("/settings/emails", { ...query, page: d.page + 1 })}">Next</a>` : ""}</div></div>` : ""}`
    : `<div class="empty"><span class="icon-tile">${icon("mail")}</span><h3>No emails${query.status ? " with this status" : " yet"}</h3><p>Every email the site sends is logged here.</p></div>`}
    <div class="a-card gap-top"><h2>Daily tasks</h2><p class="small muted" style="margin-top:-6px">These run automatically once a day: re-check pending payments with Paystack, send or retry queued emails, expire unpaid checkouts, and clear out abandoned uploads.</p>
      ${d.runs.length ? `<ul class="a-list">${d.runs.map((r) => `<li><div><div class="t">${esc(JOB_LABEL[r.job] || r.job)}</div><div class="d">${fmtDateTime(r.started_at)}</div></div>${pill(r.ok ? "Finished" : r.finished_at ? "Had errors" : "Running", r.ok ? "ok" : r.finished_at ? "bad" : "warn")}</li>`).join("")}</ul>` : `<p class="muted">Hasn't run yet.</p>`}</div>`;
  box.querySelector("#e-status").addEventListener("change", (e) => go("/settings/emails", { status: e.target.value }, { replace: true }));
  box.onclick = async (e) => {
    const rt = e.target.closest("[data-retry]"), test = e.target.closest("[data-test]"), run = e.target.closest("[data-run]");
    const btn = rt || test || run;
    if (!btn) return;
    busy(btn, true, "Working…");
    try {
      if (rt) { await post(`/api/admin/notifications/${rt.dataset.retry}/retry`); toast("Retried. See the status below.", "ok"); }
      if (test) { const out = await post("/api/admin/test-email"); toast(`Test email sent to ${Array.isArray(out.to) ? out.to.join(", ") : "your alert address"}.`, "ok"); }
      if (run) { await post("/api/admin/run-automation"); toast("Daily tasks finished.", "ok"); }
      state.refreshBadges?.(); reload();
    } catch (err) { busy(btn, false); toast(errMessage(err), "bad"); }
  };
}
