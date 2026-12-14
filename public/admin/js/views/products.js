// Products: list with quick toggles, the full editor (packages, files, brief questions, FAQs) and categories.
import { priceInfo } from "/assets/js/app.js";
import { checkLocal, put } from "/assets/js/uploader.js";
import {
  api, post, esc, naira, icon, head, loading, failed, pill, table, bindRows, dialog, confirmDialog, field, selectField, toggle, linesOf,
  koboToNaira, toast, errMessage, busy, reportError, clearErrors, go, state, fmtSize, uploadImage, TYPE_LABEL,
} from "../core.js";

const STATUS = { available: "On sale", unavailable: "Unavailable", hidden: "Hidden" };
const STATUS_TONE = { available: "ok", unavailable: "warn", hidden: "navy" };
const TYPE_INFO = {
  service: ["megaphone", "Service", "Marketing or promotion work you deliver: campaigns, playlist pitching, content. Customers answer your brief questions at checkout."],
  distribution: ["disc", "Distribution", "Release distribution. Customers fill in the release form, upload audio and artwork, then pay."],
  digital: ["download", "Digital product", "A file customers download after paying: templates, guides, sample packs."],
  custom: ["spark", "Custom package", "No fixed price. Customers send a brief; you reply with a quote they can pay online."],
};
const INTAKE_TYPES = [["text", "Short answer"], ["textarea", "Long answer"], ["url", "Link"], ["email", "Email address"], ["number", "Number"], ["date", "Date"], ["select", "Choose from a list"]];

