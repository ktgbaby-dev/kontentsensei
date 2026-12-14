// Website content: everything the public site shows that isn't a product. Saved per section; changes are live on save.
import {
  api, post, esc, icon, head, loading, failed, field, toggle, dialog, confirmDialog, table, pill, toast, errMessage, busy, reportError, clearErrors,
  uploadImage, go,
} from "../core.js";

const TABS = [["home", "Home and About"], ["business", "Business and contact"], ["socials", "Social links"], ["faqs", "FAQs"], ["footer", "Footer and SEO"], ["policies", "Policies"], ["distribution", "Release form"]];
const SOCIAL_LABEL = { instagram: "Instagram", x: "X (Twitter)", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", linkedin: "LinkedIn", spotify: "Spotify", apple_music: "Apple Music", audiomack: "Audiomack", boomplay: "Boomplay", soundcloud: "SoundCloud" };
const PORTRAIT = "/assets/img/portrait.jpg";

export async function view(el, { params }) {
  const tab = TABS.some(([t]) => t === params[0]) ? params[0] : "home";
  el.innerHTML = `${head({ title: "Website content", sub: "Edit the words and pictures on your website. Changes go live as soon as you save.", actions: `<a class="btn btn-ghost btn-sm" href="/" target="_blank" rel="noopener">${icon("ext")}Open the website</a>` })}
    <nav class="tabs" aria-label="Content sections">${TABS.map(([t, l]) => `<a href="#/content/${t}"${t === tab ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav><div data-tab>${loading()}</div>`;
  const box = el.querySelector("[data-tab]");
  let d;
  try { d = await api("/api/admin/settings"); } catch (err) { return failed(box, err, () => view(el, { params })); }
  ({ home, business, socials, faqs, footer, policies, distribution })[tab](box, d, () => view(el, { params }));
}

// Generic section form: renders, tracks changes, saves to /api/admin/settings/:section.
function sectionForm(box, html, { collect, section, after }) {
  box.innerHTML = `<form class="a-form" novalidate>${html}<div class="save-bar"><span class="msg" data-msg>Saved changes appear on the site straight away.</span><button class="btn btn-primary" type="submit">Save</button></div></form>`;
  const form = box.querySelector("form");
  let dirty = false;
  form.addEventListener("input", () => { dirty = true; form.querySelector("[data-msg]").textContent = "Unsaved changes."; });
  window.onbeforeunload = () => (dirty ? true : undefined);
  const stop = () => { window.onbeforeunload = null; window.removeEventListener("hashchange", stop); };
  window.addEventListener("hashchange", stop);
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); clearErrors(form);
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try {
      const out = await api(`/api/admin/settings/${section}`, { method: "PUT", body: collect(form) });
      dirty = false; busy(btn, false);
      form.querySelector("[data-msg]").textContent = "Saved. The website is up to date.";
      toast("Saved.", "ok");
      after?.(out.value, form);
    } catch (err) { busy(btn, false); reportError(form, err); }
  });
  return form;
}

function imagePicker(name, label, url, { fallback, fallbackNote, hint }) {
  return `<div class="field full" data-img="${name}"><span class="label">${esc(label)}</span><div class="img-pick">
    <div class="preview" data-prev>${url ? `<img src="${esc(url)}" alt="">` : fallback ? `<img src="${esc(fallback)}" alt="">` : icon("image")}</div>
    <div style="display:grid;gap:8px"><div class="btn-row"><label class="btn btn-ghost btn-sm">${icon("upload")}<span>Upload image</span><input class="file-input" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <button class="btn-link danger" type="button" data-clear${url ? "" : " hidden"}>${fallback ? "Use the default" : "Remove"}</button></div>
    <p class="hint" data-img-note>${url ? "Custom image." : esc(fallbackNote || "None set.")}</p>${hint ? `<p class="hint">${esc(hint)}</p>` : ""}</div></div>
    <input type="hidden" name="${name}" data-field="${name}" value=""></div>`;
}
function bindImagePicker(form, name, id, { fallback, fallbackNote }) {
  const wrap = form.querySelector(`[data-img="${name}"]`);
  const input = wrap.querySelector('input[type="hidden"]');
  input.value = id ?? "";
  wrap.querySelector('input[type="file"]').addEventListener("change", async (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    const prev = wrap.querySelector("[data-prev]");
    prev.innerHTML = `<span class="spinner" aria-hidden="true"></span>`;
    try {
      const img = await uploadImage(file);
      input.value = img.id;
      prev.innerHTML = `<img src="${esc(img.url)}" alt="">`;
      wrap.querySelector("[data-clear]").hidden = false;
      wrap.querySelector("[data-img-note]").textContent = `New image (${img.width} × ${img.height}). Save to publish it.`;
      form.dispatchEvent(new Event("input"));
    } catch (err) { prev.innerHTML = fallback ? `<img src="${esc(fallback)}" alt="">` : icon("image"); toast(errMessage(err), "bad"); }
  });
  wrap.querySelector("[data-clear]").addEventListener("click", (e) => {
    input.value = "";
    wrap.querySelector("[data-prev]").innerHTML = fallback ? `<img src="${esc(fallback)}" alt="">` : icon("image");
    wrap.querySelector("[data-img-note]").textContent = fallbackNote || "None set.";
    e.currentTarget.hidden = true;
    form.dispatchEvent(new Event("input"));
  });
}

const pairItem = (prefix, i, v, max) => `<div class="rep-item" data-pair="${prefix}"><div class="rep-head"><strong>${prefix === "how_steps" ? "Step" : "Point"}</strong><div class="btn-row"><button class="icon-btn-sm" type="button" data-up aria-label="Move up">${icon("up")}</button><button class="icon-btn-sm" type="button" data-down aria-label="Move down">${icon("down")}</button><button class="icon-btn-sm danger" type="button" data-remove aria-label="Remove">${icon("trash")}</button></div></div>
  <div class="form-grid">${field({ name: `${prefix}.${i}.title`, label: "Heading", value: v.title || "", full: true })}${field({ name: `${prefix}.${i}.text`, label: "Text", value: v.text || "", type: "textarea", cls: "short", full: true, opt: true })}</div></div>`;
function bindPairs(form) {
  const renumber = () => form.querySelectorAll("[data-pairs]").forEach((list) => [...list.children].forEach((item, i) => item.querySelectorAll("[data-field]").forEach((inp) => {
    const key = inp.dataset.field.split(".").pop(); const n = `${list.dataset.pairs}.${i}.${key}`; inp.name = n; inp.dataset.field = n;
  })));
  form.addEventListener("click", (e) => {
    const item = e.target.closest(".rep-item");
    if (e.target.closest("[data-remove]") && item) { item.remove(); renumber(); form.dispatchEvent(new Event("input")); }
    else if (e.target.closest("[data-up]") && item?.previousElementSibling) { item.parentElement.insertBefore(item, item.previousElementSibling); renumber(); form.dispatchEvent(new Event("input")); }
    else if (e.target.closest("[data-down]") && item?.nextElementSibling) { item.parentElement.insertBefore(item.nextElementSibling, item); renumber(); form.dispatchEvent(new Event("input")); }
    const add = e.target.closest("[data-add-pair]");
    if (add) {
      const list = form.querySelector(`[data-pairs="${add.dataset.addPair}"]`);
      if (list.children.length >= Number(add.dataset.max)) return toast(`Up to ${add.dataset.max}.`, "bad");
      list.insertAdjacentHTML("beforeend", pairItem(add.dataset.addPair, list.children.length, {}));
      list.lastElementChild.querySelector("input").focus();
    }
  });
}
const readPairs = (form, prefix) => [...form.querySelectorAll(`[data-pairs="${prefix}"] > .rep-item`)].map((it) => ({ title: it.querySelector('[data-field$=".title"]').value, text: it.querySelector('[data-field$=".text"]').value }));

// ---------------------------------------------------------------- tabs
function home(box, d) {
  const h = d.settings.home;
  const img = (id) => (id ? d.images[id] : null);
  const v = (k) => h[k] ?? "";
  const form = sectionForm(box, `
    <fieldset><legend>Top of the home page</legend><div class="form-grid">
      ${field({ name: "hero_eyebrow", label: "Small line above the headline", value: v("hero_eyebrow"), opt: true, full: true })}
      ${field({ name: "hero_title", label: "Headline", value: v("hero_title"), full: true, hint: "Up to 90 characters." })}
      ${field({ name: "hero_highlight", label: "Words to colour cyan", value: v("hero_highlight"), opt: true, full: true, hint: "Must be copied exactly from the headline." })}
      ${field({ name: "hero_text", label: "Intro text", value: v("hero_text"), type: "textarea", cls: "short", full: true })}
      ${field({ name: "primary_cta", label: "Main button", value: v("primary_cta"), hint: "Goes to the services page." })}
      ${field({ name: "secondary_cta", label: "Second button", value: v("secondary_cta"), hint: "Goes to the release form." })}
      ${imagePicker("hero_image_id", "Headline image", img(h.hero_image_id), { fallbackNote: "None: the animated sound bars show instead.", hint: "Optional. A wide photo or artwork. JPG, PNG or WebP up to 3 MB." })}
    </div></fieldset>
    <fieldset><legend>About</legend><p class="hint-top">Shown on the home page and the About page.</p><div class="form-grid">
      ${field({ name: "about_title", label: "Heading", value: v("about_title"), full: true })}
      ${field({ name: "about_text", label: "Text", value: v("about_text"), type: "textarea", cls: "tall", full: true, hint: "Leave a blank line between paragraphs." })}
      ${imagePicker("about_image_id", "Photo", img(h.about_image_id), { fallback: PORTRAIT, fallbackNote: "Default: the founder portrait.", hint: "A square photo works best." })}
    </div></fieldset>
    <fieldset><legend>Section headings</legend><div class="form-grid">
      ${field({ name: "featured_title", label: "Featured services: heading", value: v("featured_title") })}${field({ name: "featured_text", label: "Featured services: text", value: v("featured_text"), opt: true })}
      ${field({ name: "distribution_title", label: "Distribution: heading", value: v("distribution_title") })}${field({ name: "distribution_text", label: "Distribution: text", value: v("distribution_text"), opt: true })}
      ${field({ name: "marketing_title", label: "Marketing: heading", value: v("marketing_title") })}${field({ name: "marketing_text", label: "Marketing: text", value: v("marketing_text"), opt: true })}
      ${field({ name: "digital_title", label: "Digital products: heading", value: v("digital_title") })}${field({ name: "digital_text", label: "Digital products: text", value: v("digital_text"), opt: true })}
      ${field({ name: "faq_title", label: "FAQ heading", value: v("faq_title") })}${field({ name: "contact_title", label: "Contact heading", value: v("contact_title") })}
      ${field({ name: "contact_text", label: "Contact text", value: v("contact_text"), type: "textarea", cls: "short", full: true, opt: true })}
    </div></fieldset>
    <fieldset><legend>How it works</legend><div class="form-grid">${field({ name: "how_title", label: "Heading", value: v("how_title"), full: true })}</div>
      <div class="rep gap-top" data-pairs="how_steps">${(h.how_steps || []).map((s, i) => pairItem("how_steps", i, s)).join("")}</div><div style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-add-pair="how_steps" data-max="6">${icon("plus")}Add a step</button></div></fieldset>
    <fieldset><legend>Why work with you</legend><div class="form-grid">${field({ name: "why_title", label: "Heading", value: v("why_title"), full: true })}</div>
      <div class="rep gap-top" data-pairs="why_points">${(h.why_points || []).map((s, i) => pairItem("why_points", i, s)).join("")}</div><div style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-add-pair="why_points" data-max="8">${icon("plus")}Add a point</button></div></fieldset>`, {
    section: "home",
    collect: (f) => {
      const out = {};
      for (const el of f.elements) if (el.name && !el.name.includes(".") && el.type !== "file") out[el.name] = el.value;
      out.hero_image_id = out.hero_image_id || null; out.about_image_id = out.about_image_id || null;
      out.how_steps = readPairs(f, "how_steps"); out.why_points = readPairs(f, "why_points");
      return out;
    },
  });
  bindPairs(form);
  bindImagePicker(form, "hero_image_id", h.hero_image_id, { fallbackNote: "None: the animated sound bars show instead." });
  bindImagePicker(form, "about_image_id", h.about_image_id, { fallback: PORTRAIT, fallbackNote: "Default: the founder portrait." });
}

function business(box, d) {
  const b = d.settings.business;
  sectionForm(box, `<fieldset><legend>Business details</legend><p class="hint-top">Contact details show in the footer, on the contact page and in customer emails, but only once you add them. Nothing is shown for empty fields.</p><div class="form-grid">
    ${field({ name: "name", label: "Business name", value: b.name })}${field({ name: "tagline", label: "Tagline", value: b.tagline, opt: true })}
    ${field({ name: "email", label: "Public email address", value: b.email, type: "email", opt: true, hint: "Customers can email this. Also used as the reply-to address on emails." })}
    ${field({ name: "whatsapp", label: "WhatsApp number", value: b.whatsapp, type: "tel", opt: true, hint: "With country code, e.g. +234 803 000 0000. Adds WhatsApp buttons across the site." })}
    ${field({ name: "phone", label: "Phone number", value: b.phone, type: "tel", opt: true })}
  </div></fieldset>`, { section: "business", collect: (f) => ({ name: f.elements.name.value, tagline: f.elements.tagline.value, email: f.elements.email.value, whatsapp: f.elements.whatsapp.value, phone: f.elements.phone.value }) });
}

function socials(box, d) {
  const s = d.settings.socials;
  sectionForm(box, `<fieldset><legend>Social links</legend><p class="hint-top">Paste the full link to each profile (starting with https://). Only the ones you fill in are shown.</p><div class="form-grid">
    ${d.social_keys.map((k) => field({ name: k, label: SOCIAL_LABEL[k] || k, value: s[k] || "", type: "url", opt: true, attrs: 'placeholder="https://"' })).join("")}</div></fieldset>`,
  { section: "socials", collect: (f) => Object.fromEntries(d.social_keys.map((k) => [k, f.elements[k].value])) });
}

function footer(box, d) {
  sectionForm(box, `<fieldset><legend>Footer</legend>${field({ name: "text", label: "Footer text", value: d.settings.footer.text, type: "textarea", cls: "short", opt: true })}</fieldset>
    <fieldset><legend>Search engines</legend>${field({ name: "description", label: "Site description", value: d.settings.seo.description, type: "textarea", cls: "short", hint: "What Google and link previews show under your site's name. Around 150 characters." })}</fieldset>`, {
    section: "footer", collect: (f) => ({ text: f.elements.text.value }),
    after: async (_, f) => {
      try { await api("/api/admin/settings/seo", { method: "PUT", body: { description: f.elements.description.value } }); }
      catch (err) { reportError(f, err); }
    },
  });
}

function policies(box, d) {
  const p = d.settings.policies;
  sectionForm(box, `<fieldset><legend>Privacy policy</legend><p class="hint-top">Shown at /privacy. Plain text; leave a blank line between paragraphs.</p>${field({ name: "privacy", label: "Privacy policy", value: p.privacy, type: "textarea", cls: "tall" })}</fieldset>
    <fieldset><legend>Terms of service</legend><p class="hint-top">Shown at /terms. While this is empty, the page says your terms haven't been published yet and the footer link is hidden. Have a lawyer check your terms before publishing.</p>${field({ name: "terms", label: "Terms of service", value: p.terms, type: "textarea", cls: "tall", opt: true })}</fieldset>`,
  { section: "policies", collect: (f) => ({ privacy: f.elements.privacy.value, terms: f.elements.terms.value }) });
}

function distribution(box, d) {
  const s = d.settings.distribution;
  let genres = [...s.genres];
  const form = sectionForm(box, `<fieldset><legend>Release form</legend><div class="form-grid">
    ${field({ name: "min_lead_days", label: "Minimum days before release", value: s.min_lead_days, type: "number", attrs: 'min="0" max="90"', hint: "Artists can't pick a release date sooner than this." })}
    ${field({ name: "guidelines", label: "Guidelines for artists", value: s.guidelines, type: "textarea", cls: "tall", full: true, hint: "Shown on the distribution page and the release form." })}
    <div class="field full"><span class="label">Genres artists can choose</span><div class="chips-inline" data-genres></div><span data-field="genres"></span>
      <div class="btn-row" style="margin-top:8px"><input class="input" style="max-width:260px" type="text" data-new-genre placeholder="Add a genre" aria-label="New genre"><button class="btn btn-ghost btn-sm" type="button" data-add-genre>${icon("plus")}Add</button><button class="btn-link" type="button" data-reset-genres>Reset to the standard list</button></div></div>
  </div></fieldset>`, { section: "distribution", collect: (f) => ({ min_lead_days: f.elements.min_lead_days.value, guidelines: f.elements.guidelines.value, genres }) });
  const draw = () => { form.querySelector("[data-genres]").innerHTML = genres.map((g, i) => `<span class="genre-chip">${esc(g)}<button type="button" data-rm="${i}" aria-label="Remove ${esc(g)}">${icon("close")}</button></span>`).join(""); };
  draw();
  const addOne = () => {
    const inp = form.querySelector("[data-new-genre]"); const g = inp.value.trim();
    if (!g) return;
    if (!genres.some((x) => x.toLowerCase() === g.toLowerCase())) genres.push(g);
    inp.value = ""; draw(); form.dispatchEvent(new Event("input"));
  };
  form.querySelector("[data-add-genre]").addEventListener("click", addOne);
  form.querySelector("[data-new-genre]").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addOne(); } });
  form.querySelector("[data-reset-genres]").addEventListener("click", () => { genres = [...d.genres_default]; draw(); form.dispatchEvent(new Event("input")); });
  form.querySelector("[data-genres]").addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { genres.splice(Number(b.dataset.rm), 1); draw(); form.dispatchEvent(new Event("input")); } });
}

