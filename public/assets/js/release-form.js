// The release form (artist, release, tracks, artwork and documents), shared by the submission form and the
// "make corrections" form on the submission page. It renders sections into [data-section] containers, keeps
// the values in a plain state object and uploads files as soon as they're chosen.
import { esc, icon, fmtSize, fmtDay, countryOptions, randomKey } from "/assets/js/app.js";
import { uploadFile, checkLocal, imageCheck } from "/assets/js/uploader.js";

export const LINKS = [["spotify", "Spotify artist profile"], ["apple_music", "Apple Music artist page"], ["audiomack", "Audiomack profile"], ["youtube", "YouTube channel"], ["instagram", "Instagram"], ["tiktok", "TikTok"], ["website", "Website"]];
export const TYPES = { single: ["Single", "1 to 3 tracks"], ep: ["EP", "2 or more tracks"], album: ["Album", "2 or more tracks"] };
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{2}\d{5}$/;
const LANGUAGES = ["English", "Yoruba", "Igbo", "Hausa", "Nigerian Pidgin", "French", "Swahili", "Twi", "Zulu", "Spanish", "Portuguese", "Instrumental"];

export const lagosToday = (ms = Date.now()) => new Date(ms + 3_600_000).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const blankTrack = (artist = "") => ({ uid: randomKey(8), title: "", version: "", primary_artist: artist, featured_artists: "", songwriters: "", producers: "", isrc: "", explicit: false, audio: null });
export const blankState = () => ({
  product: "", package_id: null,
  artist: { artist_name: "", legal_name: "", email: "", phone: "", country: "Nigeria", record_label: "", bio: "", links: {} },
  release: { title: "", type: "single", primary_genre: "", secondary_genre: "", release_date: "", language: "", explicit: false, copyright_holder: "" },
  tracks: [blankTrack()], artwork: null, documents: [], rights_confirmed: false, message: "",
});

export const getPath = (o, path) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
export function setPath(o, path, v) {
  const ks = path.split(".");
  let x = o;
  for (let i = 0; i < ks.length - 1; i++) { if (x[ks[i]] == null) x[ks[i]] = {}; x = x[ks[i]]; }
  x[ks[ks.length - 1]] = v;
}

// Which part of the form a server error is about.
export function sectionOf(field = "") {
  if (field.startsWith("artist.")) return "artist";
  if (field.startsWith("release.")) return "release";
  if (field.startsWith("tracks")) return "tracks";
  if (field === "artwork_file" || field === "documents") return "files";
  if (field === "package_id") return "package";
  return "review";
}