// ---------------------------------------------------------------- list
export async function list(el, { query }) {
  const archived = query.view === "archived";
  el.innerHTML = `${head({ title: "Products", sub: "Everything customers can buy. Changes show on the website straight away.", actions: `<a class="btn btn-ghost btn-sm" href="#/categories">${icon("list")}Categories</a><a class="btn btn-primary btn-sm" href="#/products/new">${icon("plus")}New product</a>` })}
    <nav class="tabs" aria-label="Product lists"><a href="#/products" ${archived ? "" : 'aria-current="page"'}>Products</a><a href="#/products?view=archived" ${archived ? 'aria-current="page"' : ""}>Archived</a></nav><div data-list>${loading()}</div>`;
  const box = el.querySelector("[data-list]");
  const load = async () => {
    let d;
    try { d = await api(`/api/admin/catalog${archived ? "?archived=1" : ""}`); } catch (err) { return failed(box, err, load); }
    if (!d.products.length) {
      box.innerHTML = archived ? `<div class="empty"><span class="icon-tile">${icon("archive")}</span><h3>Nothing archived</h3><p>Archived products are hidden from the site but keep their order history.</p></div>`
        : `<div class="empty"><span class="icon-tile">${icon("tag")}</span><h3>No products yet</h3><p>Add your first service, distribution package or download.</p><a class="btn btn-primary btn-sm" href="#/products/new">${icon("plus")}New product</a></div>`;
      return;
    }
    const ids = d.products.map((p) => p.id);
    const isOwner = state.user.role === "owner";
    box.innerHTML = `<div class="a-table-wrap">${table([
      { label: "Product", cell: (p) => `<div class="with-thumb">${p.image?.url ? `<img class="thumb" src="${esc(p.image.url)}" alt="">` : `<span class="thumb">${icon(p.category?.icon || "tag")}</span>`}<div><div class="main"><a href="#/products/${p.id}">${esc(p.name)}</a></div><div class="sub">${esc(p.type_label)}${p.category ? ` · ${esc(p.category.name)}` : ""}${p.package_count ? ` · ${p.package_count} package${p.package_count === 1 ? "" : "s"}` : ""}</div></div></div>` },
      { label: "Price", cell: (p) => { const i = priceInfo(p); return i.kobo === null ? `<span class="sub">${esc(i.label || "No price")}</span>` : `<span class="num">${i.from ? "From " : ""}${naira(i.kobo)}</span>${i.was ? ` <s class="sub">${naira(i.was)}</s>` : ""}`; } },
      ...(archived ? [] : [
        { label: "Availability", cell: (p) => `<select class="select select-sm" data-state="${p.id}" aria-label="Availability of ${esc(p.name)}">${Object.entries(STATUS).map(([v, l]) => `<option value="${v}"${p.status === v ? " selected" : ""}>${l}</option>`).join("")}</select>` },
        { label: "Featured", cell: (p) => `<label class="switch"><input type="checkbox" data-featured="${p.id}"${p.featured ? " checked" : ""} aria-label="Feature ${esc(p.name)} on the home page"><span class="sw-track" aria-hidden="true"></span></label>` },
      ]),
      { label: "Paid orders", cls: "right", cell: (p) => `<span class="num">${p.paid_orders}</span>` },
      { label: "", cls: "actions", cell: (p, i = ids.indexOf(p.id)) => archived
        ? `<button class="btn btn-ghost btn-sm" type="button" data-restore="${p.id}">Restore</button>${isOwner && !p.paid_orders ? ` <button class="icon-btn-sm danger" type="button" data-delete="${p.id}" aria-label="Delete ${esc(p.name)}">${icon("trash")}</button>` : ""}`
        : `<button class="icon-btn-sm" type="button" data-move="${p.id}:-1" aria-label="Move ${esc(p.name)} up"${i === 0 ? " disabled" : ""}>${icon("up")}</button> <button class="icon-btn-sm" type="button" data-move="${p.id}:1" aria-label="Move ${esc(p.name)} down"${i === ids.length - 1 ? " disabled" : ""}>${icon("down")}</button> <a class="icon-btn-sm" href="#/products/${p.id}" aria-label="Edit ${esc(p.name)}">${icon("pen")}</a> <button class="icon-btn-sm" type="button" data-archive="${p.id}" aria-label="Archive ${esc(p.name)}">${icon("archive")}</button>` },
    ], d.products, (p) => `#/products/${p.id}`)}</div><p class="small muted" style="margin-top:12px">"Hidden" products can still be bought from a direct link; "Unavailable" ones show on the site but can't be bought. Featured products appear on the home page.</p>`;
    bindRows(box);
    const name = (id) => d.products.find((p) => p.id === Number(id))?.name || "Product";
    box.querySelectorAll("[data-state]").forEach((s) => s.addEventListener("change", async () => {
      try { await post(`/api/admin/products/${s.dataset.state}/state`, { status: s.value }); toast(`${name(s.dataset.state)}: ${STATUS[s.value]}.`, "ok"); }
      catch (err) { toast(errMessage(err), "bad"); load(); }
    }));
    box.querySelectorAll("[data-featured]").forEach((c) => c.addEventListener("change", async () => {
      try { await post(`/api/admin/products/${c.dataset.featured}/state`, { featured: c.checked }); toast(c.checked ? "Featured on the home page." : "No longer featured.", "ok"); }
      catch (err) { toast(errMessage(err), "bad"); load(); }
    }));
    box.addEventListener("click", async (e) => {
      const mv = e.target.closest("[data-move]"), ar = e.target.closest("[data-archive]"), rs = e.target.closest("[data-restore]"), del = e.target.closest("[data-delete]");
      try {
        if (mv) {
          const [id, dir] = mv.dataset.move.split(":").map(Number);
          const order = ids.slice(); const i = order.indexOf(id); const j = i + dir;
          [order[i], order[j]] = [order[j], order[i]];
          await post("/api/admin/reorder", { table: "products", ids: order }); load();
        } else if (ar) {
          if (!(await confirmDialog(`Archive ${esc(name(ar.dataset.archive))}?`, "It disappears from the website. Its orders and history stay, and you can restore it any time.", "Archive"))) return;
          await post(`/api/admin/products/${ar.dataset.archive}/state`, { archived: true }); toast("Archived.", "ok"); load();
        } else if (rs) {
          await post(`/api/admin/products/${rs.dataset.restore}/state`, { archived: false, status: "hidden" }); toast("Restored as Hidden. Set it to On sale when you're ready.", "ok"); load();
        } else if (del) {
          if (!(await confirmDialog(`Delete ${esc(name(del.dataset.delete))} for good?`, "This can't be undone. Only products nobody has ordered can be deleted.", "Delete", "danger"))) return;
          await api(`/api/admin/products/${del.dataset.delete}`, { method: "DELETE" }); toast("Deleted.", "ok"); load();
        }
      } catch (err) { toast(errMessage(err), "bad"); }
    });
  };
  await load();
}

