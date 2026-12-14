import { api, boot, esc, icon, naira, notice, TYPE_LABEL, lines, helpLine } from "/assets/js/app.js";

const site = await boot();
const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || new URLSearchParams(location.search).get("slug") || "");
const $ = (id) => document.getElementById(id);

const list = (items) => `<ul class="check-list">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
const paras = (text) => String(text || "").split(/\n{2,}/).map((p) => `<p>${lines(p)}</p>`).join("");
const unitOf = (x) => (x.sale_price_kobo !== null && x.sale_price_kobo !== undefined && x.sale_price_kobo < x.price_kobo ? x.sale_price_kobo : x.price_kobo);

function details(p) {
  const out = [];
  if (p.image?.url) out.push(`<div class="product-media"><img src="${esc(p.image.url)}" alt="${esc(p.name)}"></div>`);
  if (p.description) out.push(`<div class="prose lead">${paras(p.description)}</div>`);
  if (p.features?.length) out.push(`<section class="detail-block"><h2>What's included</h2>${list(p.features)}</section>`);
  if (p.deliverables?.length) out.push(`<section class="detail-block"><h2>What you get</h2>${list(p.deliverables)}</section>`);
  if (p.requirements?.length) out.push(`<section class="detail-block"><h2>What we need from you</h2>${list(p.requirements)}</section>`);
  if (p.files?.length) out.push(`<section class="detail-block"><h2>Files you'll download</h2>${list(p.files)}<p class="small muted">Download links appear on your order page as soon as your payment is confirmed.</p></section>`);
  if (p.packages.length > 1) {
    out.push(`<section class="detail-block"><h2>Compare packages</h2><div class="grid grid-${Math.min(3, p.packages.length)}">${p.packages.map((k) => `
      <div class="card card-flat"><h3>${esc(k.name)}</h3><p class="price" style="margin:6px 0 10px">${naira(unitOf(k))}${unitOf(k) < k.price_kobo ? `<s>${naira(k.price_kobo)}</s>` : ""}</p>
      ${k.description ? `<p class="muted small">${esc(k.description)}</p>` : ""}${k.features?.length ? list(k.features) : ""}
      ${k.delivery_period ? `<p class="small muted" style="margin:10px 0 0">Delivery: ${esc(k.delivery_period)}</p>` : ""}${k.max_tracks ? `<p class="small muted" style="margin:4px 0 0">Up to ${k.max_tracks} track${k.max_tracks > 1 ? "s" : ""}</p>` : ""}</div>`).join("")}</div></section>`);
  }
  if (p.faqs?.length) out.push(`<section class="detail-block"><h2>Questions</h2><div class="faq">${p.faqs.map((f) => `<details><summary>${esc(f.q)}</summary><div class="answer">${esc(f.a)}</div></details>`).join("")}</div></section>`);
  return out.join("") || `<p class="lead">${esc(p.summary || "")}</p>`;
}

