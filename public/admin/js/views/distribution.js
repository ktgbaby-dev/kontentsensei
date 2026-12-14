// Distribution: review queue and the release review page (listen, check artwork, approve, ask for changes or reject).
import {
  api, post, esc, naira, icon, head, loading, failed, fmtDateTime, fmtDay, fmtSize, pill, listPage, kv, dialog, field, safeUrl,
  SUB_LABEL, SUB_TONE, ORDER_TONE, PAY_TONE, PAYMENT_STATUS, RELEASE_TYPE, activityHtml, emailsHtml, notesCard, bindNotes, messageCard, bindMessage,
  resendLink, copyText, fullLink, toast, errMessage, state,
} from "../core.js";

export function list(el, { query }) {
  return listPage(el, {
    path: "/distribution", query, title: "Distribution", endpoint: "/api/admin/distribution",
    sub: "Release submissions. Newest first; ones waiting on you are marked Submitted.",
    filters: [{ type: "search", placeholder: "Reference, title, artist or email" }, { name: "status", label: "Status", options: [["", "All statuses"], ...Object.entries(SUB_LABEL)] }],
    empty: { icon: "disc", title: "No releases yet", text: "Releases appear here when an artist starts the submission form." },
    rowHref: (s) => `#/distribution/${s.id}`,
    columns: [
      { label: "Release", cell: (s) => `<div class="main"><a href="#/distribution/${s.id}">${esc(s.release_title || "Untitled")}</a></div><div class="sub">${esc(RELEASE_TYPE[s.release_type] || s.release_type || "")} · ${s.track_count} track${s.track_count === 1 ? "" : "s"} · ${esc(s.reference)}${s.revision > 1 ? ` · revision ${s.revision}` : ""}</div>` },
      { label: "Artist", cell: (s) => esc(s.artist_name) },
      { label: "Release date", cell: (s) => `<span class="nowrap">${fmtDay(s.release_date)}</span>` },
      { label: "Status", cell: (s) => pill(SUB_LABEL[s.status] || s.status, SUB_TONE[s.status]) },
      { label: "Payment", cell: (s) => pill(PAYMENT_STATUS[s.payment_status] || "Unpaid", PAY_TONE[s.payment_status] || "warn") },
      { label: "Received", cell: (s) => `<span class="nowrap">${fmtDateTime(s.submitted_at || s.created_at)}</span>` },
    ],
  });
}

// What each move means, and whether the artist must be told why.
const ACTIONS = {
  under_review: { label: "Start review", tone: "primary", text: "Tell the artist you're reviewing their release.", msg: "optional" },
  action_required: { label: "Ask for changes", tone: "primary", text: "The artist can edit the release and send it back. Say exactly what needs to change.", msg: "required", msgLabel: "What needs to change" },
  approved: { label: "Approve", tone: "primary", text: "The release passed review and is ready for delivery.", msg: "optional" },
  processing: { label: "Mark as processing", tone: "primary", text: "You've started delivering the release to stores.", msg: "optional" },
  completed: { label: "Mark as completed", tone: "primary", text: "The release is delivered. Add store links or notes for the artist if you have them.", msg: "optional", msgLabel: "Completion note" },
  rejected: { label: "Reject", tone: "danger", text: "The release can't be distributed. The artist sees your reason. The linked order is flagged so you can decide on a refund.", msg: "required", msgLabel: "Reason" },
};