// ---------------------------------------------------------------- create / edit
export async function create(el, { query }) {
  if (!TYPE_INFO[query.type]) {
    el.innerHTML = `${head({ title: "New product", back: { href: "#/products", label: "Products" }, sub: "What kind of product is it? This decides what customers fill in and how it's delivered, and can't be changed later." })}
      <div class="type-pick">${Object.entries(TYPE_INFO).map(([t, [ic, label, text]]) => `<a href="#/products/new?type=${t}"><span class="icon-tile">${icon(ic)}</span><strong>${esc(label)}</strong><span>${esc(text)}</span></a>`).join("")}</div>`;
    return;
  }
  const catalog = await api("/api/admin/catalog");
  editor(el, { type: query.type, status: "hidden", packages: [], features: [], deliverables: [], requirements: [], faqs: [], intake_fields: [], assets: [] }, catalog);
}

export async function edit(el, { params }) {
  el.innerHTML = loading();
  try {
    const [p, catalog] = await Promise.all([api(`/api/admin/products/${Number(params[0])}`), api("/api/admin/catalog")]);
    editor(el, p, catalog);
  } catch (err) { failed(el, err, () => edit(el, { params })); }
}

const pkgHtml = (k, type) => `<div class="rep-item" data-pkg data-id="${k.id || ""}">
  <div class="rep-head"><strong data-pkg-title>${esc(k.name || "New package")}</strong><div class="btn-row"><button class="icon-btn-sm" type="button" data-up aria-label="Move up">${icon("up")}</button><button class="icon-btn-sm" type="button" data-down aria-label="Move down">${icon("down")}</button><button class="icon-btn-sm danger" type="button" data-remove aria-label="Remove package">${icon("trash")}</button></div></div>
  <div class="form-grid">
    ${field({ name: "p_name", label: "Package name", value: k.name || "" })}
    ${field({ name: "p_delivery", label: "Delivery time", value: k.delivery_period || "", opt: true, attrs: 'placeholder="e.g. 7–10 days"' })}
    ${field({ name: "p_price", label: "Price (₦)", value: koboToNaira(k.price_kobo), attrs: 'inputmode="decimal"' })}
    ${field({ name: "p_sale", label: "Sale price (₦)", value: koboToNaira(k.sale_price_kobo), opt: true, attrs: 'inputmode="decimal"' })}
    ${type === "distribution" ? field({ name: "p_tracks", label: "Tracks allowed", value: k.max_tracks ?? "", type: "number", opt: true, attrs: 'min="1" max="50"', hint: "Singles are 1–3 tracks, EPs 2–8, albums more." }) : ""}
    ${field({ name: "p_desc", label: "Short description", value: k.description || "", type: "textarea", cls: "short", opt: true, full: true })}
    ${field({ name: "p_features", label: "What's included", value: linesOf(k.features), type: "textarea", cls: "short", opt: true, full: true, hint: "One per line. Shown as a checklist on the package card." })}
    <div class="full">${toggle({ name: "p_active", label: "Offer this package", checked: k.active !== false })}</div>
  </div></div>`;