function buyBox(p) {
  const box = $("buy");
  const payments = site?.payments?.available;
  const help = `<p class="small muted" style="margin:0">${helpLine(site?.business)}</p>`;
  if (!p.available) {
    box.innerHTML = `<h3>Not available right now</h3><p class="muted" style="margin:0">This ${p.type === "digital" ? "product" : "service"} isn't open for orders at the moment.</p><a class="btn btn-ghost btn-block" href="/contact?topic=service&about=${encodeURIComponent(p.name)}">Ask us about it</a>${help}`;
    return;
  }
  if (p.type === "custom") {
    box.innerHTML = `<div><span class="tag light">Priced on request</span></div><h3 style="margin:0">Tell us what you need</h3><p class="muted" style="margin:0">Send a short brief. We'll reply by email with a quote and a secure link to pay.</p>
      <a class="btn btn-primary btn-block" href="/request?product=${encodeURIComponent(p.slug)}">Request a quote</a>${help}`;
    return;
  }
  const pk = p.packages;
  const qtyOk = p.allow_quantity && p.type !== "distribution" && p.max_quantity > 1;
  box.innerHTML = `
    ${pk.length ? `<fieldset><legend class="label">Choose a package</legend><div class="choice-grid" style="grid-template-columns:1fr">${pk.map((k, i) => `
      <label class="choice"><input type="radio" name="package" value="${k.id}"${i === 0 ? " checked" : ""}>
        <span class="choice-title">${esc(k.name)}</span>
        <span class="price">${naira(unitOf(k))}${unitOf(k) < k.price_kobo ? `<s>${naira(k.price_kobo)}</s>` : ""}</span>
        ${k.delivery_period || k.max_tracks ? `<span class="choice-meta">${[k.delivery_period, k.max_tracks ? `Up to ${k.max_tracks} track${k.max_tracks > 1 ? "s" : ""}` : ""].filter(Boolean).map(esc).join(" · ")}</span>` : ""}
      </label>`).join("")}</div></fieldset>` : ""}
    ${qtyOk ? `<div><span class="label" id="qty-label">Quantity</span><div class="qty" role="group" aria-labelledby="qty-label"><button type="button" data-step="-1" aria-label="Fewer">−</button><input id="qty" type="number" inputmode="numeric" min="1" max="${p.max_quantity}" value="1" aria-label="Quantity"><button type="button" data-step="1" aria-label="More">+</button></div></div>` : ""}
    <div class="summary-total"><span>Total</span><span class="price" id="total"></span></div>
    ${payments ? "" : notice("warn", "Online payment isn't open yet. Contact us and we'll help you order.")}
    <a class="btn btn-primary btn-block" id="go" href="#">${p.type === "distribution" ? "Start your submission" : "Continue to checkout"}</a>
    <p class="small muted" style="margin:0;display:flex;gap:8px;align-items:center">${icon("shield")} Secure payment with Paystack. You get an order reference and email updates.</p>
    ${help}`;
  const go = $("go");
  const qty = $("qty");
  const update = () => {
    const id = Number(box.querySelector("input[name=package]:checked")?.value || 0);
    const k = pk.find((x) => x.id === id);
    const q = qty ? Math.min(p.max_quantity, Math.max(1, Number(qty.value) || 1)) : 1;
    const unit = k ? unitOf(k) : unitOf(p);
    $("total").innerHTML = naira(unit * q);
    const u = new URL(p.type === "distribution" ? "/distribution/submit" : "/checkout", location.origin);
    u.searchParams.set("product", p.slug);
    if (k) u.searchParams.set("package", k.id);
    if (q > 1) u.searchParams.set("qty", q);
    go.href = u.pathname + u.search;
    if (!payments && p.type !== "distribution") { go.href = `/contact?topic=service&about=${encodeURIComponent(p.name)}`; go.textContent = "Contact us to order"; }
  };
  box.addEventListener("change", update);
  qty?.addEventListener("input", update);
  qty?.addEventListener("blur", () => { qty.value = Math.min(p.max_quantity, Math.max(1, Number(qty.value) || 1)); update(); });
  box.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => { qty.value = Math.min(p.max_quantity, Math.max(1, (Number(qty.value) || 1) + Number(b.dataset.step))); update(); }));
  update();
}

try {
  if (!slug) throw Object.assign(new Error("We couldn't find that service."), { status: 404 });
  const p = await api(`/api/products/${encodeURIComponent(slug)}`);
  document.title = `${p.name} · ${site?.business?.name || "KONTENT SENSEI"}`;
  if (p.summary) document.querySelector('meta[name="description"]').setAttribute("content", p.summary);
  $("crumb-name").textContent = p.name;
  $("p-eyebrow").textContent = p.category?.name || TYPE_LABEL[p.type];
  $("p-name").textContent = p.name;
  $("p-summary").textContent = p.summary || "";
  const meta = [];
  meta.push(`<span>${icon(p.type === "digital" ? "download" : p.type === "distribution" ? "disc" : "spark")}${esc(TYPE_LABEL[p.type])}</span>`);
  if (p.delivery_period) meta.push(`<span>${icon("clock")}${esc(p.delivery_period)}</span>`);
  if (p.type === "digital") meta.push(`<span>${icon("check")}Instant download after payment</span>`);
  $("p-meta").innerHTML = meta.join("");
  $("p-details").innerHTML = details(p);
  buyBox(p);
  $("loading").remove();
  $("product").hidden = false;
} catch (err) {
  $("loading").remove();
  $("p-name").textContent = err.status === 404 ? "Service not found" : "Something went wrong";
  $("crumb-name").textContent = "Not found";
  $("error").hidden = false;
  $("error").innerHTML = `<div class="state-card"><span class="icon-tile">${icon("search")}</span><h2>${err.status === 404 ? "We couldn't find that service" : "We couldn't load this page"}</h2><p class="lead">${esc(err.status === 404 ? "It may have been renamed or removed." : err.message)}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/services">See all services</a></div></div>`;
}