export async function detail(el, { params }) {
  const id = Number(params[0]);
  el.innerHTML = loading();
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/distribution/${id}`); } catch (err) { return failed(el, err, load); }
    render(el, d, load);
  };
  await load();
}

async function fileUrl(subId, fileId, inline) {
  const { url } = await api(`/api/admin/distribution/${subId}/files/${encodeURIComponent(fileId)}${inline ? "?inline=1" : ""}`);
  return url;
}

function render(el, d, reload) {
  const s = d.submission;
  const next = s.next || [];
  const links = Object.entries(s.artist_links || {}).map(([k, v]) => [k, safeUrl(v)]).filter(([, v]) => v);
  const link = fullLink(d.customer_link);

  el.innerHTML = `${head({
    title: s.release_title || "Untitled release", back: { href: "#/distribution", label: "Distribution" },
    sub: `${esc(s.artist_name)} · ${esc(RELEASE_TYPE[s.release_type] || s.release_type)} · ${esc(s.reference)}${s.revision > 1 ? ` · revision ${s.revision}` : ""}`,
    pills: `${pill(s.status_label, SUB_TONE[s.status])}${d.order ? pill(PAYMENT_STATUS[d.order.payment_status] || d.order.payment_status, PAY_TONE[d.order.payment_status]) : ""}`,
    actions: `<button class="btn btn-ghost btn-sm" type="button" data-copy>${icon("copy")}Copy artist link</button><a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener">${icon("ext")}Artist view</a>`,
  })}
  ${s.status === "payment_pending" ? `<div class="notice warn" style="margin-bottom:18px">${icon("alert")}<div>This release hasn't been paid for yet. It joins the review queue automatically once Paystack confirms the payment.</div></div>` : ""}
  ${s.artist_message && s.revision > 1 ? `<div class="notice" style="margin-bottom:18px">${icon("info")}<div><strong>The artist's note with their changes</strong><p class="msg">${esc(s.artist_message)}</p></div></div>` : ""}
  <div class="a-cols"><div>
    <div class="a-card"><h2>Review decision</h2>
      ${next.length ? `<p class="muted small" style="margin-top:-6px">The artist is emailed and sees the update on their release page.</p><div class="btn-row">${next.map((t) => `<button class="btn ${ACTIONS[t]?.tone === "danger" ? "btn-ghost" : t === next[0] ? "btn-primary" : "btn-ghost"} btn-sm" type="button" data-to="${t}"${ACTIONS[t]?.tone === "danger" ? ' style="color:var(--bad)"' : ""}>${esc(ACTIONS[t]?.label || SUB_LABEL[t])}</button>`).join("")}</div>` : `<p class="muted">${s.status === "payment_pending" ? "Nothing to review until it's paid." : "No further steps."}</p>`}
      ${s.action_message && s.status === "action_required" ? `<div class="notice warn gap-top">${icon("alert")}<div><strong>Waiting on the artist</strong><p class="msg">${esc(s.action_message)}</p></div></div>` : ""}
      ${s.rejection_reason && s.status === "rejected" ? `<div class="notice bad gap-top">${icon("x")}<div><strong>Rejected</strong><p class="msg">${esc(s.rejection_reason)}</p></div></div>` : ""}
      ${s.completion_note && s.status === "completed" ? `<div class="notice ok gap-top">${icon("check")}<div><strong>Completion note</strong><p class="msg">${esc(s.completion_note)}</p></div></div>` : ""}
    </div>

    <div class="a-card"><div class="card-head"><h2>Tracks</h2><span class="small muted">${d.tracks.length} of ${s.max_tracks || "∞"} allowed</span></div>
      ${d.tracks.map((t) => `<div class="track-row"><span class="n">${t.track_number}</span><div style="min-width:0">
        <div class="main" style="font-weight:800;color:var(--navy)">${esc(t.title)}${t.version ? ` <span class="muted">(${esc(t.version)})</span>` : ""}${t.explicit ? ` <span class="badge-soft">Explicit</span>` : ""}</div>
        <div class="small muted">${esc(t.primary_artist)}${t.featured_artists ? ` feat. ${esc(t.featured_artists)}` : ""}</div>
        <div class="small">Written by ${esc(t.songwriters || "not given")}${t.producers ? ` · Produced by ${esc(t.producers)}` : ""}${t.isrc ? ` · ISRC <span class="mono">${esc(t.isrc)}</span>` : ""}</div>
        ${t.audio ? `<div class="small muted">${icon("music", "inline")} ${esc(t.audio.name)} · ${fmtSize(t.audio.size)}</div><div data-player="${esc(t.audio.id)}"></div>` : `<div class="small" style="color:var(--bad)">No audio file</div>`}
      </div><div class="btn-row" style="gap:6px">${t.audio ? `<button class="icon-btn-sm" type="button" data-play="${esc(t.audio.id)}" aria-label="Play ${esc(t.title)}">${icon("play")}</button><button class="icon-btn-sm" type="button" data-dl="${esc(t.audio.id)}" aria-label="Download ${esc(t.title)}">${icon("download")}</button>` : ""}</div></div>`).join("")}
    </div>

    <div class="a-card"><h2>Release details</h2>${kv([
      ["Title", esc(s.release_title)], ["Type", esc(RELEASE_TYPE[s.release_type] || s.release_type)], ["Release date", fmtDay(s.release_date)],
      ["Primary genre", esc(s.primary_genre)], ["Secondary genre", esc(s.secondary_genre || "")], ["Language", esc(s.language || "")],
      ["Explicit", s.explicit ? "Yes" : "No"], ["Record label", esc(s.record_label || "")], ["© / ℗ owner", esc(s.copyright_holder || "")],
      ["Rights confirmed", fmtDateTime(s.rights_confirmed_at)], ["Package", esc(s.service_name || "")],
    ])}</div>

    <div class="a-card"><h2>Artist</h2>${kv([
      ["Artist name", esc(s.artist_name)], ["Legal name", esc(s.legal_name || "")], ["Email", `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`],
      ["Phone", esc(s.phone || "")], ["Country", esc(s.country || "")],
      ["Links", links.map(([k, v]) => `<a href="${esc(v)}" target="_blank" rel="noopener nofollow">${esc(k.replace(/_/g, " "))}</a>`).join(" · ")],
      ["Bio", esc(s.artist_bio || "")],
    ])}</div>

    <div class="a-card"><h2>History</h2>${activityHtml(d.activity)}</div>
  </div><div>
    <div class="a-card"><h2>Artwork</h2>${d.artwork ? `<div class="artwork" data-artwork><span class="spinner" aria-hidden="true"></span></div><p class="small muted" style="margin:10px 0 0">${esc(d.artwork.name)} · ${d.artwork.width} × ${d.artwork.height} px · ${fmtSize(d.artwork.size)}</p><button class="btn btn-ghost btn-sm gap-top" type="button" data-dl="${esc(d.artwork.id)}">${icon("download")}Download full size</button>` : `<p class="muted">No artwork uploaded.</p>`}</div>
    <div class="a-card"><h2>Documents</h2>${d.documents.length ? `<ul class="a-list">${d.documents.map((f) => `<li><div><div class="t">${esc(f.label || f.name)}</div><div class="d">${esc(f.name)} · ${fmtSize(f.size)}</div></div><button class="icon-btn-sm" type="button" data-dl="${esc(f.id)}" aria-label="Download ${esc(f.name)}">${icon("download")}</button></li>`).join("")}</ul>` : `<p class="muted">None.</p>`}</div>
    ${d.order ? `<div class="a-card"><h2>Order</h2>${kv([["Order", `<a href="#/orders/${d.order.id}">${esc(d.order.reference)}</a>`], ["Status", pill(d.order.status_label, ORDER_TONE[d.order.status])], ["Total", naira(d.order.total_kobo)], ["Paid", fmtDateTime(d.order.paid_at)]])}</div>` : ""}
    ${messageCard("submission", s.id, { to: s.email, subject: `About your release ${s.release_title}` })}
    ${notesCard("submission", s.id, d.notes)}
    <div class="a-card"><h2>Emails</h2>${emailsHtml(d.emails)}<button class="btn-link" type="button" data-resend style="margin-top:10px">Email the artist their link again</button></div>
  </div></div>`;

  bindNotes(el, reload);
  bindMessage(el, reload);
  el.querySelector("[data-copy]").addEventListener("click", () => copyText(link));
  el.querySelector("[data-resend]").addEventListener("click", () => resendLink("submission", s.id));

  // Artwork preview via a short-lived private link.
  const art = el.querySelector("[data-artwork]");
  if (art) fileUrl(s.id, d.artwork.id, true).then((u) => { art.innerHTML = `<img src="${esc(u)}" alt="Cover artwork for ${esc(s.release_title)}">`; }).catch(() => { art.innerHTML = icon("image"); });

  el.onclick = async (e) => {
    const play = e.target.closest("[data-play]"), dl = e.target.closest("[data-dl]"), to = e.target.closest("[data-to]");
    try {
      if (play) {
        const box = el.querySelector(`[data-player="${CSS.escape(play.dataset.play)}"]`);
        if (box.querySelector("audio")) { box.querySelector("audio").play(); return; }
        play.disabled = true;
        const u = await fileUrl(s.id, play.dataset.play, true);
        box.innerHTML = `<audio controls preload="metadata" src="${esc(u)}"></audio>`;
        el.querySelectorAll("audio").forEach((a) => a.addEventListener("play", () => el.querySelectorAll("audio").forEach((o) => { if (o !== a) o.pause(); })));
        box.querySelector("audio").play().catch(() => {});
        play.disabled = false;
      } else if (dl) {
        const u = await fileUrl(s.id, dl.dataset.dl, false);
        const a = document.createElement("a"); a.href = u; a.rel = "noopener"; a.download = ""; document.body.append(a); a.click(); a.remove();
      } else if (to) {
        const t = to.dataset.to, a = ACTIONS[t] || { label: SUB_LABEL[t], text: "", msg: "optional" };
        const done = await dialog({
          title: `${a.label}?`, submit: a.label, tone: a.tone,
          body: `<p class="muted" style="margin:0">${esc(a.text)}</p>${field({ name: "message", label: a.msgLabel || "Message for the artist", type: "textarea", opt: a.msg !== "required", hint: "The artist sees this on their release page and in the email." })}`,
          onSubmit: (f) => post(`/api/admin/distribution/${s.id}/status`, { status: t, message: f.message.value }),
        });
        if (done) { toast(`Release moved to ${SUB_LABEL[t]}.`, "ok"); state.refreshBadges?.(); reload(); }
      }
    } catch (err) { if (play) play.disabled = false; toast(errMessage(err), "bad"); }
  };
}

