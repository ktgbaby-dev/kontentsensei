// Shared dashboard plumbing: the API client, hash routes, page chrome, tables, dialogs, notes and messaging.
import { ApiError, esc, naira, fmtDate, fmtDateTime, fmtDay, fmtSize, icon as siteIcon, toast, busy, showFieldError, clearErrors, pill, lines, ORDER_TONE, SUB_TONE, REQ_TONE, SUB_LABEL, TYPE_LABEL, countryOptions, brandMark, waLink } from "/assets/js/app.js";

export { ApiError, esc, naira, fmtDate, fmtDateTime, fmtDay, fmtSize, toast, busy, showFieldError, clearErrors, pill, lines, ORDER_TONE, SUB_TONE, REQ_TONE, SUB_LABEL, TYPE_LABEL, countryOptions, brandMark, waLink };

export const state = { user: null, onSignedOut: null, onPasswordNeeded: null, refreshBadges: null };

// ---------------------------------------------------------------- API
export async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method, credentials: "same-origin",
      headers: { Accept: "application/json", "X-Requested-With": "ks-admin", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError(0, null); }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const err = new ApiError(res.status, data);
    if (res.status === 401 && data?.error === "signed_out") state.onSignedOut?.();
    if (res.status === 403 && data?.error === "must_change_password") state.onPasswordNeeded?.();
    throw err;
  }
  return data;
}
export const post = (path, body = {}) => api(path, { method: "POST", body });

// ---------------------------------------------------------------- icons (site set plus a few dashboard ones)
const EXTRA = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
  out: '<path d="M15 4h4v16h-4"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8M10 12h4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
};
export const icon = (name, cls = "") => (EXTRA[name]
  ? `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[name]}</svg>`
  : siteIcon(name, cls));

// ---------------------------------------------------------------- labels
export const ORDER_STATUS = { pending_payment: "Pending payment", paid: "Paid", processing: "Processing", in_progress: "In progress", awaiting_customer: "Awaiting customer", completed: "Completed", cancelled: "Cancelled", refunded: "Refunded" };
export const PAYMENT_STATUS = { unpaid: "Unpaid", pending: "Payment started", paid: "Paid", failed: "Payment failed", refund_pending: "Refund in progress", refunded: "Refunded" };
export const PAY_TONE = { unpaid: "warn", pending: "warn", paid: "ok", failed: "bad", refund_pending: "warn", refunded: "navy" };
export const REQ_STATUS = { new: "New", reviewing: "Reviewing", quoted: "Quote sent", paid: "Paid", declined: "Declined", closed: "Closed" };
export const MSG_STATUS = { new: "New", open: "Open", closed: "Closed" };
export const MSG_TONE = { new: "info", open: "warn", closed: "navy" };
export const ATTEMPT_STATUS = { initialized: "Started", pending: "Pending", success: "Successful", failed: "Failed", abandoned: "Abandoned", mismatch: "Amount mismatch", reversed: "Reversed", error: "Error" };
export const ATTEMPT_TONE = { initialized: "navy", pending: "warn", success: "ok", failed: "bad", abandoned: "navy", mismatch: "bad", reversed: "bad", error: "bad" };
export const EMAIL_STATUS = { pending: "Queued", sending: "Sending", sent: "Sent", failed: "Failed", cancelled: "Cancelled", skipped: "Not sent" };
export const EMAIL_TONE = { pending: "warn", sending: "warn", sent: "ok", failed: "bad", cancelled: "navy", skipped: "navy" };
export const RELEASE_TYPE = { single: "Single", ep: "EP", album: "Album" };
const ANY_STATUS = { ...ORDER_STATUS, ...SUB_LABEL, ...REQ_STATUS, ...MSG_STATUS, unpaid: "Unpaid" };
export const statusText = (s) => ANY_STATUS[s] || String(s || "").replace(/_/g, " ");

