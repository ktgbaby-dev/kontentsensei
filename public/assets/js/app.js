// Shared front-end helpers for every public page: API calls, formatting, icons, the header/footer and toasts.
// Pages import what they need: import { api, naira, ... } from "/assets/js/app.js";

// ------------------------------------------------------------------ API
export class ApiError extends Error {
  constructor(status, data) {
    super(data?.message || (status === 0 ? "We couldn't reach the server. Check your connection and try again." : "Something went wrong. Please try again."));
    this.status = status; this.data = data || {}; this.field = data?.field || null; this.code = data?.error || null;
  }
}

export async function api(path, { method = "GET", body, headers = {}, signal } = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal, credentials: "same-origin" });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiError(0, null);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// ------------------------------------------------------------------ formatting
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const naira = (kobo) => "₦" + (Math.round(Number(kobo) || 0) / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const TZ = "Africa/Lagos";
export const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ }) : "");
export const fmtDateTime = (v) => (v ? new Date(v).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ }) : "");
export const fmtDay = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");
export function fmtSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
export const lines = (s) => esc(s).replace(/\n/g, "<br>");
export const qs = () => Object.fromEntries(new URLSearchParams(location.search));
export const randomKey = (n = 24) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, (x) => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[x % 62]).join(""); };
export const waLink = (num, text = "") => `https://wa.me/${String(num).replace(/\D/g, "")}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

// The price line a product card shows: lowest active package, or the product price; sale shown when lower.
export function priceInfo(p) {
  if (p.type === "custom") return { label: "Priced on request", from: false, kobo: null };
  const opts = (p.packages || []).length ? p.packages.map((k) => ({ now: k.sale_price_kobo && k.sale_price_kobo < k.price_kobo ? k.sale_price_kobo : k.price_kobo, was: k.sale_price_kobo && k.sale_price_kobo < k.price_kobo ? k.price_kobo : null }))
    : [{ now: p.sale_price_kobo && p.sale_price_kobo < p.price_kobo ? p.sale_price_kobo : p.price_kobo, was: p.sale_price_kobo && p.sale_price_kobo < p.price_kobo ? p.price_kobo : null }];
  const best = opts.filter((o) => o.now).sort((a, b) => a.now - b.now)[0];
  if (!best) return { label: "", kobo: null };
  return { kobo: best.now, was: best.was, from: (p.packages || []).length > 1 };
}
export function priceHtml(p) {
  const i = priceInfo(p);
  if (i.kobo === null) return `<span class="price"><small>${esc(i.label)}</small></span>`;
  return `<span class="price">${i.from ? "<small>From</small>" : ""}${naira(i.kobo)}${i.was ? `<s>${naira(i.was)}</s>` : ""}</span>`;
}
export const TYPE_LABEL = { digital: "Digital product", service: "Service", distribution: "Distribution", custom: "Custom" };

// ------------------------------------------------------------------ icons (inline SVG, stroke = currentColor)
const P = {
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 3a9 9 0 0 1 9 9"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
  broadcast: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17h0"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  whatsapp: '<path d="M4 20l1.3-4A8 8 0 1 1 8 19z"/><path d="M9 9.5c.5 2 2.5 4 4.5 4.5l1-1.2 2 .9c-.3 1.2-1.3 1.8-2.5 1.6A7 7 0 0 1 8.3 9.5c-.2-1.2.4-2.2 1.6-2.5l.9 2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h0M3 12h0M3 18h0"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h0"/>',
  x_social: '<path d="M4 4l16 16M20 4L4 20"/>',
  tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.5 2.8 2.3 4.5 5 4.8"/>',
  youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9l5 3-5 3z"/>',
  facebook: '<path d="M14 21v-8h3l.5-3.5H14V7.5c0-1 .5-1.5 1.5-1.5H18V3h-3a4.5 4.5 0 0 0-4.5 4.5v2H8V13h2.5v8"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7h0M12 17v-4a2.5 2.5 0 0 1 5 0v4M12 10v7"/>',
};
export const icon = (name, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.spark}</svg>`;

