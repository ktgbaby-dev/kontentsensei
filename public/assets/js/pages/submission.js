import { api, boot, esc, icon, naira, notice, busy, showFieldError, clearErrors, fmtDay, fmtDateTime, fmtSize, lines, pill, timelineHtml, helpLine, SUB_TONE, toast } from "/assets/js/app.js";
import { uploadSession } from "/assets/js/uploader.js";
import { createReleaseForm, blankTrack, lagosToday, addDays, TYPES, LINKS } from "/assets/js/release-form.js";

await boot({ title: "Your release" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const ref = (params.get("ref") || "").toUpperCase();
const token = params.get("t") || "";
const box = $("sub");
const show = (html) => { $("loading")?.remove(); box.hidden = false; box.innerHTML = html; };

const ABOUT = {
  payment_pending: "Your release is saved. It goes to our team as soon as your payment is confirmed.",
  submitted: "Thank you! Your release is in our review queue.",
  under_review: "Our team is reviewing your release.",
  action_required: "We need a few changes before we can continue. See the details below.",
  approved: "Your release passed our review.",
  processing: "Your release is being processed.",
  completed: "The work on your release is complete.",
  rejected: "We couldn't accept this release.",
};

if (!ref || !token) {
  $("s-title").textContent = "Find your submission";
  show(`<div class="state-card"><span class="icon-tile">${icon("search")}</span><h2>Use the link in your email</h2><p class="lead">Your submission page opens from the secure link we emailed you. Lost it? We can send it again.</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a></div></div>`);
} else load();

async function load() {
  let s;
  try {
    s = await api(`/api/submissions/${encodeURIComponent(ref)}?t=${encodeURIComponent(token)}`);
  } catch (err) {
    $("s-title").textContent = err.status === 404 ? "Submission not found" : "Something went wrong";
    show(`<div class="state-card bad"><span class="icon-tile">${icon("x")}</span><h2>${esc(err.status === 404 ? "We couldn't find that submission" : "We couldn't load your submission")}</h2><p class="lead">${esc(err.status === 404 ? "Check the link in your email. If you've lost it, we can send it again." : err.message)}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/track">Email me my link</a></div></div>`);
    return;
  }
  render(s);
}

function tracker(s) {
  const order = ["submitted", "under_review", "approved", "completed"];
  const pos = { payment_pending: -1, submitted: 0, under_review: 1, action_required: 1, approved: 2, processing: 2, completed: 3, rejected: 1 }[s.status];
  return `<div class="tracker" aria-hidden="true">${order.map((_, i) => `<span class="${s.status === "rejected" && i === pos ? "bad" : i <= pos ? "on" : ""}"></span>`).join("")}</div>
    <div class="tracker-labels" aria-hidden="true"><span>Submitted</span><span>Review</span><span>Approved</span><span>Completed</span></div>`;
}

const kv = (rows) => `<dl class="kv">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;

function render(s) {
  $("s-title").innerHTML = esc(s.release.title);
  $("s-lead").textContent = ABOUT[s.status] || "";
  document.title = `${s.release.title} · ${s.reference}`;
  const a = s.artist, r = s.release;
  const statusBox = s.status === "action_required"
    ? `<div class="notice warn" style="margin-top:18px">${icon("alert")}<div><p><b>What needs to change</b></p><p class="msg">${lines(s.action_message || "Please check your release details.")}</p></div></div>
       <button class="btn btn-primary" id="edit" style="margin-top:16px">${icon("sliders")} Make the changes</button>`
    : s.status === "rejected" && s.rejection_reason ? `<div class="notice bad" style="margin-top:18px">${icon("x")}<div><p><b>Reason</b></p><p class="msg">${lines(s.rejection_reason)}</p></div></div>`
    : s.status === "completed" && s.completion_note ? `<div class="notice ok" style="margin-top:18px">${icon("check")}<div><p class="msg">${lines(s.completion_note)}</p></div></div>`
    : s.status === "payment_pending" && s.order?.can_pay ? `<a class="btn btn-primary" style="margin-top:16px" href="/order?ref=${encodeURIComponent(s.order.reference)}&t=${encodeURIComponent(s.order.token)}">${icon("card")} Complete payment (${naira(s.order.total_kobo)})</a>` : "";
  const links = LINKS.filter(([k]) => a.links?.[k]).map(([k, l]) => `<a href="${esc(a.links[k])}" target="_blank" rel="noopener nofollow">${esc(l)}</a>`).join("<br>");
  show(`
    <div class="layout-aside">
      <div>
        <div class="card" style="margin-bottom:24px">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px">${pill(s.status_label, SUB_TONE[s.status])}${s.revision > 1 ? `<span class="small muted">Revision ${s.revision}</span>` : ""}</div>
          ${s.status === "payment_pending" ? "" : tracker(s)}
          ${statusBox}
        </div>
        <div id="fix" hidden></div>
        <div id="details">
          <section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Release</h2>${kv([["Title", esc(r.title)], ["Type", esc(TYPES[r.type]?.[0])], ["Genre", esc([r.primary_genre, r.secondary_genre].filter(Boolean).join(" / "))], ["Release date", esc(fmtDay(r.release_date))], ["Language", esc(r.language)], ["Explicit", r.explicit ? "Yes" : "No"], ["℗ owner", esc(r.copyright_holder)]])}</section>
          <section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Tracks</h2><ol style="margin:0;padding-left:20px;display:grid;gap:12px">${s.tracks.map((t) => `<li><b>${esc(t.title)}</b>${t.version ? ` (${esc(t.version)})` : ""}<br><span class="small muted">${esc(t.primary_artist)}${t.featured_artists ? ` feat. ${esc(t.featured_artists)}` : ""} · Written by ${esc(t.songwriters)}${t.producers ? ` · Produced by ${esc(t.producers)}` : ""}${t.isrc ? ` · ISRC ${esc(t.isrc)}` : ""}${t.explicit ? " · Explicit" : ""}</span>${t.audio ? `<br><span class="small muted">${esc(t.audio.name)} · ${fmtSize(t.audio.size)}</span>` : ""}</li>`).join("")}</ol></section>
          <section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Artist</h2>${kv([["Artist name", esc(a.artist_name)], ["Legal name", esc(a.legal_name)], ["Email", esc(a.email)], ["Phone", esc(a.phone)], ["Country", esc(a.country)], ["Record label", esc(a.record_label)], ["Bio", a.bio ? lines(a.bio) : ""], ["Links", links]])}</section>
          <section class="card" style="margin-bottom:24px"><h2 style="font-size:1.3rem">Files</h2>${kv([["Cover artwork", s.artwork ? `${esc(s.artwork.name)}${s.artwork.width ? ` · ${s.artwork.width} × ${s.artwork.height} px` : ""}` : ""], ["Documents", s.documents.map((d) => esc(d.label || d.name)).join("<br>")]])}</section>
        </div>
        <section class="card"><h2 style="font-size:1.3rem">Updates</h2>${timelineHtml(s.timeline)}</section>
      </div>
      <aside class="sticky">
        <div class="card">
          <h3>Summary</h3>
          <dl class="kv" style="margin-top:14px">
            <dt>Reference</dt><dd>${esc(s.reference)}</dd>
            <dt>Package</dt><dd>${esc(s.service_name)}</dd>
            ${s.submitted_at ? `<dt>Submitted</dt><dd>${fmtDateTime(s.submitted_at)}</dd>` : ""}
            ${s.order ? `<dt>Order</dt><dd><a href="/order?ref=${encodeURIComponent(s.order.reference)}&t=${encodeURIComponent(s.order.token)}">${esc(s.order.reference)}</a></dd>` : ""}
          </dl>
        </div>
        <p class="small muted" style="margin-top:16px">${helpLine(s.help)} Quote your reference, ${esc(s.reference)}.</p>
        <p class="small muted">Keep this page's link private: anyone with it can see your release details.</p>
      </aside>
    </div>`);
  $("edit")?.addEventListener("click", () => openFix(s));
}

async function openFix(s) {
  const btn = $("edit");
  busy(btn, true, "Opening…");
  let meta;
  try { meta = await api("/api/distribution/meta"); } catch (err) { busy(btn, false); toast(err.message, "bad"); return; }
  btn.remove();
  const KEY = `ks-fix:${s.reference}:${s.revision}`;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch { /* ignore */ }
  const state = saved || {
    artist: { artist_name: s.artist.artist_name, legal_name: s.artist.legal_name || "", email: s.artist.email, phone: s.artist.phone || "", country: s.artist.country || "Nigeria", record_label: s.artist.record_label || "", bio: s.artist.bio || "", links: { ...(s.artist.links || {}) } },
    release: { title: s.release.title, type: s.release.type, primary_genre: s.release.primary_genre, secondary_genre: s.release.secondary_genre || "", release_date: s.release.release_date, language: s.release.language, explicit: !!s.release.explicit, copyright_holder: s.release.copyright_holder },
    tracks: s.tracks.map((t) => ({ ...blankTrack(), title: t.title, version: t.version || "", primary_artist: t.primary_artist, featured_artists: t.featured_artists || "", songwriters: t.songwriters, producers: t.producers || "", isrc: t.isrc || "", explicit: !!t.explicit, audio: t.audio })),
    artwork: s.artwork ? { id: s.artwork.id, name: s.artwork.name, size: s.artwork.size, width: s.artwork.width, height: s.artwork.height } : null,
    documents: s.documents.map((d) => ({ file: { id: d.id, name: d.name, size: d.size }, label: d.label || "" })),
    rights_confirmed: false, message: "",
  };
  state.artist.email = s.artist.email;
  const created = Date.parse(s.created_at) || Date.now();
  const earliest = addDays(lagosToday(Math.min(Date.now(), created)), s.min_lead_days);
  const fix = $("fix");
  fix.hidden = false;
  $("details").hidden = true;
  fix.innerHTML = `<form class="form" id="ff" novalidate>
    <section class="card" style="margin-bottom:24px"><h2 class="step-title">Release</h2><div data-section="release"></div></section>
    <section class="card" style="margin-bottom:24px"><h2 class="step-title">Tracks</h2><div data-section="tracks"></div></section>
    <section class="card" style="margin-bottom:24px"><h2 class="step-title">Artwork and documents</h2><div data-section="files"></div></section>
    <section class="card" style="margin-bottom:24px"><h2 class="step-title">Artist</h2><div data-section="artist"></div></section>
    <section class="card" style="margin-bottom:24px">
      <div class="field"><label for="fix-msg">Message to our team <span class="opt">(optional)</span></label><textarea class="textarea" id="fix-msg" data-bind="message" maxlength="2000" rows="3" placeholder="Tell us what you changed.">${esc(state.message || "")}</textarea></div>
      <div class="field" data-field="rights_confirmed" style="margin-top:14px"><label class="check"><input type="checkbox" data-bind="rights_confirmed"> <span>I own or control the rights to this music and artwork, and the updated details are correct.</span></label></div>
      <div id="fix-out"></div>
      <div class="btn-row" style="margin-top:18px"><button class="btn btn-primary" type="submit" id="send">Send for review</button><button class="btn btn-ghost" type="button" id="cancel">Cancel</button></div>
    </section></form>`;
  const form = $("ff");
  const rf = createReleaseForm(form, { state, meta, sessionKey: uploadSession(), earliest, maxTracks: () => s.max_tracks, lockEmail: true, persist: () => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...state, rights_confirmed: false })); } catch { /* ignore */ } } });
  rf.drawAll();
  fix.scrollIntoView({ behavior: "smooth", block: "start" });
  $("cancel").addEventListener("click", () => { sessionStorage.removeItem(KEY); render(s); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    $("fix-out").innerHTML = "";
    for (const sec of ["release", "tracks", "files", "artist"]) { const er = rf.check(sec); if (er) return showFieldError(form, er) || ($("fix-out").innerHTML = notice("bad", esc(er.message))); }
    if (!state.rights_confirmed) return showFieldError(form, { field: "rights_confirmed", message: "Please confirm the rights and details." });
    const send = $("send");
    busy(send, true, "Sending…");
    try {
      await api(`/api/submissions/${encodeURIComponent(ref)}/resubmit`, { method: "POST", body: { t: token, ...rf.collect(), message: state.message || "", session_key: uploadSession() } });
      sessionStorage.removeItem(KEY);
      toast("Thanks! Your updated release is back with our team.", "ok");
      $("fix").hidden = true;
      $("loading")?.remove();
      await load();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      busy(send, false);
      if (err.code === "not_editable") { toast(err.message, "bad"); return load(); }
      if (!showFieldError(form, err)) $("fix-out").innerHTML = notice("bad", esc(err.message));
    }
  });
}