// ---------------------------------------------------------------- small helpers
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const koboToNaira = (k) => (k === null || k === undefined || k === "" ? "" : String(Number(k) / 100));
export const safeUrl = (u) => (/^https:\/\//i.test(String(u || "")) ? String(u) : null);
export const fullLink = (path) => (path ? new URL(path, location.origin).toString() : "");
export function relTime(v) {
  if (!v) return "";
  const s = (Date.now() - new Date(v).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(v);
}
export const lagosToday = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
export const isoDaysAgo = (n) => new Date(Date.now() + 3600e3 - n * 86400e3).toISOString().slice(0, 10);

export function errMessage(err) {
  if (err?.status === 429) return err.message || "Too many attempts. Wait a few minutes and try again.";
  return err?.message || "Something went wrong. Please try again.";
}
// Show a server error next to its field if there is one, else as a toast.
export function reportError(form, err) {
  if (!(form && showFieldError(form, err))) toast(errMessage(err), "bad");
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return toast("Copied.", "ok"); } catch { /* fall back below */ }
  // Older browsers or no clipboard permission: copy through a hidden, selected textarea.
  const ta = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  (document.querySelector("dialog[open]") || document.body).append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  if (ok) return toast("Copied.", "ok");
  // Last resort: show it, already selected, so it can be copied by hand.
  dialog({ title: "Copy this", submit: "", cancel: "Done", body: `<p class="small muted">Your browser blocked automatic copying. Press Ctrl+C (or long-press on a phone) to copy.</p><input class="input mono" type="text" readonly value="${esc(text)}" data-copy-box>` });
  setTimeout(() => { const box = document.querySelector("dialog[open] [data-copy-box]"); box?.focus(); box?.select(); }, 50);
}

// ---------------------------------------------------------------- routes
export function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, q = ""] = raw.split("?");
  return { path: path.replace(/\/+$/, "") || "/", query: Object.fromEntries(new URLSearchParams(q)) };
}
export function hrefWith(path, query = {}) {
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== "" && v !== null && v !== undefined)).toString();
  return `#${path}${q ? `?${q}` : ""}`;
}
export function go(path, query, { replace = false } = {}) {
  const h = hrefWith(path, query);
  if (replace) { history.replaceState(null, "", h); window.dispatchEvent(new HashChangeEvent("hashchange")); }
  else location.hash = h;
}

