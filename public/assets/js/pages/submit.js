import { api, boot, esc, icon, naira, notice, busy, showFieldError, clearErrors, fmtDay, fmtSize, randomKey, helpLine } from "/assets/js/app.js";
import { uploadSession } from "/assets/js/uploader.js";
import { createReleaseForm, blankState, blankTrack, sectionOf, lagosToday, addDays, TYPES, LINKS } from "/assets/js/release-form.js";

const site = await boot({ title: "Submit a release" });
const $ = (id) => document.getElementById(id);
const app = $("app");
const DRAFT = "ks-release-draft", CK = "ks-release-ck";

function stateCard(title, html, ic = "info") {
  $("loading")?.remove();
  app.hidden = false;
  app.innerHTML = `<div class="state-card"><span class="icon-tile">${icon(ic)}</span><h2>${esc(title)}</h2><p class="lead">${html}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/contact?topic=distribution">Contact us</a><a class="btn btn-ghost" href="/distribution">Back to distribution</a></div></div>`;
}

let meta, catalog;
try {
  [meta, catalog] = await Promise.all([api("/api/distribution/meta"), api("/api/catalog")]);
} catch (err) {
  stateCard("We couldn't load the form", esc(err.message), "alert");
}

const products = catalog ? catalog.products.filter((p) => p.type === "distribution" && p.available) : [];
if (catalog && !products.length) stateCard("Distribution packages are on the way", "Online submissions open as soon as our distribution packages are published. Get in touch and we'll help you in the meantime.", "disc");
else if (meta && (!meta.uploads_available || !meta.payments_available)) stateCard("Online submissions aren't open yet", "We're finishing the setup for secure uploads and payments. Get in touch and we'll help you send your release.", "clock");
else if (meta) start();

function loadDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) || "null");
    if (d && typeof d === "object") {
      const b = blankState();
      return { ...b, ...d, artist: { ...b.artist, ...d.artist, links: { ...(d.artist?.links || {}) } }, release: { ...b.release, ...d.release }, tracks: Array.isArray(d.tracks) && d.tracks.length ? d.tracks.map((t) => ({ ...blankTrack(), ...t })) : b.tracks, documents: Array.isArray(d.documents) ? d.documents : [] };
    }
  } catch { /* ignore a broken draft */ }
  return blankState();
}