const faqHtml = (f) => `<div class="rep-item" data-faq><div class="rep-head"><strong>Question</strong><button class="icon-btn-sm danger" type="button" data-remove aria-label="Remove question">${icon("trash")}</button></div><div class="form-grid">${field({ name: "f_q", label: "Question", value: f.q || "", full: true })}${field({ name: "f_a", label: "Answer", value: f.a || "", type: "textarea", cls: "short", full: true })}</div></div>`;
const intakeHtml = (q) => `<div class="rep-item" data-intake data-key="${esc(q.key || "")}"><div class="rep-head"><strong>Brief question</strong><div class="btn-row"><button class="icon-btn-sm" type="button" data-up aria-label="Move up">${icon("up")}</button><button class="icon-btn-sm" type="button" data-down aria-label="Move down">${icon("down")}</button><button class="icon-btn-sm danger" type="button" data-remove aria-label="Remove question">${icon("trash")}</button></div></div>
  <div class="form-grid">${field({ name: "q_label", label: "Question", value: q.label || "", full: true })}${selectField({ name: "q_type", label: "Answer type", options: INTAKE_TYPES, value: q.type || "text" })}<div class="field" style="align-content:end">${toggle({ name: "q_required", label: "Required", checked: !!q.required })}</div>
  ${field({ name: "q_help", label: "Help text", value: q.help || "", opt: true, full: true })}<div class="full" data-opts${q.type === "select" ? "" : " hidden"}>${field({ name: "q_options", label: "Choices", value: linesOf(q.options), type: "textarea", cls: "short", hint: "One per line. At least two." })}</div></div></div>`;
const assetHtml = (a) => `<div class="rep-item" data-asset data-file="${esc(a.public_id || a.file || "")}" data-file-id="${a.file_id || ""}"><div class="rep-head"><strong>${icon("file")} ${esc(a.name || "File")}</strong><span class="small muted">${a.size ? fmtSize(a.size) : ""}</span><button class="icon-btn-sm danger" type="button" data-remove aria-label="Remove file">${icon("trash")}</button></div>${field({ name: "a_label", label: "Name customers see", value: a.label || "", opt: true })}</div>`;

