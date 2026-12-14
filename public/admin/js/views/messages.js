// Messages from the contact form: read, reply by email, mark open/closed.
import {
  api, post, esc, icon, head, loading, failed, fmtDateTime, pill, listPage, kv, MSG_STATUS, MSG_TONE, activityHtml, emailsHtml,
  notesCard, bindNotes, messageCard, bindMessage, toast, errMessage, state, waLink, relTime,
} from "../core.js";

const ENTITY_PATH = { order: "orders", submission: "distribution", request: "requests" };

export function list(el, { query }) {
  return listPage(el, {
    path: "/messages", query, title: "Messages", endpoint: "/api/admin/messages",
    sub: "What people sent through the contact form.",
    filters: [{ type: "search", placeholder: "Name, email or words in the message" }, { name: "status", label: "Status", options: [["", "All"], ...Object.entries(MSG_STATUS)] }],
    empty: { icon: "inbox", title: "No messages yet", text: "Messages from the contact form land here, and you get an email for each one." },
    rowHref: (m) => `#/messages/${m.id}`,
    columns: [
      { label: "From", cell: (m) => `<div class="main"><a href="#/messages/${m.id}">${esc(m.name)}</a></div><div class="sub">${esc(m.email)}</div>` },
      { label: "Message", cell: (m) => `<div style="font-weight:${m.status === "new" ? 800 : 600}">${esc(m.subject || m.topic)}</div><div class="sub">${esc(m.preview)}${m.preview?.length >= 30 ? "…" : ""}</div>` },
      { label: "Reference", cell: (m) => (m.related_reference ? `<span class="mono">${esc(m.related_reference)}</span>` : "") },
      { label: "Status", cell: (m) => pill(MSG_STATUS[m.status] || m.status, MSG_TONE[m.status]) },
      { label: "Received", cell: (m) => `<span class="nowrap">${relTime(m.created_at)}</span>` },
    ],
  });
}

export async function detail(el, { params }) {
  const id = Number(params[0]);
  el.innerHTML = loading();
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/messages/${id}`); } catch (err) { return failed(el, err, load); }
    render(el, d, load);
  };
  await load();
}

function render(el, d, reload) {
  const m = d.message;
  const rel = d.related;
  const phoneDigits = String(m.phone || "").replace(/\D/g, "");
  el.innerHTML = `${head({
    title: m.subject || m.topic || "Message", back: { href: "#/messages", label: "Messages" },
    sub: `From ${esc(m.name)} · ${fmtDateTime(m.created_at)}`, pills: pill(m.status_label, MSG_TONE[m.status]),
    actions: m.status === "closed" ? `<button class="btn btn-ghost btn-sm" type="button" data-set="open">Reopen</button>` : `<button class="btn btn-ghost btn-sm" type="button" data-set="closed">${icon("check")}Mark as done</button>`,
  })}
  <div class="a-cols"><div>
    <div class="a-card"><h2>${esc(m.topic)}</h2><div class="pre" style="font-size:1.02rem">${esc(m.body)}</div></div>
    ${messageCard("message", m.id, { to: m.email, shownOnPage: false, subject: `Re: ${m.subject || m.topic}` })}
    <div class="a-card"><h2>History</h2>${activityHtml(d.activity)}</div>
  </div><div>
    <div class="a-card"><h2>Contact</h2>${kv([
      ["Name", m.customer_id ? `<a href="#/customers/${m.customer_id}">${esc(m.name)}</a>` : esc(m.name)],
      ["Email", `<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>`],
      ["Phone", m.phone ? `${esc(m.phone)}${phoneDigits.length >= 10 ? ` · <a href="${waLink(phoneDigits)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}` : ""],
      ["About", rel ? `<a href="#/${ENTITY_PATH[rel.entity]}/${rel.id}">${esc(rel.reference)}</a>` : esc(m.related_reference || "")],
    ])}${m.related_reference && !rel ? `<p class="small muted gap-top">No record matches ${esc(m.related_reference)}. It may be mistyped.</p>` : ""}</div>
    ${notesCard("message", m.id, d.notes)}
    <div class="a-card"><h2>Emails</h2>${emailsHtml(d.emails)}</div>
  </div></div>`;
  bindNotes(el, reload);
  bindMessage(el, reload);
  el.querySelector("[data-set]").addEventListener("click", async (e) => {
    try { await post(`/api/admin/messages/${m.id}/status`, { status: e.currentTarget.dataset.set }); toast(e.currentTarget.dataset.set === "closed" ? "Marked as done." : "Reopened.", "ok"); state.refreshBadges?.(); reload(); }
    catch (err) { toast(errMessage(err), "bad"); }
  });
}