function start() {
  const state = loadDraft();
  const params = new URLSearchParams(location.search);
  if (params.get("product")) { state.product = params.get("product"); state.package_id = Number(params.get("package")) || null; }
  const choices = products.flatMap((p) => (p.packages.length ? p.packages.map((k) => ({ p, k })) : [{ p, k: null }]));
  const valid = (c) => c.p.slug === state.product && (c.k ? c.k.id === state.package_id : !state.package_id);
  if (!choices.some(valid)) { state.product = choices[0].p.slug; state.package_id = choices[0].k?.id ?? null; }
  const chosen = () => choices.find(valid) || choices[0];
  const unit = (x) => (x.sale_price_kobo !== null && x.sale_price_kobo !== undefined && x.sale_price_kobo < x.price_kobo ? x.sale_price_kobo : x.price_kobo);
  const priceOf = (c) => unit(c.k || c.p);
  const maxOf = (c) => c.k?.max_tracks ?? c.p.max_tracks ?? null;
  const earliest = addDays(lagosToday(), meta.min_lead_days);
  const sessionKey = uploadSession();
  const persist = () => { try { sessionStorage.setItem(DRAFT, JSON.stringify(state)); } catch { /* storage full: the form still works */ } side(); };

  const STEPS = [["package", "Package", "Choose your package", "Pick the distribution package for this release."],
    ["artist", "Artist", "About the artist", "Who the release is by, and how we can reach you."],
    ["release", "Release", "About the release", "The details that will appear with your music."],
    ["tracks", "Tracks", "Tracks and credits", "Add every track in the order it should appear, with its audio file."],
    ["files", "Artwork", "Artwork and documents", "Your cover, plus any documents that support your rights to the music."],
    ["review", "Review", "Check and send", "Make sure everything is right. You'll pay securely with Paystack next."]];
  let step = 0, furthest = 0;

  $("loading").remove();
  app.hidden = false;
  app.innerHTML = `<form class="form" id="rf" novalidate>
    <ol class="stepper" id="stepper"></ol>
    <div class="layout-aside">
      <div class="card">
        ${STEPS.map(([k, , title, intro]) => `<section class="form-step" data-step="${k}"><h2 class="step-title">${esc(title)}</h2><p class="step-intro">${esc(intro)}</p>${k === "package" ? '<div id="pk"></div>' : k === "review" ? '<div id="review"></div>' : `<div data-section="${k}"></div>`}</section>`).join("")}
        <div id="msg"></div>
        <div class="step-nav"><button type="button" class="btn btn-ghost" id="back">${icon("back", "arrow")} Back</button><button type="button" class="btn btn-primary" id="next">Continue ${icon("arrow", "arrow")}</button></div>
      </div>
      <aside class="sticky"><div class="card" id="side"></div>
        <div class="notice" style="margin-top:18px">${icon("info")}<div><p><b>File guidelines</b></p><p class="msg">${esc(meta.guidelines)}</p></div></div></aside>
    </div></form>`;
  const form = $("rf");
  const rf = createReleaseForm(form, { state, meta, sessionKey, earliest, maxTracks: () => maxOf(chosen()), persist });
  rf.drawAll();

  function drawPackages() {
    $("pk").innerHTML = `<div class="choice-grid" style="grid-template-columns:1fr" data-field="package_id">${choices.map((c) => {
      const val = `${c.p.slug}|${c.k?.id ?? ""}`;
      const max = maxOf(c);
      const desc = c.k?.description || (c.k ? "" : c.p.summary);
      const was = unit(c.k || c.p) < (c.k || c.p).price_kobo ? `<s>${naira((c.k || c.p).price_kobo)}</s>` : "";
      return `<label class="choice"><input type="radio" name="pkg" value="${esc(val)}"${valid(c) ? " checked" : ""}>
        <span class="choice-title">${esc(c.k ? `${c.p.name}: ${c.k.name}` : c.p.name)}</span>
        <span class="price">${naira(priceOf(c))}${was}</span>
        ${desc ? `<span class="choice-meta">${esc(desc)}</span>` : ""}
        <span class="choice-meta">${[max ? `Up to ${max} track${max === 1 ? "" : "s"}` : "", c.k?.delivery_period || c.p.delivery_period].filter(Boolean).map(esc).join(" · ")}</span></label>`;
    }).join("")}</div>
    <p class="small muted" style="margin-top:14px">Paying for a package doesn't approve a release by itself: our team reviews every submission.</p>`;
  }
  drawPackages();
  $("pk").addEventListener("change", (e) => {
    if (e.target.name !== "pkg") return;
    const [slug, id] = e.target.value.split("|");
    state.product = slug; state.package_id = Number(id) || null;
    rf.draw("tracks");
    persist();
  });

  function side() {
    const c = chosen();
    const n = state.tracks.length;
    $("side").innerHTML = `<h3>Your release</h3><ul class="summary-list" style="margin-top:14px">
      <li><span>Package</span><strong>${esc(c.k ? c.k.name : c.p.name)}</strong></li>
      ${state.release.title ? `<li><span>Title</span><strong>${esc(state.release.title)}</strong></li>` : ""}
      <li><span>Type</span><strong>${esc(TYPES[state.release.type]?.[0] || "")}</strong></li>
      <li><span>Tracks</span><strong>${n}${maxOf(c) ? ` of ${maxOf(c)}` : ""}</strong></li>
      ${state.release.release_date ? `<li><span>Release date</span><strong>${esc(fmtDay(state.release.release_date))}</strong></li>` : ""}
    </ul><div class="summary-total"><span>Total</span><span class="price">${naira(priceOf(c))}</span></div>`;
  }

  const kv = (rows) => `<dl class="kv">${rows.filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
  function review() {
    const a = state.artist, r = state.release, c = chosen();
    const links = LINKS.filter(([k]) => a.links?.[k]).map(([k, l]) => `${esc(l)}: ${esc(a.links[k])}`).join("\n");
    const edit = (k) => `<button type="button" class="link-btn" data-goto="${k}">Edit</button>`;
    $("review").innerHTML = `
      <div class="review-block"><h3>Package ${edit("package")}</h3>${kv([["Package", esc(c.k ? `${c.p.name}: ${c.k.name}` : c.p.name)], ["Price", naira(priceOf(c))]])}</div>
      <div class="review-block"><h3>Artist ${edit("artist")}</h3>${kv([["Artist name", esc(a.artist_name)], ["Legal name", esc(a.legal_name)], ["Email", esc(a.email)], ["Phone", esc(a.phone)], ["Country", esc(a.country)], ["Record label", esc(a.record_label)], ["Links", links]])}</div>
      <div class="review-block"><h3>Release ${edit("release")}</h3>${kv([["Title", esc(r.title)], ["Type", esc(TYPES[r.type]?.[0])], ["Genre", esc([r.primary_genre, r.secondary_genre].filter(Boolean).join(" / "))], ["Release date", esc(fmtDay(r.release_date))], ["Language", esc(r.language)], ["Explicit", r.explicit || state.tracks.some((t) => t.explicit) ? "Yes" : "No"], ["℗ owner", esc(r.copyright_holder)]])}</div>
      <div class="review-block"><h3>Tracks ${edit("tracks")}</h3><ol style="margin:0;padding-left:20px;display:grid;gap:10px">${state.tracks.map((t) => `<li><b>${esc(t.title)}</b>${t.version ? ` (${esc(t.version)})` : ""}<br><span class="small muted">${esc(t.primary_artist)}${t.featured_artists ? ` feat. ${esc(t.featured_artists)}` : ""} · Written by ${esc(t.songwriters)}${t.producers ? ` · Produced by ${esc(t.producers)}` : ""}${t.isrc ? ` · ISRC ${esc(t.isrc.toUpperCase())}` : ""}${t.explicit ? " · Explicit" : ""}</span><br><span class="small muted">${icon("music", "arrow")} ${esc(t.audio?.name || "No audio")}${t.audio ? ` · ${fmtSize(t.audio.size)}` : ""}</span></li>`).join("")}</ol></div>
      <div class="review-block"><h3>Artwork and documents ${edit("files")}</h3>${kv([["Cover artwork", state.artwork ? `${esc(state.artwork.name)}${state.artwork.width ? ` · ${state.artwork.width} × ${state.artwork.height} px` : ""}` : ""], ["Documents", state.documents.map((d) => esc(d.label || d.file.name)).join("<br>")]])}</div>
      <div class="review-block">
        <div class="field" data-field="rights_confirmed"><label class="check"><input type="checkbox" id="rights"${state.rights_confirmed ? " checked" : ""}> <span>I own or control the rights to this music and artwork, and I'm allowed to distribute it. The details above are correct.</span></label></div>
        <div class="field" data-field="confirmed" style="margin-top:12px"><label class="check"><input type="checkbox" id="terms"> <span>I agree to the ${site?.policies?.has_terms ? '<a href="/terms" target="_blank">terms</a> and the ' : ""}<a href="/privacy" target="_blank">privacy policy</a>.</span></label></div>
      </div>`;
    $("rights").addEventListener("change", (e) => { state.rights_confirmed = e.target.checked; persist(); });
  }

  function go(i, { focus = true } = {}) {
    step = Math.max(0, Math.min(STEPS.length - 1, i));
    furthest = Math.max(furthest, step);
    form.querySelectorAll(".form-step").forEach((el, j) => el.classList.toggle("active", j === step));
    $("stepper").innerHTML = STEPS.map(([, label], j) => `<li class="${j === step ? "current" : j < furthest || j < step ? "done" : ""}">${j <= furthest && j !== step ? `<button type="button" data-step-to="${j}"><b>${j < step || j < furthest ? "✓" : j + 1}</b>${esc(label)}</button>` : `<b>${j + 1}</b>${esc(label)}`}</li>`).join("");
    $("back").style.visibility = step === 0 ? "hidden" : "visible";
    const last = step === STEPS.length - 1;
    $("next").innerHTML = last ? `${icon("card")} Pay ${naira(priceOf(chosen()))} and send` : `Continue ${icon("arrow", "arrow")}`;
    if (STEPS[step][0] === "tracks") {
      let changed = false;
      for (const t of state.tracks) if (!t.primary_artist && state.artist.artist_name) { t.primary_artist = state.artist.artist_name; changed = true; }
      if (changed) { rf.draw("tracks"); persist(); }
    }
    if (last) review();
    $("msg").innerHTML = "";
    if (focus) form.querySelector(".form-step.active .step-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
    side();
  }

  function checkStep(k) {
    const e = k === "package" ? (chosen() ? null : { field: "package_id", message: "Choose a package." }) : k === "review" ? null : rf.check(k);
    if (e) { showFieldError(form, e) || ($("msg").innerHTML = notice("bad", esc(e.message))); return false; }
    return true;
  }

  $("back").addEventListener("click", () => { clearErrors(form); go(step - 1); });
  $("next").addEventListener("click", () => {
    clearErrors(form);
    const k = STEPS[step][0];
    if (k !== "review") { if (checkStep(k)) go(step + 1); return; }
    submit();
  });
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-step-to],[data-goto]");
    if (!b) return;
    const to = b.dataset.stepTo !== undefined ? Number(b.dataset.stepTo) : STEPS.findIndex(([k]) => k === b.dataset.goto);
    // Moving forward still checks the steps in between.
    for (let j = step; j < to; j++) if (!checkStep(STEPS[j][0])) { go(j, { focus: false }); checkStep(STEPS[j][0]); return; }
    clearErrors(form);
    go(to);
  });
  form.addEventListener("submit", (e) => e.preventDefault());

  async function submit(retried = false) {
    for (let j = 0; j < STEPS.length - 1; j++) if (!checkStep(STEPS[j][0])) { go(j, { focus: false }); checkStep(STEPS[j][0]); return; }
    if (!$("rights").checked) return showFieldError(form, { field: "rights_confirmed", message: "Please confirm you own or control the rights to this release." });
    if (!$("terms").checked) return showFieldError(form, { field: "confirmed", message: "Please agree to continue." });
    let ck = sessionStorage.getItem(CK);
    if (!ck || retried) { ck = randomKey(32); sessionStorage.setItem(CK, ck); }
    const c = chosen();
    const btn = $("next");
    busy(btn, true, "Sending your release…");
    try {
      const out = await api("/api/distribution", { method: "POST", body: { ...rf.collect(), product: c.p.slug, package_id: c.k?.id ?? null, session_key: sessionKey, client_key: ck, confirmed: true } });
      if (out.authorization_url) { busy(btn, true, "Opening secure payment…"); location.href = out.authorization_url; return; }
      location.href = `/order?ref=${encodeURIComponent(out.order_reference)}&t=${encodeURIComponent(out.access_token)}`;
    } catch (err) {
      busy(btn, false);
      if (err.code === "duplicate_request" && !retried) return submit(true);
      if (err.data?.order_reference && err.data?.access_token) {
        location.href = `/order?ref=${encodeURIComponent(err.data.order_reference)}&t=${encodeURIComponent(err.data.access_token)}&payfail=1`;
        return;
      }
      const sec = err.field ? sectionOf(err.field) : "review";
      const idx = STEPS.findIndex(([k]) => k === sec);
      if (idx >= 0 && idx !== step) go(idx, { focus: false });
      if (!showFieldError(form, err)) $("msg").innerHTML = notice("bad", `${esc(err.message)}${err.status >= 500 ? `<br>${helpLine(site?.business)}` : ""}`);
    }
  }

  go(0, { focus: false });
}