// The brand mark: three cyan sound bars in a navy tile.
export const brandMark = `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#072852"/><rect x="9" y="17" width="5" height="14" rx="2.5" fill="#08A8CB"/><rect x="17.5" y="9" width="5" height="22" rx="2.5" fill="#08A8CB"/><rect x="26" y="13" width="5" height="18" rx="2.5" fill="#08A8CB" opacity=".75"/></svg>`;

const SOCIAL = {
  instagram: ["Instagram", "instagram"], x: ["X", "x_social"], tiktok: ["TikTok", "tiktok"], youtube: ["YouTube", "youtube"], facebook: ["Facebook", "facebook"],
  linkedin: ["LinkedIn", "linkedin"], spotify: ["Spotify", "music"], apple_music: ["Apple Music", "music"], audiomack: ["Audiomack", "music"], boomplay: ["Boomplay", "music"], soundcloud: ["SoundCloud", "music"],
};
export function socialLinks(socials = {}, cls = "socials") {
  const items = Object.entries(socials).filter(([k, v]) => v && SOCIAL[k]);
  if (!items.length) return "";
  return `<div class="${cls}">${items.map(([k, v]) => `<a href="${esc(v)}" target="_blank" rel="noopener" aria-label="${esc(SOCIAL[k][0])}" title="${esc(SOCIAL[k][0])}">${icon(SOCIAL[k][1])}</a>`).join("")}</div>`;
}

// ------------------------------------------------------------------ header & footer
const NAV = [["/services", "Services"], ["/distribution", "Distribution"], ["/about", "About"], ["/contact", "Contact"]];

function headerHtml(name) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  const cur = (href) => (here === href || (href !== "/" && here.startsWith(href + "/")) ? ' aria-current="page"' : "");
  const [a, b] = splitName(name);
  return `<a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="wrap">
  <a class="brand" href="/" aria-label="${esc(name)} home">${brandMark}<span class="brand-name">${esc(a)}${b ? ` <span>${esc(b)}</span>` : ""}</span></a>
  <nav class="nav" aria-label="Main">${NAV.map(([h, l]) => `<a href="${h}"${cur(h)}>${l}</a>`).join("")}</nav>
  <div class="header-cta"><a class="btn btn-ghost btn-sm" href="/track">Track an order</a><a class="btn btn-primary btn-sm" href="/services">Get started</a></div>
  <button class="nav-toggle" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="drawer">${icon("menu")}</button>
</div></header>
<div class="drawer" id="drawer" aria-hidden="true">
  <div class="drawer-backdrop" data-close></div>
  <div class="drawer-panel" role="dialog" aria-modal="true" aria-label="Menu">
    <div class="drawer-top"><a class="brand" href="/">${brandMark}<span class="brand-name">${esc(a)}${b ? ` <span>${esc(b)}</span>` : ""}</span></a><button class="nav-toggle" style="display:inline-flex" type="button" aria-label="Close menu" data-close>${icon("close")}</button></div>
    <nav aria-label="Mobile">${[["/", "Home"], ...NAV, ["/track", "Track an order"]].map(([h, l]) => `<a href="${h}"${cur(h)}>${l}</a>`).join("")}</nav>
    <a class="btn btn-primary btn-block" href="/services">Get started</a>
  </div>
</div>`;
}

function splitName(name) {
  const parts = String(name || "KONTENT SENSEI").trim().split(/\s+/);
  if (parts.length < 2) return [parts[0], ""];
  return [parts.slice(0, -1).join(" "), parts[parts.length - 1]];
}