// ---------------------------------------------------------------- page chrome
export function head({ title, sub = "", back = null, pills = "", actions = "" }) {
  return `<div class="a-head"><div>${back ? `<a class="crumb" href="${back.href}">${icon("back")}${esc(back.label)}</a>` : ""}
    <h1>${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}${pills ? `<div class="pills">${pills}</div>` : ""}</div>
    ${actions ? `<div class="a-actions">${actions}</div>` : ""}</div>`;
}
export const loading = () => `<div class="empty-sm"><span class="spinner" aria-hidden="true"></span><span class="sr-only">Loading</span></div>`;
export function failed(el, err, retry) {
  el.innerHTML = `<div class="empty"><span class="icon-tile">${icon("alert")}</span><h3>${err?.status === 404 ? "Not found" : "Couldn't load this"}</h3><p>${esc(errMessage(err))}</p>${retry ? `<button class="btn btn-ghost btn-sm" type="button" data-retry>Try again</button>` : ""}</div>`;
  el.querySelector("[data-retry]")?.addEventListener("click", retry);
}
export const kv = (pairs) => `<dl class="a-kv">${pairs.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
export const field = ({ name, label, value = "", type = "text", hint = "", opt = false, cls = "", attrs = "", full = false }) => {
  const id = `f-${name.replace(/[^a-z0-9]/gi, "-")}-${Math.random().toString(36).slice(2, 7)}`;
  const control = type === "textarea"
    ? `<textarea class="textarea ${cls}" id="${id}" name="${esc(name)}" data-field="${esc(name)}" ${attrs}>${esc(value)}</textarea>`
    : `<input class="input ${cls}" id="${id}" name="${esc(name)}" data-field="${esc(name)}" type="${type}" value="${esc(value)}" ${attrs}>`;
  return `<div class="field${full ? " full" : ""}"><label for="${id}">${esc(label)}${opt ? ` <span class="opt">(optional)</span>` : ""}</label>${control}${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
};
export const selectField = ({ name, label, options, value = "", hint = "", full = false, opt = false }) => {
  const id = `f-${name.replace(/[^a-z0-9]/gi, "-")}-${Math.random().toString(36).slice(2, 7)}`;
  return `<div class="field${full ? " full" : ""}"><label for="${id}">${esc(label)}${opt ? ` <span class="opt">(optional)</span>` : ""}</label><select class="select" id="${id}" name="${esc(name)}" data-field="${esc(name)}">${options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
};
export const toggle = ({ name, label, checked = false, attrs = "" }) => `<label class="switch"><input type="checkbox" name="${esc(name)}" data-field="${esc(name)}"${checked ? " checked" : ""} ${attrs}><span class="sw-track" aria-hidden="true"></span>${esc(label)}</label>`;
export const linesOf = (arr) => (Array.isArray(arr) ? arr.join("\n") : "");

// ---------------------------------------------------------------- dialogs
// opts: { title, body (html), submit, tone, onSubmit(form, data) -> result | throws }. Resolves with the result, or null if closed.
export function dialog({ title, body = "", submit = "Save", tone = "primary", cancel = "Cancel", onSubmit }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "a-dialog";
    d.innerHTML = `<form novalidate><h2>${esc(title)}</h2>${body}<div class="btn-row"><button class="btn btn-ghost" type="button" data-close>${esc(cancel)}</button>${submit ? `<button class="btn ${tone === "danger" ? "btn-danger" : "btn-primary"}" type="submit">${esc(submit)}</button>` : ""}</div></form>`;
    document.body.append(d);
    const form = d.querySelector("form");
    let result = null;
    d.addEventListener("close", () => { d.remove(); resolve(result); });
    d.querySelector("[data-close]").addEventListener("click", () => d.close());
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearErrors(form);
      const btn = form.querySelector('button[type="submit"]');
      busy(btn, true, "Working…");
      try {
        result = onSubmit ? await onSubmit(form, formData(form)) : true;
        if (result === false) { result = null; busy(btn, false); return; }
        d.close();
      } catch (err) {
        busy(btn, false);
        reportError(form, err);
      }
    });
    d.showModal();
    form.querySelector("input:not([type=hidden]), textarea, select")?.focus();
  });
}
export const confirmDialog = (title, html, submit = "Confirm", tone = "primary") => dialog({ title, body: `<div>${html}</div>`, submit, tone, onSubmit: () => true });

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}

// ---------------------------------------------------------------- list pages
// A searchable, filterable, paginated table that keeps its state in the URL.
export async function listPage(el, { path, query, title, sub = "", actions = "", endpoint, filters = [], columns, rowHref, empty, extra }) {
  const filterHtml = filters.map((f) => {
    if (f.type === "search") return `<div class="field search"><label for="flt-search">${esc(f.label || "Search")}</label><input class="input" id="flt-search" name="search" type="search" value="${esc(query.search || "")}" placeholder="${esc(f.placeholder || "Search")}" autocomplete="off"></div>`;
    if (f.type === "date") return `<div class="field"><label for="flt-${f.name}">${esc(f.label)}</label><input class="input" id="flt-${f.name}" name="${f.name}" type="date" value="${esc(query[f.name] || "")}"></div>`;
    return `<div class="field"><label for="flt-${f.name}">${esc(f.label)}</label><select class="select" id="flt-${f.name}" name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${(query[f.name] || "") === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
  }).join("");
  el.innerHTML = `${head({ title, sub, actions })}${filters.length ? `<form class="filters" role="search">${filterHtml}</form>` : ""}<div data-extra></div><div data-list>${loading()}</div>`;
  const form = el.querySelector(".filters");
  const apply = () => {
    const q = { ...formData(form) };
    delete q.page;
    go(path, q, { replace: true });
  };
  let timer;
  form?.addEventListener("input", (e) => { if (e.target.name === "search") { clearTimeout(timer); timer = setTimeout(apply, 350); } });
  form?.addEventListener("change", (e) => { if (e.target.name !== "search") apply(); });
  form?.addEventListener("submit", (e) => { e.preventDefault(); apply(); });
  const box = el.querySelector("[data-list]");
  try {
    const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v));
    const data = await api(`${endpoint}${params.toString() ? `?${params}` : ""}`);
    extra?.(el.querySelector("[data-extra]"), data);
    if (!data.rows.length) {
      const filtered = Object.keys(query).some((k) => k !== "page" && query[k]);
      box.innerHTML = `<div class="empty"><span class="icon-tile">${icon(filtered ? "search" : empty.icon || "inbox")}</span><h3>${esc(filtered ? "Nothing matches" : empty.title)}</h3><p>${esc(filtered ? "Try a different search or clear the filters." : empty.text)}</p>${filtered ? `<a class="btn btn-ghost btn-sm" href="#${path}">Clear filters</a>` : ""}</div>`;
      return;
    }
    box.innerHTML = `<div class="a-table-wrap">${table(columns, data.rows, rowHref)}</div>${pager(path, query, data)}`;
    bindRows(box);
  } catch (err) { failed(box, err, () => listPage(el, arguments[1])); }
}