function editor(el, p, catalog) {
  const isNew = !p.id;
  const type = p.type;
  const [ic, typeLabel] = TYPE_INFO[type];
  const catOptions = [["", "No category"], ...catalog.categories.map((c) => [c.id, c.active ? c.name : `${c.name} (switched off)`])];
  let imageId = p.image_id || null;
  const fileRules = catalog.upload_rules?.product_file;

  el.innerHTML = `${head({
    title: isNew ? `New ${typeLabel.toLowerCase()}` : p.name, back: { href: "#/products", label: "Products" },
    sub: `${icon(ic, "inline")} ${esc(typeLabel)}${p.paid_orders ? ` · ${p.paid_orders} paid order${p.paid_orders === 1 ? "" : "s"}` : ""}`,
    actions: !isNew && p.slug ? `<a class="btn btn-ghost btn-sm" href="/services/${esc(p.slug)}" target="_blank" rel="noopener">${icon("ext")}View on site</a>` : "",
  })}
  <form class="a-form" novalidate data-editor>
    <fieldset><legend>Basics</legend><div class="form-grid">
      ${field({ name: "name", label: "Name", value: p.name || "", full: true })}
      ${selectField({ name: "category_id", label: "Category", options: catOptions, value: p.category_id || "" })}
      ${selectField({ name: "status", label: "Availability", options: Object.entries(STATUS), value: p.status || "hidden", hint: "Start as Hidden while you set it up." })}
      ${field({ name: "summary", label: "One-line summary", value: p.summary || "", full: true, hint: "Shown on product cards. Up to 240 characters." })}
      ${field({ name: "description", label: "Full description", value: p.description || "", type: "textarea", cls: "tall", full: true })}
      ${!isNew ? field({ name: "slug", label: "Web address", value: p.slug || "", hint: `kontentsensei.com/services/<strong>${esc(p.slug)}</strong>. Changing it breaks old links.`, opt: true }) : ""}
      <div class="field" style="align-content:end">${toggle({ name: "featured", label: "Feature on the home page", checked: !!p.featured })}</div>
    </div></fieldset>

    <fieldset><legend>Image</legend><p class="hint-top">Optional. A square or 4:3 image works best. JPG, PNG or WebP, up to 3 MB.</p>
      <div class="img-pick"><div class="preview" data-img-preview>${p.image?.url ? `<img src="${esc(p.image.url)}" alt="">` : icon("image")}</div>
      <div class="btn-row"><label class="btn btn-ghost btn-sm">${icon("upload")}<span>${p.image?.url ? "Replace image" : "Upload image"}</span><input class="file-input" type="file" accept="image/jpeg,image/png,image/webp" data-img-input></label><button class="btn-link danger" type="button" data-img-remove${p.image?.url ? "" : " hidden"}>Remove image</button></div>
      <div class="field" style="flex-basis:100%"><span data-field="image_id"></span></div></div></fieldset>

    ${type === "custom" ? `<fieldset><legend>Pricing</legend><p class="muted" style="margin:0">Custom packages have no fixed price. Customers send a brief from this page and you reply with a quote from <a href="#/requests">Custom requests</a>; they pay the quote online.</p></fieldset>` : `
    <fieldset><legend>Price</legend><p class="hint-top">${type === "distribution" ? "Distribution is usually sold as packages (Single, EP, Album). Leave the price empty if you only use packages." : "Set one price, or leave it empty and add packages below."}</p><div class="form-grid">
      ${field({ name: "price", label: "Price (₦)", value: koboToNaira(p.price_kobo), opt: true, attrs: 'inputmode="decimal" placeholder="e.g. 25000"' })}
      ${field({ name: "sale_price", label: "Sale price (₦)", value: koboToNaira(p.sale_price_kobo), opt: true, attrs: 'inputmode="decimal"', hint: "Must be lower than the price. Shown with the old price crossed out." })}
      ${field({ name: "delivery_period", label: "Delivery time", value: p.delivery_period || "", opt: true, attrs: 'placeholder="e.g. 5 working days"' })}
      ${type === "distribution" ? field({ name: "max_tracks", label: "Tracks allowed", value: p.max_tracks ?? "", type: "number", opt: true, attrs: 'min="1" max="50"', hint: "Used when there are no packages." }) : ""}
      ${["digital", "service"].includes(type) ? `<div class="field full">${toggle({ name: "allow_quantity", label: "Let customers buy more than one", checked: !!p.allow_quantity })}</div>${field({ name: "max_quantity", label: "Most per order", value: p.allow_quantity ? p.max_quantity : "", type: "number", opt: true, attrs: 'min="2" max="100"' })}` : ""}
    </div></fieldset>
    <fieldset><legend>Packages</legend><p class="hint-top">Optional tiers customers choose between, each with its own price.</p><div class="field"><span data-field="packages" tabindex="-1"></span></div>
      <div class="rep" data-pkgs>${(p.packages || []).map((k) => pkgHtml(k, type)).join("")}</div><div style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-add-pkg>${icon("plus")}Add a package</button></div></fieldset>`}

    <fieldset><legend>Details</legend><div class="form-grid">
      ${field({ name: "features", label: "Highlights", value: linesOf(p.features), type: "textarea", full: true, opt: true, hint: "One per line. The main selling points." })}
      ${field({ name: "deliverables", label: "What the customer receives", value: linesOf(p.deliverables), type: "textarea", full: true, opt: true, hint: "One per line." })}
      ${field({ name: "requirements", label: "What you need from the customer", value: linesOf(p.requirements), type: "textarea", full: true, opt: true, hint: "One per line." })}
    </div></fieldset>

    ${type === "service" ? `<fieldset><legend>Brief questions</legend><p class="hint-top">Customers answer these at checkout, so you have what you need to start. Their name, email and phone are always asked.</p><div class="field"><span data-field="intake_fields" tabindex="-1"></span></div>
      <div class="rep" data-intakes>${(p.intake_fields || []).map(intakeHtml).join("")}</div><div style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-add-intake>${icon("plus")}Add a question</button></div></fieldset>` : ""}

    ${type === "digital" ? `<fieldset><legend>Files to deliver</legend><p class="hint-top">Customers get secure download links once their payment is verified. ${fileRules ? `Allowed: ${esc(fileRules.extensions.join(", ").toUpperCase())}, up to ${Math.round(fileRules.max_bytes / 1048576)} MB each.` : ""}</p>
      ${catalog.storage ? "" : `<div class="notice warn">${icon("alert")}<div>File storage isn't connected yet, so files can't be uploaded. Connect Vercel Blob (see the deployment guide).</div></div>`}
      <div class="field"><span data-field="assets" tabindex="-1"></span></div><div class="rep" data-assets>${(p.assets || []).map(assetHtml).join("")}</div>
      <div style="margin-top:12px" class="btn-row"><label class="btn btn-ghost btn-sm"${catalog.storage ? "" : ' aria-disabled="true" style="opacity:.5;pointer-events:none"'}>${icon("upload")}Upload a file<input class="file-input" type="file" data-asset-input multiple></label><span class="small muted" data-asset-progress></span></div>
      <div class="gap-top">${field({ name: "delivery_note", label: "Download instructions", value: p.delivery_note || "", type: "textarea", cls: "short", opt: true, hint: "Shown with the download links, e.g. how to open the files." })}</div></fieldset>` : ""}

    <fieldset><legend>Questions and answers</legend><p class="hint-top">Optional. Shown on the product page.</p><div class="field"><span data-field="faqs" tabindex="-1"></span></div>
      <div class="rep" data-faqs>${(p.faqs || []).map(faqHtml).join("")}</div><div style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-add-faq>${icon("plus")}Add a question</button></div></fieldset>

    <div class="save-bar"><span class="msg" data-save-msg>${isNew ? "Not saved yet." : "Changes go live on the website when you save."}</span><div class="btn-row">${isNew ? `<a class="btn btn-ghost btn-sm" href="#/products">Cancel</a>` : ""}<button class="btn btn-primary" type="submit">${isNew ? "Create product" : "Save changes"}</button></div></div>
  </form>`;

  const form = el.querySelector("[data-editor]");
  const $ = (s) => form.querySelector(s);
  let dirty = false;
  form.addEventListener("input", () => { dirty = true; $("[data-save-msg]").textContent = "Unsaved changes."; });

  // image
  $("[data-img-input]").addEventListener("change", async (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    const prev = $("[data-img-preview]");
    prev.innerHTML = `<span class="spinner" aria-hidden="true"></span>`;
    try {
      const img = await uploadImage(file);
      imageId = img.id; dirty = true;
      prev.innerHTML = `<img src="${esc(img.url)}" alt="">`;
      $("[data-img-remove]").hidden = false;
      $("[data-save-msg]").textContent = "Image uploaded. Save to use it.";
    } catch (err) { prev.innerHTML = icon("image"); toast(errMessage(err), "bad"); }
  });
  $("[data-img-remove]").addEventListener("click", (e) => { imageId = null; dirty = true; $("[data-img-preview]").innerHTML = icon("image"); e.currentTarget.hidden = true; $("[data-save-msg]").textContent = "Unsaved changes."; });

  // repeaters
  form.addEventListener("click", (e) => {
    const item = e.target.closest(".rep-item");
    if (e.target.closest("[data-remove]") && item) { item.remove(); dirty = true; return; }
    if (e.target.closest("[data-up]") && item?.previousElementSibling) { item.parentElement.insertBefore(item, item.previousElementSibling); dirty = true; return; }
    if (e.target.closest("[data-down]") && item?.nextElementSibling) { item.parentElement.insertBefore(item.nextElementSibling, item); dirty = true; return; }
    const add = (sel, html) => { const box = $(sel); box.insertAdjacentHTML("beforeend", html); box.lastElementChild.querySelector("input, textarea")?.focus(); dirty = true; };
    if (e.target.closest("[data-add-pkg]")) add("[data-pkgs]", pkgHtml({}, type));
    if (e.target.closest("[data-add-faq]")) add("[data-faqs]", faqHtml({}));
    if (e.target.closest("[data-add-intake]")) add("[data-intakes]", intakeHtml({}));
  });
  form.addEventListener("input", (e) => { if (e.target.name === "p_name") e.target.closest("[data-pkg]").querySelector("[data-pkg-title]").textContent = e.target.value || "New package"; });
  form.addEventListener("change", (e) => { if (e.target.name === "q_type") e.target.closest("[data-intake]").querySelector("[data-opts]").hidden = e.target.value !== "select"; });

  // digital files
  const assetInput = $("[data-asset-input]");
  let uploading = 0;
  assetInput?.addEventListener("change", async () => {
    const files = [...assetInput.files]; assetInput.value = "";
    const prog = $("[data-asset-progress]");
    for (const file of files) {
      const problem = checkLocal(file, "product_file", catalog.upload_rules);
      if (problem) { toast(`${file.name}: ${problem}`, "bad"); continue; }
      uploading++;
      try {
        const start = await post("/api/admin/uploads", { name: file.name, size: file.size, type: file.type });
        await put(start.upload, file, start.file.mime, (f) => { prog.textContent = `Uploading ${file.name}… ${Math.round(f * 100)}%`; });
        const done = await post(`/api/admin/uploads/${encodeURIComponent(start.file.id)}/complete`);
        $("[data-assets]").insertAdjacentHTML("beforeend", assetHtml({ public_id: done.file.id, name: done.file.name || file.name, size: done.file.size || file.size, label: file.name.replace(/\.[^.]+$/, "") }));
        dirty = true; prog.textContent = `${file.name} uploaded. Save to attach it.`;
      } catch (err) { prog.textContent = ""; toast(`${file.name}: ${errMessage(err)}`, "bad"); }
      finally { uploading--; }
    }
  });

  window.onbeforeunload = () => (dirty ? true : undefined);
  const stopGuard = () => { window.onbeforeunload = null; window.removeEventListener("hashchange", stopGuard); };
  window.addEventListener("hashchange", stopGuard);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    if (uploading) return toast("Wait for the upload to finish.", "bad");
    const v = (n) => form.elements[n]?.value ?? "";
    const body = {
      type, name: v("name"), category_id: v("category_id") || null, status: v("status"), summary: v("summary"), description: v("description"),
      featured: form.elements.featured.checked, image_id: imageId,
      features: v("features"), deliverables: v("deliverables"), requirements: v("requirements"),
      faqs: [...form.querySelectorAll("[data-faq]")].map((f) => ({ q: f.querySelector('[name="f_q"]').value, a: f.querySelector('[name="f_a"]').value })),
    };
    if (!isNew) body.slug = v("slug");
    if (type !== "custom") {
      Object.assign(body, { price: v("price"), sale_price: v("sale_price"), delivery_period: v("delivery_period"), max_tracks: v("max_tracks") });
      body.packages = [...form.querySelectorAll("[data-pkg]")].map((k) => ({
        id: k.dataset.id ? Number(k.dataset.id) : null, name: k.querySelector('[name="p_name"]').value, price: k.querySelector('[name="p_price"]').value,
        sale_price: k.querySelector('[name="p_sale"]').value, delivery_period: k.querySelector('[name="p_delivery"]').value,
        max_tracks: k.querySelector('[name="p_tracks"]')?.value ?? null, description: k.querySelector('[name="p_desc"]').value,
        features: k.querySelector('[name="p_features"]').value, active: k.querySelector('[name="p_active"]').checked,
      }));
      if (form.elements.allow_quantity) { body.allow_quantity = form.elements.allow_quantity.checked; body.max_quantity = v("max_quantity"); }
    }
    if (type === "service") body.intake_fields = [...form.querySelectorAll("[data-intake]")].map((q) => ({ key: q.dataset.key || undefined, label: q.querySelector('[name="q_label"]').value, type: q.querySelector('[name="q_type"]').value, required: q.querySelector('[name="q_required"]').checked, help: q.querySelector('[name="q_help"]').value, options: q.querySelector('[name="q_options"]').value.split("\n") }));
    if (type === "digital") { body.assets = [...form.querySelectorAll("[data-asset]")].map((a) => ({ file: a.dataset.file, file_id: a.dataset.fileId ? Number(a.dataset.fileId) : undefined, label: a.querySelector('[name="a_label"]').value })); body.delivery_note = v("delivery_note"); }
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try {
      const saved = isNew ? await post("/api/admin/products", body) : await api(`/api/admin/products/${p.id}`, { method: "PUT", body });
      dirty = false; stopGuard();
      toast(isNew ? "Product created." : "Saved. The website is up to date.", "ok");
      if (isNew) go(`/products/${saved.id}`); else editor(el, saved, catalog);
    } catch (err) { busy(btn, false); reportError(form, err); }
  });
}