function footerHtml(site) {
  const b = site?.business || { name: "KONTENT SENSEI" };
  const [a, c] = splitName(b.name);
  const contact = [];
  if (b.email) contact.push(`<li><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></li>`);
  if (b.whatsapp) contact.push(`<li><a href="${waLink(b.whatsapp)}" target="_blank" rel="noopener">WhatsApp</a></li>`);
  if (b.phone) contact.push(`<li><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></li>`);
  contact.push(`<li><a href="/contact">Send a message</a></li>`);
  const cats = (site?.categories || []).slice(0, 6);
  return `<footer class="site-footer"><div class="wrap">
  <div class="footer-grid">
    <div>
      <a class="brand" href="/">${brandMark}<span class="brand-name">${esc(a)}${c ? ` <span>${esc(c)}</span>` : ""}</span></a>
      <p>${esc(site?.footer?.text || "")}</p>
      ${socialLinks(site?.socials)}
    </div>
    <div><h4>Explore</h4><ul>
      <li><a href="/services">All services</a></li>
      ${cats.map((x) => `<li><a href="/services?category=${encodeURIComponent(x.slug)}">${esc(x.name)}</a></li>`).join("")}
    </ul></div>
    <div><h4>Your orders</h4><ul>
      <li><a href="/distribution">Distribute a release</a></li>
      <li><a href="/request">Request a custom package</a></li>
      <li><a href="/track">Track an order</a></li>
      <li><a href="/about">About us</a></li>
    </ul></div>
    <div><h4>Contact</h4><ul>${contact.join("")}</ul></div>
  </div>
  <div class="footer-bottom">
    <span>© ${new Date().getFullYear()} ${esc(b.name)} · <a href="/privacy">Privacy</a>${site?.policies?.has_terms ? ` · <a href="/terms">Terms</a>` : ""}</span>
    <a class="powered-by" href="https://kal-s-digital.vercel.app" target="_blank" rel="noopener"><span>Powered by</span><img src="/assets/img/kals-digital-white.svg" alt="K logo" width="26" height="26"></a>
  </div>
</div></footer>`;
}

let sitePromise = null;
export const loadSite = () => (sitePromise ||= api("/api/site").catch(() => null));

function wireDrawer() {
  const drawer = document.getElementById("drawer");
  const open = document.querySelector(".site-header .nav-toggle");
  if (!drawer || !open) return;
  const set = (on) => {
    drawer.classList.toggle("open", on); drawer.setAttribute("aria-hidden", on ? "false" : "true"); open.setAttribute("aria-expanded", on ? "true" : "false");
    document.body.style.overflow = on ? "hidden" : "";
    if (on) drawer.querySelector("nav a")?.focus(); else open.focus();
  };
  open.addEventListener("click", () => set(true));
  drawer.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => set(false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && drawer.classList.contains("open")) set(false); });
}

// Call once per page. Draws the header immediately, then fills the footer and names from /api/site.
export async function boot({ title } = {}) {
  document.documentElement.classList.add("js-ready");
  const head = document.getElementById("site-header");
  const foot = document.getElementById("site-footer");
  if (head) head.outerHTML = headerHtml("KONTENT SENSEI");
  wireDrawer();
  revealOnScroll();
  const site = await loadSite();
  if (site?.business?.name && site.business.name !== "KONTENT SENSEI") {
    document.querySelectorAll(".site-header .brand-name, .drawer .brand-name").forEach((el) => { const [a, b] = splitName(site.business.name); el.innerHTML = `${esc(a)}${b ? ` <span>${esc(b)}</span>` : ""}`; });
  }
  if (foot) foot.outerHTML = footerHtml(site);
  else document.querySelector(".site-footer")?.replaceWith(Object.assign(document.createElement("div"), { innerHTML: footerHtml(site) }).firstElementChild);
  if (title) document.title = `${title} · ${site?.business?.name || "KONTENT SENSEI"}`;
  if (site?.seo?.description) document.querySelector('meta[name="description"]')?.setAttribute("content", site.seo.description);
  return site;
}

export function revealOnScroll(root = document) {
  const els = root.querySelectorAll(".reveal:not(.in)");
  if (!("IntersectionObserver" in window) || document.visibilityState === "hidden") { els.forEach((e) => e.classList.add("in")); return; }
  // Reveal anything in view, and anything already scrolled past (a jump or a fast scroll must never leave content hidden).
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting || en.boundingClientRect.top < 0) { en.target.classList.add("in"); io.unobserve(en.target); } }), { rootMargin: "0px 0px -8% 0px" });
  if (!revealOnScroll.wired) {
    revealOnScroll.wired = true;
    let t;
    addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(() => document.querySelectorAll(".reveal:not(.in)").forEach((e) => { if (e.getBoundingClientRect().top < innerHeight) e.classList.add("in"); }), 120); }, { passive: true });
  }
  els.forEach((e) => io.observe(e));
}

// ------------------------------------------------------------------ feedback
export function toast(message, tone = "") {
  let box = document.querySelector(".toasts");
  if (!box) { box = document.createElement("div"); box.className = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.append(box); }
  const t = document.createElement("div");
  t.className = `toast ${tone}`;
  t.textContent = message;
  box.append(t);
  setTimeout(() => t.remove(), tone === "bad" ? 7000 : 4500);
}

