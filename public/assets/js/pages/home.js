import { api, boot, esc, icon, priceHtml, TYPE_LABEL, revealOnScroll, lines, socialLinks, waLink } from "/assets/js/app.js";

const site = await boot();

// Text the owner can edit from the dashboard (Content > Home page).
function applyHome(home) {
  document.querySelectorAll("[data-k]").forEach((el) => {
    const v = home[el.dataset.k];
    if (typeof v === "string" && v.trim()) el.textContent = v;
  });
  const h1 = document.getElementById("hero-title");
  if (home.hero_title) {
    const hl = (home.hero_highlight || "").trim();
    const i = hl ? home.hero_title.indexOf(hl) : -1;
    h1.innerHTML = i >= 0 ? `${esc(home.hero_title.slice(0, i))}<span class="hl">${esc(hl)}</span>${esc(home.hero_title.slice(i + hl.length))}` : esc(home.hero_title);
  }
  if (home.hero_image?.url) {
    const eq = document.querySelector(".hero-visual .eq");
    if (eq) eq.outerHTML = `<div class="hero-photo"><img src="${esc(home.hero_image.url)}" alt=""></div>`;
  }
  const about = document.getElementById("about-text");
  if (home.about_text) about.innerHTML = home.about_text.split(/\n{2,}/).slice(0, 2).map((p) => `<p>${lines(p)}</p>`).join("");
  if (home.about_image?.url) {
    const img = document.getElementById("about-img");
    img.src = home.about_image.url;
    if (home.about_image.width) { img.width = home.about_image.width; img.height = home.about_image.height; }
  }
  if (Array.isArray(home.how_steps) && home.how_steps.length) {
    document.getElementById("how-steps").innerHTML = home.how_steps.map((s) => `<li class="reveal"><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></li>`).join("");
  }
  if (Array.isArray(home.why_points) && home.why_points.length) {
    document.getElementById("why-list").innerHTML = home.why_points.map((w) => `<div class="why reveal"><h3>${esc(w.title)}</h3><p>${esc(w.text)}</p></div>`).join("");
  }
}

function faqs(list) {
  const box = document.getElementById("faq-list");
  if (!list?.length) { document.getElementById("faq").hidden = true; return; }
  box.innerHTML = list.map((f) => `<details class="reveal"><summary>${esc(f.question)}</summary><div class="answer">${esc(f.answer)}</div></details>`).join("");
}

function contact(s) {
  const b = s.business || {};
  const out = [];
  if (b.whatsapp) out.push(`<a class="btn btn-primary" href="${waLink(b.whatsapp)}" target="_blank" rel="noopener">${icon("whatsapp")} WhatsApp us</a>`);
  out.push(`<a class="btn ${b.whatsapp ? "btn-ghost on-dark" : "btn-primary"}" href="/contact">Send a message</a>`);
  document.getElementById("cta-buttons").innerHTML = out.join("");
  document.getElementById("cta-socials").innerHTML = socialLinks(s.socials);
}

function productCard(p) {
  const cover = p.image?.url ? `<img src="${esc(p.image.url)}" alt="" loading="lazy">` : `<div class="cover-art">${icon(p.category?.icon || "spark")}</div>`;
  return `<a class="product-card reveal" href="/services/${encodeURIComponent(p.slug)}">
    <div class="product-cover">${cover}<span class="tag">${esc(TYPE_LABEL[p.type])}</span></div>
    <div class="product-body"><h3>${esc(p.name)}</h3>${p.summary ? `<p>${esc(p.summary)}</p>` : ""}
      <div class="product-foot">${priceHtml(p)}<span class="more" aria-hidden="true">${icon("arrow", "arrow")}</span></div></div></a>`;
}

if (site) {
  applyHome(site.home);
  faqs(site.faqs);
  contact(site);
}

// Featured services: only real products the owner marked as featured.
try {
  const cat = await api("/api/catalog");
  const featured = cat.products.filter((p) => p.featured).slice(0, 6);
  const list = featured.length ? featured : cat.products.slice(0, 6);
  if (list.length) {
    document.getElementById("featured-grid").innerHTML = list.map(productCard).join("");
    document.getElementById("featured").hidden = false;
  }
  const dist = cat.products.filter((p) => p.type === "distribution");
  if (!dist.length) document.getElementById("dist-packages-link").hidden = true;
} catch { /* the section simply stays hidden */ }

revealOnScroll();