// ---------------------------------------------------------------- categories
export async function categories(el) {
  el.innerHTML = `${head({ title: "Categories", back: { href: "#/products", label: "Products" }, sub: "Group products on the services page. Switched-off categories are hidden from customers.", actions: `<button class="btn btn-primary btn-sm" type="button" data-new>${icon("plus")}New category</button>` })}<div data-list>${loading()}</div>`;
  const box = el.querySelector("[data-list]");
  let icons = [];
  const form = (c = {}) => `${field({ name: "name", label: "Name", value: c.name || "" })}${field({ name: "description", label: "Short description", value: c.description || "", type: "textarea", cls: "short", opt: true })}
    <div class="field"><span class="label">Icon</span><div class="chips-inline" role="radiogroup" aria-label="Icon">${icons.map((i) => `<label class="choice" style="padding:10px 12px 10px 40px;min-height:44px;flex-direction:row;align-items:center"><input type="radio" name="icon" value="${i}"${(c.icon || "spark") === i ? " checked" : ""} style="top:12px;left:12px">${icon(i)}<span class="sr-only">${i}</span></label>`).join("")}</div></div>
    ${toggle({ name: "active", label: "Show this category on the site", checked: c.active !== false })}`;
  const load = async () => {
    let d;
    try { d = await api("/api/admin/catalog"); } catch (err) { return failed(box, err, load); }
    icons = d.icons;
    const cats = d.categories;
    const isOwner = state.user.role === "owner";
    box.innerHTML = cats.length ? `<div class="a-table-wrap">${table([
      { label: "Category", cell: (c) => `<div class="with-thumb"><span class="thumb">${icon(c.icon)}</span><div><div class="main">${esc(c.name)}</div><div class="sub">${esc(c.description || "")}</div></div></div>` },
      { label: "Products", cls: "right", cell: (c) => `<span class="num">${c.product_count}</span>` },
      { label: "On the site", cell: (c) => pill(c.active ? "Shown" : "Switched off", c.active ? "ok" : "navy") },
      { label: "", cls: "actions", cell: (c) => { const i = cats.indexOf(c); return `<button class="icon-btn-sm" type="button" data-move="${c.id}:-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>${icon("up")}</button> <button class="icon-btn-sm" type="button" data-move="${c.id}:1" aria-label="Move down"${i === cats.length - 1 ? " disabled" : ""}>${icon("down")}</button> <button class="icon-btn-sm" type="button" data-edit="${c.id}" aria-label="Edit ${esc(c.name)}">${icon("pen")}</button>${isOwner ? ` <button class="icon-btn-sm danger" type="button" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">${icon("trash")}</button>` : ""}`; } },
    ], cats)}</div>` : `<div class="empty"><span class="icon-tile">${icon("list")}</span><h3>No categories</h3><p>Categories are optional. Products without one still show on the services page.</p></div>`;
    box.onclick = async (e) => {
      const mv = e.target.closest("[data-move]"), ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
      try {
        if (mv) {
          const [id, dir] = mv.dataset.move.split(":").map(Number);
          const ids = cats.map((c) => c.id); const i = ids.indexOf(id);
          [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
          await post("/api/admin/reorder", { table: "categories", ids }); load();
        } else if (ed) {
          const c = cats.find((x) => x.id === Number(ed.dataset.edit));
          if (await dialog({ title: `Edit ${c.name}`, body: form(c), onSubmit: (f, data) => api(`/api/admin/categories/${c.id}`, { method: "PUT", body: data }) })) { toast("Category saved.", "ok"); load(); }
        } else if (del) {
          const c = cats.find((x) => x.id === Number(del.dataset.del));
          if (!(await confirmDialog(`Delete ${esc(c.name)}?`, "Only empty categories can be deleted. You can switch a category off instead.", "Delete", "danger"))) return;
          await api(`/api/admin/categories/${c.id}`, { method: "DELETE" }); toast("Category deleted.", "ok"); load();
        }
      } catch (err) { toast(errMessage(err), "bad"); }
    };
  };
  el.querySelector("[data-new]").addEventListener("click", async () => {
    if (!icons.length) return;
    if (await dialog({ title: "New category", body: form(), submit: "Create category", onSubmit: (f, data) => post("/api/admin/categories", data) })) { toast("Category created.", "ok"); load(); }
  });
  await load();
}


