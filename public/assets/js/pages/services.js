import { api, boot, esc, icon, priceHtml, TYPE_LABEL, notice, revealOnScroll } from "/assets/js/app.js";

await boot({ title: "Services" });

const grid = document.getElementById("grid");
const empty = document.getElementById("empty");
const chips = document.getElementById("chips");
const q = document.getElementById("q");
const params = new URLSearchParams(location.search);
let state = { category: params.get("category") || "", type: params.get("type") || "", search: params.get("q") || "" };
q.value = state.search;

const card = (p) => {
  const cover = p.image?.url ? `<img src="${esc(p.image.url)}" alt="" loading="lazy">` : `<div class="cover-art">${icon(p.category?.icon || "spark")}</div>`;
  return `<a class="product-card reveal" href="/services/${encodeURIComponent(p.slug)}">
    <div class="product-cover">${cover}<span class="tag">${esc(TYPE_LABEL[p.type])}</span>${p.available ? "" : `<span class="tag off" style="left:auto;right:14px">Unavailable</span>`}</div>
    <div class="product-body"><h3>${esc(p.name)}</h3>${p.summary ? `<p>${esc(p.summary)}</p>` : ""}
      <div class="product-foot">${priceHtml(p)}<span class="more" aria-hidden="true">${icon("arrow", "arrow")}</span></div></div></a>`;
};

let catalog;
try {
  catalog = await api("/api/catalog");
} catch (err) {
  grid.innerHTML = "";
  empty.hidden = false;
  empty.innerHTML = notice("bad", `${esc(err.message)} <a href="/services">Try again</a>.`);
}

function render() {
  if (!catalog) return;
  const cats = catalog.categories.filter((c) => c.count > 0);
  const types = [...new Set(catalog.products.map((p) => p.type))];
  const chip = (label, key, val) => {
    const on = key === "all" ? !state.category && !state.type : state[key] === val;
    return `<button type="button" class="chip${on ? " on" : ""}" data-${key}="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;
  };
  chips.innerHTML = [
    chip("All", "all", ""),
    ...cats.map((c) => chip(c.name, "category", c.slug)),
    ...(cats.length ? (TYPE_LABEL[state.type] ? [chip(TYPE_LABEL[state.type], "type", state.type)] : []) : types.map((t) => chip(TYPE_LABEL[t], "type", t))),
  ].join("");
  const s = state.search.trim().toLowerCase();
  const list = catalog.products.filter((p) =>
    (!state.category || p.category?.slug === state.category) &&
    (!state.type || p.type === state.type) &&
    (!s || [p.name, p.summary, p.category?.name, TYPE_LABEL[p.type]].join(" ").toLowerCase().includes(s)));
  grid.innerHTML = list.map(card).join("");
  empty.hidden = list.length > 0;
  if (!list.length) {
    empty.innerHTML = catalog.products.length
      ? `<div class="empty"><span class="icon-tile">${icon("search")}</span><h3>Nothing matches that</h3><p>Try another word or category, or <a href="/request">ask for a custom package</a>.</p><button class="btn btn-ghost btn-sm" type="button" id="reset">Show everything</button></div>`
      : `<div class="empty"><span class="icon-tile">${icon("music")}</span><h3>New services are on the way</h3><p>Our packages are being finalised. In the meantime, <a href="/request">send us a brief</a> or <a href="/contact">get in touch</a>.</p></div>`;
    document.getElementById("reset")?.addEventListener("click", () => { state = { category: "", type: "", search: "" }; q.value = ""; sync(); });
  }
  revealOnScroll(grid);
}

function sync() {
  const u = new URL(location.href);
  for (const [k, v] of [["category", state.category], ["type", state.type], ["q", state.search.trim()]]) v ? u.searchParams.set(k, v) : u.searchParams.delete(k);
  history.replaceState(null, "", u);
  render();
}

chips.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if ("all" in b.dataset) state = { ...state, category: "", type: "" };
  else if ("category" in b.dataset) state = { ...state, category: b.dataset.category, type: "" };
  else if ("type" in b.dataset) state = { ...state, type: b.dataset.type, category: "" };
  sync();
});
let t;
q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { state.search = q.value; sync(); }, 150); });

render();