// ---------------------------------------------------------------- building blocks
function input(s, path, label, { type = "text", opt = false, hint = "", attrs = "", full = false, area = false } = {}) {
  const id = `f-${path.replace(/\./g, "-")}`;
  const v = getPath(s, path) ?? "";
  const ctl = area
    ? `<textarea class="textarea" id="${id}" data-bind="${path}" data-field="${path}" ${attrs}>${esc(v)}</textarea>`
    : `<input class="input" id="${id}" type="${type}" data-bind="${path}" data-field="${path}" value="${esc(v)}" ${attrs}>`;
  return `<div class="field${full ? " full" : ""}"><label for="${id}">${esc(label)}${opt ? ' <span class="opt">(optional)</span>' : ""}</label>${ctl}${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
}

function select(s, path, label, options, { opt = false, blank = "Choose…" } = {}) {
  const id = `f-${path.replace(/\./g, "-")}`;
  const v = getPath(s, path) ?? "";
  return `<div class="field"><label for="${id}">${esc(label)}${opt ? ' <span class="opt">(optional)</span>' : ""}</label>
    <select class="select" id="${id}" data-bind="${path}" data-field="${path}"><option value="">${esc(blank)}</option>${options.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></div>`;
}

const kindOf = (key) => (key.startsWith("audio:") ? "audio" : key === "artwork" ? "artwork" : "document");
const KIND_ICON = { audio: "music", artwork: "image", document: "file" };

function slotHtml(key, file, ctx) {
  const kind = kindOf(key);
  const up = ctx.uploads[key];
  const r = ctx.rules?.[kind];
  const accept = r ? r.extensions.map((e) => `.${e}`).join(",") : "";
  const err = up?.error ? `<div class="file-row error"><span class="f-icon">${icon("alert")}</span><div class="f-main"><div class="f-name">${esc(up.name)}</div><div class="f-meta">${esc(up.error)}</div></div></div>` : "";
  let inner;
  if (up && !up.error) {
    const pct = Math.round((up.progress || 0) * 100);
    inner = `<div class="file-row"><span class="f-icon">${icon(KIND_ICON[kind])}</span><div class="f-main"><div class="f-name">${esc(up.name)}</div><div class="f-meta">${up.checking ? "Checking the file…" : `Uploading… <span data-pct>${pct}%</span>`}</div><div class="bar"><i style="width:${pct}%"></i></div></div>
      <button type="button" class="icon-btn" data-act="cancel" data-key="${esc(key)}" aria-label="Cancel upload">${icon("close")}</button></div>`;
  } else if (file) {
    const thumb = kind === "artwork" && ctx.previews[key] ? `<img class="f-thumb" src="${ctx.previews[key]}" alt="Your cover artwork">` : `<span class="f-icon">${icon(KIND_ICON[kind])}</span>`;
    inner = `${err}<div class="file-row">${thumb}<div class="f-main"><div class="f-name">${esc(file.name)}</div><div class="f-meta">${fmtSize(file.size)}${file.width ? ` · ${file.width} × ${file.height} px` : ""} · Uploaded</div></div>
      <label class="btn btn-ghost btn-sm">Replace<input type="file" class="sr-only" accept="${accept}" data-upload="${esc(key)}"></label></div>`;
  } else {
    const limits = r ? `${r.extensions.map((e) => e.toUpperCase()).join(", ")} · up to ${Math.round(r.max_bytes / 1048576)} MB` : "";
    inner = `${err}<label class="drop">${icon("upload")}<strong>${err ? "Choose another file" : "Choose a file or drop it here"}</strong><span>${esc(limits)}</span><input type="file" accept="${accept}" data-upload="${esc(key)}" aria-label="Upload ${kind === "audio" ? "audio file" : kind === "artwork" ? "cover artwork" : "a document"}"></label>`;
  }
  return `<div class="slot" data-slot="${esc(key)}">${inner}</div>`;
}

// ---------------------------------------------------------------- sections
function artistHtml(s, lockEmail) {
  return `<div class="form-grid">
    ${input(s, "artist.artist_name", "Artist name", { attrs: 'maxlength="80" autocomplete="nickname"', hint: "As it should appear on the release." })}
    ${input(s, "artist.legal_name", "Legal name", { opt: true, attrs: 'maxlength="120" autocomplete="name"', hint: "The real name of the person or company that owns the music." })}
    ${input(s, "artist.email", "Email address", { type: "email", attrs: `maxlength="254" autocomplete="email"${lockEmail ? " readonly" : ""}`, hint: lockEmail ? "To change the email on this submission, contact us." : "We'll send updates about your release here." })}
    ${input(s, "artist.phone", "Phone or WhatsApp number", { type: "tel", attrs: 'maxlength="40" autocomplete="tel" inputmode="tel" placeholder="e.g. 0803 123 4567"' })}
    <div class="field"><label for="f-artist-country">Country</label><select class="select" id="f-artist-country" data-bind="artist.country" data-field="artist.country" autocomplete="country-name">${countryOptions(s.artist.country || "Nigeria")}</select></div>
    ${input(s, "artist.record_label", "Record label", { opt: true, attrs: 'maxlength="120"' })}
    ${input(s, "artist.bio", "Short artist bio", { opt: true, area: true, full: true, attrs: 'maxlength="3000" rows="4"' })}
  </div>
  <details class="more-links"${Object.values(s.artist.links || {}).some(Boolean) ? " open" : ""}><summary>Artist links <span class="opt" style="margin-left:6px">(optional)</span></summary>
    <div class="form-grid" style="margin-top:14px">${LINKS.map(([k, l]) => input(s, `artist.links.${k}`, l, { type: "url", attrs: 'placeholder="https://" maxlength="300" inputmode="url"' })).join("")}</div></details>`;
}

function releaseHtml(s, meta, earliest) {
  const latest = addDays(lagosToday(), 730);
  return `<div class="form-grid">
    ${input(s, "release.title", "Release title", { full: true, attrs: 'maxlength="150"' })}
    <div class="field full" data-field="release.type"><span class="label">Release type</span><div class="choice-grid">${Object.entries(TYPES).map(([k, [l, m]]) => `
      <label class="choice"><input type="radio" name="release-type" value="${k}" data-bind="release.type"${s.release.type === k ? " checked" : ""}><span class="choice-title">${l}</span><span class="choice-meta">${m}</span></label>`).join("")}</div></div>
    ${select(s, "release.primary_genre", "Primary genre", meta.genres)}
    ${select(s, "release.secondary_genre", "Secondary genre", meta.genres, { opt: true, blank: "None" })}
    ${input(s, "release.release_date", "Release date", { type: "date", attrs: `min="${earliest}" max="${latest}"`, hint: `The earliest date we can accept is ${esc(fmtDay(earliest))}.` })}
    ${input(s, "release.language", "Language of the lyrics", { attrs: 'maxlength="40" list="ks-languages"', hint: 'Write "Instrumental" if there are no lyrics.' })}
    ${input(s, "release.copyright_holder", "Owner of the recording (℗ line)", { full: true, attrs: 'maxlength="120"', hint: "The person or company that owns the recording: usually your name or your label's name." })}
    <div class="field full"><label class="check"><input type="checkbox" data-bind="release.explicit"${s.release.explicit ? " checked" : ""}> <span>This release contains explicit content</span></label></div>
  </div><datalist id="ks-languages">${LANGUAGES.map((l) => `<option value="${l}">`).join("")}</datalist>`;
}

function trackHtml(s, t, i, ctx) {
  const p = (k) => `tracks.${i}.${k}`;
  const n = s.tracks.length;
  return `<div class="track" data-uid="${t.uid}">
    <div class="track-head"><h3>Track ${i + 1}</h3><div style="display:flex;gap:6px">
      ${i > 0 ? `<button type="button" class="icon-btn" data-act="up" data-uid="${t.uid}" aria-label="Move track ${i + 1} up">${icon("up")}</button>` : ""}
      ${i < n - 1 ? `<button type="button" class="icon-btn" data-act="down" data-uid="${t.uid}" aria-label="Move track ${i + 1} down">${icon("down")}</button>` : ""}
      ${n > 1 ? `<button type="button" class="icon-btn" data-act="remove-track" data-uid="${t.uid}" aria-label="Remove track ${i + 1}">${icon("trash")}</button>` : ""}
    </div></div>
    <div class="form-grid">
      ${input(s, p("title"), "Track title", { attrs: 'maxlength="150"' })}
      ${input(s, p("version"), "Version", { opt: true, attrs: 'maxlength="80" placeholder="e.g. Remix, Acoustic"' })}
      ${input(s, p("primary_artist"), "Primary artist", { attrs: 'maxlength="150"' })}
      ${input(s, p("featured_artists"), "Featured artists", { opt: true, attrs: 'maxlength="300"', hint: "Separate names with commas." })}
      ${input(s, p("songwriters"), "Songwriters", { attrs: 'maxlength="400"', hint: "Everyone who wrote the song, separated by commas." })}
      ${input(s, p("producers"), "Producers", { opt: true, attrs: 'maxlength="400"' })}
      ${input(s, p("isrc"), "ISRC", { opt: true, attrs: 'maxlength="15" autocapitalize="characters" placeholder="e.g. NGABC2600001"', hint: "Leave it empty if you don't have one." })}
      <div class="field" style="align-self:center"><label class="check"><input type="checkbox" data-bind="${p("explicit")}"${t.explicit ? " checked" : ""}> <span>Explicit lyrics</span></label></div>
      <div class="field full" data-field="${p("audio_file")}"><span class="label">Audio file</span>${slotHtml(`audio:${t.uid}`, t.audio, ctx)}</div>
    </div></div>`;
}

function tracksHtml(s, ctx, max) {
  return `<div class="tracks field" data-field="tracks">${s.tracks.map((t, i) => trackHtml(s, t, i, ctx)).join("")}</div>
    <div class="track-add">${s.tracks.length < max ? `<button type="button" class="btn btn-ghost" data-act="add-track">${icon("plus")} Add another track</button>` : ""}
      <span class="small muted">${s.tracks.length} of up to ${max} track${max === 1 ? "" : "s"}${s.release.type === "single" ? " (a single has up to 3)" : ""}</span></div>`;
}

function filesHtml(s, ctx) {
  return `<div class="field" data-field="artwork_file"><span class="label">Cover artwork</span>
      <p class="hint" style="margin:0 0 10px">A square JPG or PNG, at least ${ctx.minPx} × ${ctx.minPx} pixels. 3000 × 3000 is recommended.</p>${slotHtml("artwork", s.artwork, ctx)}</div>
    <div class="field" data-field="documents" style="margin-top:26px"><span class="label">Supporting documents <span class="opt">(optional)</span></span>
      <p class="hint" style="margin:0 0 10px">For example a sample licence or a producer agreement. PDF, JPG or PNG, up to 5 files.</p>
      <div class="docs">${s.documents.map((d, i) => `<div class="file-row"><span class="f-icon">${icon("file")}</span><div class="f-main">
        <input class="input" data-bind="documents.${i}.label" value="${esc(d.label)}" maxlength="120" placeholder="What is this document?" aria-label="Description of ${esc(d.file.name)}">
        <div class="f-meta">${esc(d.file.name)} · ${fmtSize(d.file.size)}</div></div>
        <button type="button" class="icon-btn" data-act="remove-doc" data-i="${i}" aria-label="Remove ${esc(d.file.name)}">${icon("trash")}</button></div>`).join("")}</div>
      ${s.documents.length < 5 ? slotHtml("doc", null, ctx) : ""}</div>`;
}

// ---------------------------------------------------------------- the controller
export function createReleaseForm(root, { state, meta, sessionKey, earliest, maxTracks = () => 50, persist = () => {}, lockEmail = false }) {
  const ctx = { uploads: {}, previews: {}, aborts: {}, rules: meta.upload_rules, minPx: meta.min_artwork_px };
  const limit = () => Math.min(maxTracks() || 50, state.release.type === "single" ? 3 : 50);
  const sec = (name) => root.querySelector(`[data-section="${name}"]`);

  function draw(name) {
    const el = sec(name);
    if (!el) return;
    el.innerHTML = name === "artist" ? artistHtml(state, lockEmail) : name === "release" ? releaseHtml(state, meta, earliest) : name === "tracks" ? tracksHtml(state, ctx, limit()) : filesHtml(state, ctx);
  }
  const drawAll = () => ["artist", "release", "tracks", "files"].forEach(draw);
  const fileFor = (key) => (key === "artwork" ? state.artwork : key.startsWith("audio:") ? state.tracks.find((t) => `audio:${t.uid}` === key)?.audio : null);
  const slotEl = (key) => root.querySelector(`[data-slot="${CSS.escape(key)}"]`);
  function redrawSlot(key) {
    const el = slotEl(key);
    if (el) el.outerHTML = slotHtml(key, fileFor(key), ctx);
  }
  const clearError = (el) => {
    const f = el?.closest(".field.invalid");
    if (f) { f.classList.remove("invalid"); f.querySelector(":scope > .field-error")?.remove(); }
  };

  function onBind(e) {
    const el = e.target.closest?.("[data-bind]");
    if (!el || (el.type === "radio" && !el.checked)) return;
    setPath(state, el.dataset.bind, el.type === "checkbox" ? el.checked : el.value);
    clearError(el);
    if (el.dataset.bind === "release.type" && e.type === "change") draw("tracks");
    persist();
  }

  async function onFile(inp) {
    const file = inp.files?.[0];
    if (!file) return;
    const key = inp.dataset.upload, kind = kindOf(key);
    clearError(inp);
    ctx.uploads[key] = { name: file.name, progress: 0, checking: true };
    redrawSlot(key);
    const problem = checkLocal(file, kind, ctx.rules) || (kind === "artwork" ? await imageCheck(file, ctx.minPx) : null);
    if (problem) { ctx.uploads[key] = { error: problem, name: file.name }; redrawSlot(key); return; }
    const ac = new AbortController();
    ctx.aborts[key] = ac;
    ctx.uploads[key] = { name: file.name, progress: 0 };
    redrawSlot(key);
    try {
      const out = await uploadFile(file, kind, sessionKey, {
        signal: ac.signal,
        onProgress: (p) => {
          if (!ctx.uploads[key]) return;
          ctx.uploads[key].progress = p;
          const el = slotEl(key);
          if (el?.querySelector(".bar i")) { el.querySelector(".bar i").style.width = `${Math.round(p * 100)}%`; const t = el.querySelector("[data-pct]"); if (t) t.textContent = p >= 1 ? "checking…" : `${Math.round(p * 100)}%`; }
        },
      });
      delete ctx.uploads[key];
      const f = { id: out.id, name: out.name, size: out.size, width: out.width || null, height: out.height || null };
      if (kind === "audio") { const t = state.tracks.find((x) => `audio:${x.uid}` === key); if (t) t.audio = f; }
      else if (kind === "artwork") { state.artwork = f; if (ctx.previews.artwork) URL.revokeObjectURL(ctx.previews.artwork); ctx.previews.artwork = URL.createObjectURL(file); }
      else state.documents.push({ file: f, label: file.name.replace(/\.[^.]+$/, "").slice(0, 120) });
      persist();
      if (kind === "document") draw("files"); else redrawSlot(key);
    } catch (err) {
      if (err.name === "AbortError") delete ctx.uploads[key];
      else ctx.uploads[key] = { error: err.message, name: file.name };
      redrawSlot(key);
    } finally {
      delete ctx.aborts[key];
    }
  }

  function abort(key) { ctx.aborts[key]?.abort(); delete ctx.uploads[key]; }

  root.addEventListener("input", onBind);
  root.addEventListener("change", (e) => (e.target.matches?.("input[type=file][data-upload]") ? onFile(e.target) : onBind(e)));
  root.addEventListener("dragover", (e) => { const d = e.target.closest?.(".drop"); if (d) d.classList.add("drag"); });
  root.addEventListener("dragleave", (e) => { const d = e.target.closest?.(".drop"); if (d) d.classList.remove("drag"); });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    const i = state.tracks.findIndex((t) => t.uid === b.dataset.uid);
    if (act === "add-track") {
      if (state.tracks.length >= limit()) return;
      state.tracks.push(blankTrack(state.artist.artist_name));
      draw("tracks");
      sec("tracks")?.querySelector(`[data-uid="${state.tracks[state.tracks.length - 1].uid}"] input`)?.focus();
    } else if (act === "remove-track" && i >= 0) {
      const t = state.tracks[i];
      if ((t.title || t.audio) && !window.confirm(`Remove track ${i + 1}${t.title ? ` "${t.title}"` : ""}?`)) return;
      abort(`audio:${t.uid}`);
      state.tracks.splice(i, 1);
      draw("tracks");
    } else if ((act === "up" && i > 0) || (act === "down" && i >= 0 && i < state.tracks.length - 1)) {
      const j = act === "up" ? i - 1 : i + 1;
      [state.tracks[i], state.tracks[j]] = [state.tracks[j], state.tracks[i]];
      draw("tracks");
      sec("tracks")?.querySelector(`[data-uid="${state.tracks[j].uid}"] [data-act="${act}"]`)?.focus();
    } else if (act === "remove-doc") {
      state.documents.splice(Number(b.dataset.i), 1);
      draw("files");
    } else if (act === "cancel") {
      abort(b.dataset.key);
      redrawSlot(b.dataset.key);
      return;
    } else return;
    persist();
  });

  // Mirrors the server's rules so problems show up on the right step straight away.
  function check(section) {
    const s = state, a = s.artist, r = s.release;
    const err = (field, message) => ({ field, message });
    if (section === "artist") {
      if (String(a.artist_name).trim().length < 2) return err("artist.artist_name", "Enter the artist name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(a.email).trim())) return err("artist.email", "Enter a valid email address.");
      if (String(a.phone).replace(/\D/g, "").length < 7) return err("artist.phone", "Enter a valid phone number, with the country code if you're outside Nigeria.");
      for (const [k] of LINKS) { const v = (a.links || {})[k]; if (v && !/^https?:\/\/\S+\.\S+/.test(v)) return err(`artist.links.${k}`, "Use full links that start with https://"); }
    }
    if (section === "release") {
      if (!String(r.title).trim()) return err("release.title", "Enter the release title.");
      if (!TYPES[r.type]) return err("release.type", "Choose the release type.");
      if (!r.primary_genre) return err("release.primary_genre", "Choose the primary genre.");
      if (r.secondary_genre && r.secondary_genre === r.primary_genre) return err("release.secondary_genre", "Choose a different secondary genre, or leave it empty.");
      if (!r.release_date) return err("release.release_date", "Choose the release date.");
      if (r.release_date < earliest) return err("release.release_date", `Choose a release date on or after ${fmtDay(earliest)} so there is time to review and deliver it.`);
      if (r.release_date > addDays(lagosToday(), 730)) return err("release.release_date", "Choose a release date within the next two years.");
      if (!String(r.language).trim()) return err("release.language", "Enter the language of the lyrics (or Instrumental).");
      if (!String(r.copyright_holder).trim()) return err("release.copyright_holder", "Enter who owns the recording rights.");
    }
    if (section === "tracks") {
      const n = s.tracks.length, max = limit();
      if (!n) return err("tracks", "Add at least one track.");
      if (n > max) return err("tracks", r.type === "single" && n > 3 ? "A single can have up to 3 tracks. Choose EP or Album for more." : `Your package covers up to ${max} track${max === 1 ? "" : "s"}. Remove some tracks or choose a bigger package.`);
      if (r.type !== "single" && n < 2) return err("tracks", `An ${TYPES[r.type][0]} needs at least 2 tracks. Add another track, or go back and choose Single.`);
      const seen = new Set();
      for (let i = 0; i < n; i++) {
        const t = s.tracks[i], p = (k) => `tracks.${i}.${k}`;
        if (!String(t.title).trim()) return err(p("title"), `Enter a title for track ${i + 1}.`);
        if (!String(t.primary_artist).trim()) return err(p("primary_artist"), `Enter the primary artist for track ${i + 1}.`);
        if (!String(t.songwriters).trim()) return err(p("songwriters"), `List the songwriters for track ${i + 1}.`);
        const isrc = String(t.isrc || "").toUpperCase().replace(/[-\s]/g, "");
        if (isrc && !ISRC.test(isrc)) return err(p("isrc"), `The ISRC for track ${i + 1} doesn't look right. It has 12 characters, like NGABC2600001.`);
        if (isrc && seen.has(isrc)) return err(p("isrc"), `Track ${i + 1} has the same ISRC as another track.`);
        if (isrc) seen.add(isrc);
        if (ctx.uploads[`audio:${t.uid}`] && !ctx.uploads[`audio:${t.uid}`].error) return err(p("audio_file"), `The audio for track ${i + 1} is still uploading.`);
        if (!t.audio) return err(p("audio_file"), `Upload the audio file for track ${i + 1}.`);
      }
    }
    if (section === "files") {
      if (ctx.uploads.artwork && !ctx.uploads.artwork.error) return err("artwork_file", "Your artwork is still uploading.");
      if (!s.artwork) return err("artwork_file", "Upload your cover artwork.");
      if (ctx.uploads.doc && !ctx.uploads.doc.error) return err("documents", "A document is still uploading.");
    }
    return null;
  }

  const collect = () => ({
    artist: { ...state.artist, links: { ...(state.artist.links || {}) } },
    release: { ...state.release },
    tracks: state.tracks.map((t) => ({ title: t.title, version: t.version, primary_artist: t.primary_artist, featured_artists: t.featured_artists, songwriters: t.songwriters, producers: t.producers, isrc: t.isrc, explicit: !!t.explicit, audio_file: t.audio?.id || "" })),
    artwork_file: state.artwork?.id || "",
    documents: state.documents.map((d) => ({ file: d.file.id, label: d.label })),
    rights_confirmed: !!state.rights_confirmed,
  });

  return { draw, drawAll, check, collect, limit, uploading: () => Object.values(ctx.uploads).some((u) => !u.error) };
}