export function notice(tone, html, ic) {
  const name = ic || (tone === "bad" ? "x" : tone === "warn" ? "alert" : tone === "ok" ? "check" : "info");
  return `<div class="notice ${tone}">${icon(name)}<div>${html}</div></div>`;
}

export function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(label || "Please wait…")}`; }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

// Shows a server validation error next to the field it is about (data-field="customer.email" etc.).
export function showFieldError(form, err) {
  clearErrors(form);
  const field = err?.field;
  if (!field) return false;
  const el = form.querySelector(`[data-field="${CSS.escape(field)}"]`) || form.querySelector(`[name="${CSS.escape(field)}"]`);
  if (!el) return false;
  el.closest("details")?.setAttribute("open", "");
  const wrap = el.closest(".field") || el.parentElement;
  wrap.classList.add("invalid");
  const p = document.createElement("p");
  p.className = "field-error"; p.textContent = err.message;
  wrap.append(p);
  el.focus?.({ preventScroll: true });
  wrap.scrollIntoView({ behavior: "smooth", block: "center" });
  return true;
}
export function clearErrors(form) {
  form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
  form.querySelectorAll(".field-error").forEach((e) => e.remove());
}

export const COUNTRIES = ["Nigeria", "Ghana", "Kenya", "South Africa", "United Kingdom", "United States", "Canada", "Ireland", "Germany", "France", "Netherlands", "United Arab Emirates", "Côte d'Ivoire", "Senegal", "Cameroon", "Benin", "Togo", "Sierra Leone", "Liberia", "Gambia", "Uganda", "Tanzania", "Rwanda", "Zambia", "Zimbabwe", "Botswana", "Namibia", "Egypt", "Morocco", "Australia", "Other"];
export const countryOptions = (sel = "Nigeria") => COUNTRIES.map((c) => `<option${c === sel ? " selected" : ""}>${esc(c)}</option>`).join("");

// Status labels and tones shared by the order, submission and request pages.
export const ORDER_TONE = { pending_payment: "warn", paid: "info", processing: "info", in_progress: "info", awaiting_customer: "warn", completed: "ok", cancelled: "bad", refunded: "navy" };
export const SUB_LABEL = { payment_pending: "Payment pending", submitted: "Submitted", under_review: "Under review", action_required: "Action required", approved: "Approved", processing: "Processing", completed: "Completed", rejected: "Rejected" };
export const SUB_TONE = { payment_pending: "warn", submitted: "info", under_review: "info", action_required: "warn", approved: "ok", processing: "info", completed: "ok", rejected: "bad" };
export const REQ_TONE = { new: "info", reviewing: "info", quoted: "warn", paid: "ok", declined: "bad", closed: "navy" };
export const pill = (label, tone = "") => `<span class="pill ${tone}">${esc(label)}</span>`;

export function timelineHtml(items) {
  if (!items?.length) return `<p class="muted">No updates yet.</p>`;
  return `<ol class="timeline">${items.slice().reverse().map((t) => {
    const title = t.kind === "message" ? "Message from our team" : t.kind === "customer_update" ? "You sent an update" : t.label || (t.kind === "created" ? "Created" : t.kind === "payment" ? "Payment" : "Update");
    const note = t.kind === "message" ? `<div class="t-msg">${lines(t.note)}</div>` : t.note ? `<div class="t-note">${lines(t.note)}</div>` : "";
    return `<li><div class="t-title">${esc(title)}</div><div class="t-when">${fmtDateTime(t.at)}</div>${note}</li>`;
  }).join("")}</ol>`;
}

export function helpLine(help) {
  const bits = [];
  if (help?.email) bits.push(`email <a href="mailto:${esc(help.email)}">${esc(help.email)}</a>`);
  if (help?.whatsapp) bits.push(`<a href="${waLink(help.whatsapp)}" target="_blank" rel="noopener">message us on WhatsApp</a>`);
  bits.push(`use the <a href="/contact">contact form</a>`);
  const text = bits.length > 1 ? bits.slice(0, -1).join(", ") + " or " + bits[bits.length - 1] : bits[0];
  return `Questions? ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
