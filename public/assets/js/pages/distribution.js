import { api, boot, esc, icon, naira, revealOnScroll } from "/assets/js/app.js";

const site = await boot({ title: "Music distribution" });
const box = document.getElementById("packages-list");
if (site?.distribution?.guidelines) document.getElementById("guidelines").textContent = site.distribution.guidelines;

const unit = (x) => (x.sale_price_kobo !== null && x.sale_price_kobo !== undefined && x.sale_price_kobo < x.price_kobo ? x.sale_price_kobo : x.price_kobo);
const priceHtml = (x) => `${naira(unit(x))}${unit(x) < x.price_kobo ? `<s>${naira(x.price_kobo)}</s>` : ""}`;
const list = (items) => (items?.length ? `<ul class="check-list" style="margin-top:14px">${items.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : "");

try {
  const { products } = await api("/api/catalog");
  const dist = products.filter((p) => p.type === "distribution");
  const cards = dist.flatMap((p) => (p.packages.length ? p.packages.map((k) => ({ p, k })) : [{ p, k: null }])).filter(({ p }) => p.available);
  if (!cards.length) {
    box.innerHTML = `<div class="empty"><span class="icon-tile">${icon("disc")}</span><h3>Distribution packages are on the way</h3><p>They'll appear here as soon as they're published. In the meantime, <a href="/contact?topic=distribution">get in touch</a> and we'll help you with your release.</p></div>`;
    document.querySelectorAll('a[href="/distribution/submit"]').forEach((a) => { a.href = "/contact?topic=distribution"; a.textContent = "Contact us"; });
  } else {
    box.innerHTML = `<div class="grid grid-${Math.min(3, cards.length)}">${cards.map(({ p, k }) => {
      const x = k || p;
      const max = k?.max_tracks ?? p.max_tracks;
      const href = `/distribution/submit?product=${encodeURIComponent(p.slug)}${k ? `&package=${k.id}` : ""}`;
      return `<div class="card reveal" style="display:flex;flex-direction:column">
        <p class="eyebrow" style="margin:0 0 6px">${esc(k ? p.name : "Distribution")}</p>
        <h3 style="font-size:1.35rem;margin:0">${esc(k ? k.name : p.name)}</h3>
        <p class="price" style="font-size:1.6rem;margin:12px 0 6px">${priceHtml(x)}</p>
        <p class="small muted" style="margin:0">${[max ? `Up to ${max} track${max === 1 ? "" : "s"}` : "", k?.delivery_period || p.delivery_period].filter(Boolean).map(esc).join(" · ")}</p>
        ${k?.description ? `<p class="muted" style="margin:12px 0 0">${esc(k.description)}</p>` : !k && p.summary ? `<p class="muted" style="margin:12px 0 0">${esc(p.summary)}</p>` : ""}
        ${list(k ? k.features : p.features)}
        <div style="margin-top:auto;padding-top:18px;display:grid;gap:8px"><a class="btn btn-primary btn-block" href="${href}">Choose ${esc(k ? k.name : "this package")}</a><a class="small center" href="/services/${encodeURIComponent(p.slug)}">Full details</a></div>
      </div>`;
    }).join("")}</div>`;
  }
} catch (err) {
  box.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
}
revealOnScroll();