export function table(columns, rows, rowHref, { cards = true } = {}) {
  return `<div class="tbl"><table class="a-table${cards ? " cards" : ""}"><thead><tr>${columns.map((c) => `<th class="${c.cls || ""}" scope="col">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => {
    const href = rowHref?.(r);
    return `<tr${href ? ` data-href="${esc(href)}"` : ""}>${columns.map((c, i) => `<td class="${[c.cls, i === 0 ? "first" : ""].filter(Boolean).join(" ")}" data-label="${esc(c.label)}">${c.cell(r)}</td>`).join("")}</tr>`;
  }).join("")}</tbody></table></div>`;
}
export function bindRows(root) {
  root.querySelectorAll("tr[data-href]").forEach((tr) => tr.addEventListener("click", (e) => {
    if (e.target.closest("a, button, input, select, label")) return;
    location.hash = tr.dataset.href.replace(/^#/, "");
  }));
}
function pager(path, query, { page, pages, total }) {
  if (pages <= 1) return `<div class="pager"><span>${total} ${total === 1 ? "record" : "records"}</span></div>`;
  return `<div class="pager"><span>Page ${page} of ${pages} · ${total} records</span><div class="btn-row">
    ${page > 1 ? `<a class="btn btn-ghost btn-sm" href="${hrefWith(path, { ...query, page: page - 1 })}">${icon("back")}Previous</a>` : ""}
    ${page < pages ? `<a class="btn btn-ghost btn-sm" href="${hrefWith(path, { ...query, page: page + 1 })}">Next${icon("arrow")}</a>` : ""}</div></div>`;
}

// ---------------------------------------------------------------- record panels: activity, emails, notes, messaging
const KIND_LABEL = { created: "Created", payment: "Payment", message: "Message to customer", customer_update: "Customer sent an update", resubmitted: "Artist sent changes", quote: "Quote sent", note: "Note", refund: "Refund", download: "Download", system: "System" };
export function activityHtml(items) {
  if (!items?.length) return `<p class="muted">Nothing yet.</p>`;
  return `<ol class="timeline">${items.slice().reverse().map((a) => {
    const title = a.kind === "status" ? `${a.from_value ? `${statusText(a.from_value)} → ` : ""}${statusText(a.to_value)}` : KIND_LABEL[a.kind] || statusText(a.kind);
    const who = a.actor ? (a.actor.startsWith("admin:") ? a.actor.slice(6) : a.actor === "customer" ? "Customer" : a.actor === "system" ? "Automatic" : a.actor === "paystack" ? "Paystack" : a.actor) : "";
    const vis = a.public === false ? " · only you can see this" : a.public ? " · customer can see this" : "";
    return `<li class="${a.public === false ? "private" : ""}"><div class="t-title">${esc(title)}</div><div class="t-when">${fmtDateTime(a.created_at)}</div>${a.note ? `<div class="t-note">${lines(a.note)}</div>` : ""}<div class="t-who">${esc(who)}${esc(vis)}</div></li>`;
  }).join("")}</ol>`;
}
export function emailsHtml(emails) {
  if (!emails?.length) return `<p class="muted">No emails for this record yet.</p>`;
  return `<ul class="a-list">${emails.map((m) => `<li><div><div class="t">${esc(m.subject)}</div><div class="d">To ${esc(m.recipient)} · ${fmtDateTime(m.sent_at || m.created_at)}${m.last_error ? ` · ${esc(m.last_error)}` : ""}</div></div>${pill(EMAIL_STATUS[m.status] || m.status, EMAIL_TONE[m.status])}</li>`).join("")}</ul>`;
}

export function notesCard(entity, id, notes) {
  return `<div class="a-card" data-notes="${entity}:${id}"><h2>Private notes</h2><p class="small muted" style="margin-top:-8px">Only people with a dashboard login see these.</p>
    <div data-note-list>${notesList(notes)}</div>
    <form class="a-form" data-note-form novalidate style="gap:10px;margin-top:12px">${field({ name: "body", label: "Add a note", type: "textarea", cls: "short" })}<div><button class="btn btn-ghost btn-sm" type="submit">${icon("plus")}Save note</button></div></form></div>`;
}
const notesList = (notes) => (notes?.length ? notes.map((n) => `<div class="note-item" data-note="${n.id}"><div class="meta"><span>${esc(n.author_name || "Team")} · ${fmtDateTime(n.created_at)}</span><button class="btn-link danger" type="button" data-del-note="${n.id}">Delete</button></div><div class="pre">${esc(n.body)}</div></div>`).join("") : `<p class="muted small" data-none>No notes yet.</p>`);
export function bindNotes(root, reload) {
  const card = root.querySelector("[data-notes]");
  if (!card) return;
  const [entity, id] = card.dataset.notes.split(":");
  const form = card.querySelector("[data-note-form]");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button"); busy(btn, true, "Saving…");
    try { await post("/api/admin/notes", { entity, id: Number(id), body: form.body.value }); form.reset(); toast("Note saved.", "ok"); await reload(); }
    catch (err) { busy(btn, false); reportError(form, err); }
  });
  card.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-del-note]");
    if (!b) return;
    if (!(await confirmDialog("Delete this note?", "It will be removed for everyone.", "Delete note", "danger"))) return;
    try { await api(`/api/admin/notes/${b.dataset.delNote}`, { method: "DELETE" }); toast("Note deleted.", "ok"); await reload(); }
    catch (err) { toast(errMessage(err), "bad"); }
  });
}

// Email the customer from any record. The message also appears on their order/release/request page where there is one.
export function messageCard(entity, id, { to, shownOnPage = true, subject = "" } = {}) {
  return `<div class="a-card" data-message="${entity}:${id}"><h2>Email the customer</h2>
    <p class="small muted" style="margin-top:-8px">${to ? `Goes to ${esc(to)}.` : ""}${shownOnPage ? " It also appears on their status page." : ""}</p>
    <form class="a-form" novalidate style="gap:12px">${field({ name: "subject", label: "Subject", value: subject, opt: true })}${field({ name: "body", label: "Message", type: "textarea" })}<div><button class="btn btn-primary btn-sm" type="submit">${icon("mail")}Send email</button></div></form></div>`;
}
export function bindMessage(root, reload) {
  const card = root.querySelector("[data-message]");
  if (!card) return;
  const [entity, id] = card.dataset.message.split(":");
  const form = card.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    const btn = form.querySelector("button"); busy(btn, true, "Sending…");
    try {
      const out = await post("/api/admin/message", { entity, id: Number(id), subject: form.subject.value, body: form.body.value });
      form.reset();
      if (out.email_status === "sent") toast("Email sent.", "ok");
      else if (out.email_status === "failed" || out.email_status === "skipped") toast(`Saved, but the email didn't go out${out.email_error ? `: ${out.email_error}` : "."} See Settings → Emails.`, "bad");
      else toast("Email queued. It will go out shortly.", "ok");
      await reload();
    } catch (err) { busy(btn, false); reportError(form, err); }
  });
}

export async function resendLink(entity, id) {
  try { await post("/api/admin/resend-link", { entity, id }); toast("Link emailed to the customer.", "ok"); }
  catch (err) { toast(errMessage(err), "bad"); }
}

// Image files are sent as base64 to /api/admin/media (3 MB max; JPG, PNG or WebP).
export function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error("Use a JPG, PNG or WebP image."));
    if (file.size > 3 * 1024 * 1024) return reject(new Error("That image is larger than 3 MB. Export a smaller version and try again."));
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("That image couldn't be read."));
    r.readAsDataURL(file);
  });
}
export async function uploadImage(file) {
  const data = await readImage(file);
  return post("/api/admin/media", { data });
}