function faqs(box, d, reload) {
  const list = d.faqs;
  const form = (f = {}) => `${field({ name: "question", label: "Question", value: f.question || "" })}${field({ name: "answer", label: "Answer", value: f.answer || "", type: "textarea" })}${toggle({ name: "active", label: "Show on the website", checked: f.active !== false })}`;
  box.innerHTML = `<div class="card-head"><p class="muted" style="margin:0">Shown on the home page under "${esc(d.settings.home.faq_title)}".</p><button class="btn btn-primary btn-sm" type="button" data-new>${icon("plus")}Add a question</button></div>
    ${list.length ? `<div class="a-table-wrap">${table([
      { label: "Question", cell: (f) => `<div class="main">${esc(f.question)}</div><div class="sub">${esc(f.answer.slice(0, 120))}${f.answer.length > 120 ? "…" : ""}</div>` },
      { label: "On the site", cell: (f) => pill(f.active ? "Shown" : "Hidden", f.active ? "ok" : "navy") },
      { label: "", cls: "actions", cell: (f) => { const i = list.indexOf(f); return `<button class="icon-btn-sm" type="button" data-move="${f.id}:-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>${icon("up")}</button> <button class="icon-btn-sm" type="button" data-move="${f.id}:1" aria-label="Move down"${i === list.length - 1 ? " disabled" : ""}>${icon("down")}</button> <button class="icon-btn-sm" type="button" data-edit="${f.id}" aria-label="Edit">${icon("pen")}</button> <button class="icon-btn-sm danger" type="button" data-del="${f.id}" aria-label="Delete">${icon("trash")}</button>`; } },
    ], list)}</div>` : `<div class="empty"><span class="icon-tile">${icon("list")}</span><h3>No questions yet</h3><p>The FAQ section is hidden on the site until you add one.</p></div>`}`;
  box.querySelector("[data-new]").addEventListener("click", async () => {
    if (await dialog({ title: "New question", body: form(), submit: "Add question", onSubmit: (f, data) => post("/api/admin/faqs", data) })) { toast("Question added.", "ok"); reload(); }
  });
  box.onclick = async (e) => {
    const mv = e.target.closest("[data-move]"), ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
    try {
      if (mv) {
        const [id, dir] = mv.dataset.move.split(":").map(Number);
        const ids = list.map((f) => f.id); const i = ids.indexOf(id);
        [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
        await post("/api/admin/reorder", { table: "faqs", ids }); reload();
      } else if (ed) {
        const f = list.find((x) => x.id === Number(ed.dataset.edit));
        if (await dialog({ title: "Edit question", body: form(f), onSubmit: (fm, data) => api(`/api/admin/faqs/${f.id}`, { method: "PUT", body: data }) })) { toast("Saved.", "ok"); reload(); }
      } else if (del) {
        if (!(await confirmDialog("Delete this question?", "It's removed from the website.", "Delete", "danger"))) return;
        await api(`/api/admin/faqs/${del.dataset.del}`, { method: "DELETE" }); toast("Deleted.", "ok"); reload();
      }
    } catch (err) { toast(errMessage(err), "bad"); }
  };
}

