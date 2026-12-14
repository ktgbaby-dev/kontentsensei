// Categories, products and packages: owner editing, public listing and price calculation.
import { getDb } from "./db.js";
import { HttpError, bad, int, notFound, str } from "./http.js";
import { MAX_KOBO, nairaToKobo, validKobo } from "./money.js";
import { mediaUrl } from "./media.js";
import { longText, slugify, stringList } from "./util.js";

export const PRODUCT_TYPES = ["digital", "service", "distribution", "custom"];
export const TYPE_LABELS = { digital: "Digital product", service: "Service", distribution: "Distribution", custom: "Custom package" };
export const ICONS = ["disc", "megaphone", "broadcast", "mic", "download", "sliders", "spark", "headphones", "chart", "video"];
const INTAKE_TYPES = ["text", "textarea", "url", "email", "number", "date", "select"];

// ---------------------------------------------------------------- pricing
// Returns everything the checkout and the order need, from the CURRENT catalogue (never from the browser).
export function priceFor(product, pkg, quantity = 1) {
  const regular = pkg ? pkg.price_kobo : product.price_kobo;
  const sale = pkg ? pkg.sale_price_kobo : product.sale_price_kobo;
  if (regular === null || regular === undefined) throw bad("not_priced", "This item doesn't have a price yet.");
  const unit = sale !== null && sale !== undefined && sale < regular ? sale : regular;
  const subtotal = regular * quantity;
  const total = unit * quantity;
  return { regular_unit_kobo: regular, unit_price_kobo: unit, quantity, subtotal_kobo: subtotal, discount_kobo: subtotal - total, total_kobo: total };
}

const minPrice = (product, packages) => {
  const active = packages.filter((p) => p.active && !p.archived);
  if (active.length) {
    const units = active.map((p) => (p.sale_price_kobo !== null && p.sale_price_kobo < p.price_kobo ? p.sale_price_kobo : p.price_kobo));
    const i = units.indexOf(Math.min(...units));
    return { from: active.length > 1, price_kobo: active[i].price_kobo, unit_kobo: units[i] };
  }
  if (product.price_kobo === null) return null;
  const unit = product.sale_price_kobo !== null && product.sale_price_kobo < product.price_kobo ? product.sale_price_kobo : product.price_kobo;
  return { from: false, price_kobo: product.price_kobo, unit_kobo: unit };
};

// ---------------------------------------------------------------- loading
async function loadPackages(q, productIds, { includeArchived = false } = {}) {
  if (!productIds.length) return new Map();
  const { rows } = await q(`SELECT * FROM product_packages WHERE product_id = ANY($1::bigint[]) ${includeArchived ? "" : "AND NOT archived"} ORDER BY sort, id`, [productIds]);
  const map = new Map();
  for (const r of rows) {
    const pk = { ...r, id: Number(r.id), product_id: Number(r.product_id) };
    if (!map.has(pk.product_id)) map.set(pk.product_id, []);
    map.get(pk.product_id).push(pk);
  }
  return map;
}

const PRODUCT_SELECT = `SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon, m.sha256 AS image_sha, m.width AS image_width, m.height AS image_height
  FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN media m ON m.id = p.image_id`;

function shapePublic(p, packages) {
  const pkgs = (packages || []).filter((x) => x.active && !x.archived);
  return {
    id: Number(p.id), slug: p.slug, type: p.type, type_label: TYPE_LABELS[p.type], name: p.name, summary: p.summary, description: p.description,
    category: p.category_id ? { id: Number(p.category_id), name: p.category_name, slug: p.category_slug, icon: p.category_icon } : null,
    image: p.image_id ? { url: mediaUrl(p.image_id, p.image_sha), width: p.image_width, height: p.image_height } : null,
    price_kobo: p.price_kobo, sale_price_kobo: p.sale_price_kobo, price: minPrice(p, pkgs),
    features: p.features, deliverables: p.deliverables, requirements: p.requirements, faqs: p.faqs,
    intake_fields: p.type === "service" ? p.intake_fields : [],
    delivery_period: p.delivery_period, allow_quantity: p.allow_quantity, max_quantity: p.max_quantity, max_tracks: p.max_tracks,
    available: p.status === "available", featured: p.featured,
    packages: pkgs.map((k) => ({ id: k.id, name: k.name, description: k.description, price_kobo: k.price_kobo, sale_price_kobo: k.sale_price_kobo, features: k.features, delivery_period: k.delivery_period, max_tracks: k.max_tracks })),
  };
}

export async function publicCatalog() {
  const { query } = await getDb();
  const { rows: cats } = await query(`SELECT id, name, slug, description, icon FROM categories WHERE active ORDER BY sort, id`);
  const { rows } = await query(`${PRODUCT_SELECT} WHERE NOT p.archived AND p.status <> 'hidden' AND (p.category_id IS NULL OR c.active) ORDER BY c.sort NULLS LAST, p.sort, p.id`);
  const pk = await loadPackages(query, rows.map((r) => Number(r.id)));
  const products = rows.map((p) => shapePublic(p, pk.get(Number(p.id))));
  return { categories: cats.map((c) => ({ ...c, id: Number(c.id), count: products.filter((p) => p.category?.id === Number(c.id)).length })), products };
}

export async function publicProduct(slug) {
  const { query } = await getDb();
  const { rows } = await query(`${PRODUCT_SELECT} WHERE p.slug = $1 AND NOT p.archived AND p.status <> 'hidden'`, [String(slug)]);
  if (!rows.length) throw notFound("We couldn't find that service.");
  const pk = await loadPackages(query, [Number(rows[0].id)]);
  const product = shapePublic(rows[0], pk.get(Number(rows[0].id)));
  if (product.type === "digital") {
    const { rows: assets } = await query(`SELECT a.label, f.original_name FROM product_assets a JOIN files f ON f.id = a.file_id AND f.status = 'stored' WHERE a.product_id = $1 ORDER BY a.sort, a.id`, [product.id]);
    product.files = assets.map((a) => a.label || a.original_name);
  }
  return product;
}

// For checkout and distribution: the product and chosen package as they are RIGHT NOW, or a clear error.
export async function purchasable(q, { productId, slug, packageId, quantity = 1, expectType = null }) {
  const { rows } = await q(`${PRODUCT_SELECT} WHERE ${productId ? "p.id = $1" : "p.slug = $1"} AND NOT p.archived`, [productId ? Number(productId) : String(slug || "")]);
  const p = rows[0];
  if (!p || p.status === "hidden") throw notFound("We couldn't find that service.");
  if (p.status !== "available") throw new HttpError(409, "unavailable", "Sorry, this service isn't available right now.");
  if (p.category_id && !(await q(`SELECT active FROM categories WHERE id = $1`, [p.category_id])).rows[0]?.active) throw new HttpError(409, "unavailable", "Sorry, this service isn't available right now.");
  if (p.type === "custom") throw bad("needs_quote", "This package is priced on request. Send a custom request instead.");
  if (expectType && p.type !== expectType) throw bad("wrong_type", expectType === "distribution" ? "Choose a distribution package." : "Use the distribution portal for distribution packages.");
  const packages = (await loadPackages(q, [Number(p.id)])).get(Number(p.id)) || [];
  const active = packages.filter((k) => k.active);
  let pkg = null;
  if (active.length) {
    pkg = active.find((k) => k.id === Number(packageId));
    if (!pkg) throw bad("choose_package", "Choose a package.", { field: "package_id" });
  } else if (packageId) {
    throw bad("choose_package", "That package is no longer available.", { field: "package_id" });
  }
  const qty = int(quantity);
  const maxQ = p.allow_quantity && p.type !== "distribution" ? p.max_quantity : 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > maxQ) throw bad("invalid_quantity", maxQ === 1 ? "Only one of this item can be bought at a time." : `Choose a quantity between 1 and ${maxQ}.`, { field: "quantity" });
  const price = priceFor(p, pkg, qty);
  if (price.total_kobo < 100) throw bad("not_priced", "This item can't be bought online yet.");
  return { product: { ...p, id: Number(p.id) }, pkg, price, maxTracks: (pkg?.max_tracks ?? p.max_tracks) || null };
}

// ---------------------------------------------------------------- owner: categories
function cleanCategory(b) {
  const name = str(b.name, 60);
  if (!name) throw bad("required", "Give the category a name.", { field: "name" });
  const icon = ICONS.includes(b.icon) ? b.icon : "spark";
  return { name, description: longText(b.description, 300), icon, active: b.active !== false };
}

async function uniqueSlug(q, table, base, exceptId = null) {
  let slug = slugify(base), n = 2;
  while ((await q(`SELECT 1 FROM ${table} WHERE slug = $1 AND ($2::bigint IS NULL OR id <> $2)`, [slug, exceptId])).rows.length) slug = `${slugify(base).slice(0, 64)}-${n++}`;
  return slug;
}

export async function listCategories() {
  const { query } = await getDb();
  const { rows } = await query(`SELECT c.*, (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND NOT p.archived) AS product_count FROM categories c ORDER BY sort, id`);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

export async function createCategory(b) {
  const c = cleanCategory(b);
  const db = await getDb();
  return db.tx(async (q) => {
    const slug = await uniqueSlug(q, "categories", b.slug || c.name);
    const { rows: s } = await q(`SELECT COALESCE(max(sort), 0) + 10 AS n FROM categories`);
    const { rows } = await q(`INSERT INTO categories (name, slug, description, icon, active, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [c.name, slug, c.description, c.icon, c.active, s[0].n]);
    return { ...rows[0], id: Number(rows[0].id) };
  });
}

export async function updateCategory(id, b) {
  const c = cleanCategory(b);
  const db = await getDb();
  return db.tx(async (q) => {
    const slug = b.slug ? await uniqueSlug(q, "categories", b.slug, id) : null;
    const { rows } = await q(`UPDATE categories SET name = $2, description = $3, icon = $4, active = $5, slug = COALESCE($6, slug), updated_at = now() WHERE id = $1 RETURNING *`, [id, c.name, c.description, c.icon, c.active, slug]);
    if (!rows.length) throw notFound("That category doesn't exist.");
    return { ...rows[0], id: Number(rows[0].id) };
  });
}

export async function deleteCategory(id) {
  const { query } = await getDb();
  const { rows } = await query(`SELECT count(*)::int AS n FROM products WHERE category_id = $1 AND NOT archived`, [id]);
  if (rows[0].n > 0) throw new HttpError(409, "category_in_use", `Move or archive the ${rows[0].n} product${rows[0].n === 1 ? "" : "s"} in this category first, or switch the category off instead.`);
  const r = await query(`DELETE FROM categories WHERE id = $1`, [id]);
  if (!r.rowCount) throw notFound("That category doesn't exist.");
}

export async function reorder(table, ids) {
  if (!["categories", "products"].includes(table) || !Array.isArray(ids) || ids.length > 500) throw bad("bad_order", "Send the new order as a list of ids.");
  const db = await getDb();
  await db.tx(async (q) => {
    for (let i = 0; i < ids.length; i++) await q(`UPDATE ${table} SET sort = $2, updated_at = now() WHERE id = $1`, [Number(ids[i]), (i + 1) * 10]);
  });
}

// ---------------------------------------------------------------- owner: products
const money = (v, field, { required = false } = {}) => {
  if (v === null || v === undefined || v === "") {
    if (required) throw bad("required", "Enter a price.", { field });
    return null;
  }
  const k = nairaToKobo(typeof v === "number" ? v : String(v));
  if (!validKobo(k) || k > MAX_KOBO) throw bad("invalid_price", "Enter a price in Naira, e.g. 25000.", { field });
  return k;
};

function cleanFaqs(v) {
  const arr = Array.isArray(v) ? v : [];
  if (arr.length > 20) throw bad("too_many", "Keep to 20 questions or fewer.", { field: "faqs" });
  return arr.map((f) => ({ q: str(f?.q, 200), a: longText(f?.a, 1500) })).filter((f) => f.q && f.a);
}

function cleanIntake(v) {
  const arr = Array.isArray(v) ? v : [];
  if (arr.length > 20) throw bad("too_many", "Keep the brief to 20 questions or fewer.", { field: "intake_fields" });
  const seen = new Set();
  return arr.map((f, i) => {
    const label = str(f?.label, 120);
    if (!label) throw bad("required", `Question ${i + 1} needs a label.`, { field: "intake_fields" });
    const type = INTAKE_TYPES.includes(f?.type) ? f.type : "text";
    let key = slugify(f?.key || label).replace(/-/g, "_").slice(0, 40);
    while (seen.has(key)) key = `${key}_${i + 1}`;
    seen.add(key);
    const options = type === "select" ? stringList(f?.options, { max: 20, maxLen: 80, field: "intake_fields" }) : [];
    if (type === "select" && options.length < 2) throw bad("required", `"${label}" needs at least two options.`, { field: "intake_fields" });
    return { key, label, type, required: !!f?.required, help: str(f?.help, 200), options };
  });
}

function cleanPackages(v, type) {
  const arr = Array.isArray(v) ? v : [];
  if (arr.length > 12) throw bad("too_many", "Keep to 12 packages or fewer.", { field: "packages" });
  return arr.map((k, i) => {
    const name = str(k?.name, 80);
    if (!name) throw bad("required", `Package ${i + 1} needs a name.`, { field: "packages" });
    const price = money(k?.price, "packages", { required: true });
    const sale = money(k?.sale_price, "packages");
    if (sale !== null && sale >= price) throw bad("invalid_price", `The sale price of "${name}" must be lower than its price.`, { field: "packages" });
    const tracks = type === "distribution" && k?.max_tracks !== undefined && k?.max_tracks !== null && k?.max_tracks !== "" ? int(k.max_tracks) : null;
    if (tracks !== null && (!Number.isInteger(tracks) || tracks < 1 || tracks > 50)) throw bad("invalid_number", `Tracks allowed for "${name}" must be between 1 and 50.`, { field: "packages" });
    return {
      id: k?.id ? Number(k.id) : null, name, description: longText(k?.description, 600), price_kobo: price, sale_price_kobo: sale,
      features: stringList(k?.features, { max: 20, field: "packages" }), delivery_period: str(k?.delivery_period, 80), max_tracks: tracks, active: k?.active !== false,
    };
  });
}

async function cleanProduct(q, b, existing = null) {
  const type = existing ? existing.type : b.type;
  if (!PRODUCT_TYPES.includes(type)) throw bad("required", "Choose what kind of product this is.", { field: "type" });
  const name = str(b.name, 120);
  if (!name) throw bad("required", "Give the product a name.", { field: "name" });
  let categoryId = b.category_id ? int(b.category_id) : null;
  if (categoryId !== null) {
    if (!Number.isInteger(categoryId) || !(await q(`SELECT 1 FROM categories WHERE id = $1`, [categoryId])).rows.length) throw bad("invalid_category", "That category doesn't exist.", { field: "category_id" });
  }
  let imageId = b.image_id ? int(b.image_id) : null;
  if (imageId !== null && (!Number.isInteger(imageId) || !(await q(`SELECT 1 FROM media WHERE id = $1`, [imageId])).rows.length)) throw bad("invalid_image", "That image no longer exists. Upload it again.", { field: "image_id" });
  const packages = type === "custom" ? [] : cleanPackages(b.packages, type);
  const price = type === "custom" ? null : money(b.price, "price");
  const sale = type === "custom" ? null : money(b.sale_price, "sale_price");
  if (type !== "custom" && price === null && !packages.some((k) => k.active)) throw bad("required", "Enter a price, or add at least one package.", { field: "price" });
  if (sale !== null && (price === null || sale >= price)) throw bad("invalid_price", "The sale price must be lower than the regular price.", { field: "sale_price" });
  const status = ["available", "unavailable", "hidden"].includes(b.status) ? b.status : "available";
  const allowQ = ["digital", "service"].includes(type) && !!b.allow_quantity;
  const maxQ = allowQ ? int(b.max_quantity) : 1;
  if (allowQ && (!Number.isInteger(maxQ) || maxQ < 2 || maxQ > 100)) throw bad("invalid_number", "Set the most someone can buy at once (2–100).", { field: "max_quantity" });
  const tracks = type === "distribution" && b.max_tracks !== undefined && b.max_tracks !== null && b.max_tracks !== "" ? int(b.max_tracks) : null;
  if (tracks !== null && (!Number.isInteger(tracks) || tracks < 1 || tracks > 50)) throw bad("invalid_number", "Tracks allowed must be between 1 and 50.", { field: "max_tracks" });
  return {
    type, name, category_id: categoryId, image_id: imageId, summary: str(b.summary, 240), description: longText(b.description, 8000),
    price_kobo: price, sale_price_kobo: sale,
    features: stringList(b.features, { field: "features" }), deliverables: stringList(b.deliverables, { field: "deliverables" }),
    requirements: stringList(b.requirements, { field: "requirements" }), faqs: cleanFaqs(b.faqs),
    intake_fields: type === "service" ? cleanIntake(b.intake_fields) : [],
    delivery_period: str(b.delivery_period, 80), delivery_note: type === "digital" ? longText(b.delivery_note, 4000) : "",
    allow_quantity: allowQ, max_quantity: allowQ ? maxQ : 1, max_tracks: tracks,
    status, featured: !!b.featured, packages,
  };
}

async function savePackages(q, productId, packages) {
  const { rows: current } = await q(`SELECT id FROM product_packages WHERE product_id = $1 AND NOT archived`, [productId]);
  const keep = new Set();
  for (let i = 0; i < packages.length; i++) {
    const k = packages[i];
    const params = [productId, k.name, k.description, k.price_kobo, k.sale_price_kobo, JSON.stringify(k.features), k.delivery_period, k.max_tracks, k.active, (i + 1) * 10];
    if (k.id && current.some((c) => Number(c.id) === k.id)) {
      await q(`UPDATE product_packages SET name = $2, description = $3, price_kobo = $4, sale_price_kobo = $5, features = $6::text::jsonb, delivery_period = $7, max_tracks = $8, active = $9, sort = $10 WHERE id = $11 AND product_id = $1`, [...params, k.id]);
      keep.add(k.id);
    } else {
      const { rows } = await q(`INSERT INTO product_packages (product_id, name, description, price_kobo, sale_price_kobo, features, delivery_period, max_tracks, active, sort) VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8,$9,$10) RETURNING id`, params);
      keep.add(Number(rows[0].id));
    }
  }
  for (const c of current) {
    const id = Number(c.id);
    if (keep.has(id)) continue;
    const used = (await q(`SELECT 1 FROM order_items WHERE package_id = $1 UNION ALL SELECT 1 FROM distribution_submissions WHERE package_id = $1 LIMIT 1`, [id])).rows.length;
    if (used) await q(`UPDATE product_packages SET archived = true, active = false WHERE id = $1`, [id]);
    else await q(`DELETE FROM product_packages WHERE id = $1`, [id]);
  }
}

async function saveAssets(q, productId, assets) {
  const arr = Array.isArray(assets) ? assets.slice(0, 20) : [];
  const ids = [];
  for (const a of arr) {
    // Accepts the file's public id (what an upload returns) or its row id (what adminProduct lists).
    const fid = int(a?.file_id);
    const pub = str(a?.file, 40);
    const { rows } = await q(`SELECT id FROM files WHERE (id = $1 OR public_id = $2) AND kind = 'product_file' AND status = 'stored'`, [Number.isInteger(fid) ? fid : null, pub || null]);
    if (!rows.length) throw bad("invalid_file", "One of the product files isn't uploaded yet. Wait for the upload to finish.", { field: "assets" });
    ids.push({ id: Number(rows[0].id), label: str(a?.label, 120) });
  }
  await q(`DELETE FROM product_assets WHERE product_id = $1`, [productId]);
  for (let i = 0; i < ids.length; i++) {
    await q(`INSERT INTO product_assets (product_id, file_id, label, sort) VALUES ($1,$2,$3,$4)`, [productId, ids[i].id, ids[i].label, (i + 1) * 10]);
    await q(`UPDATE files SET linked_at = COALESCE(linked_at, now()) WHERE id = $1`, [ids[i].id]);
  }
}

const PRODUCT_COLS = ["category_id", "type", "name", "summary", "description", "image_id", "price_kobo", "sale_price_kobo", "features", "deliverables", "requirements", "faqs", "intake_fields", "delivery_period", "delivery_note", "allow_quantity", "max_quantity", "max_tracks", "status", "featured"];
const JSON_COLS = new Set(["features", "deliverables", "requirements", "faqs", "intake_fields"]);
const colValue = (c, v) => (JSON_COLS.has(c) ? JSON.stringify(v[c]) : v[c]);
const colExpr = (c, i) => (JSON_COLS.has(c) ? `$${i}::text::jsonb` : `$${i}`);

export async function createProduct(b) {
  const db = await getDb();
  return db.tx(async (q) => {
    const v = await cleanProduct(q, b);
    const slug = await uniqueSlug(q, "products", b.slug || v.name);
    const { rows: s } = await q(`SELECT COALESCE(max(sort), 0) + 10 AS n FROM products`);
    const cols = [...PRODUCT_COLS, "slug", "sort"];
    const vals = [...PRODUCT_COLS.map((c) => colValue(c, v)), slug, s[0].n];
    const { rows } = await q(`INSERT INTO products (${cols.join(", ")}) VALUES (${cols.map((c, i) => colExpr(c, i + 1)).join(", ")}) RETURNING id`, vals);
    const id = Number(rows[0].id);
    await savePackages(q, id, v.packages);
    if (v.type === "digital") await saveAssets(q, id, b.assets);
    return id;
  }).then(adminProduct);
}

export async function updateProduct(id, b) {
  const db = await getDb();
  await db.tx(async (q) => {
    const { rows: ex } = await q(`SELECT * FROM products WHERE id = $1 FOR UPDATE`, [id]);
    if (!ex.length) throw notFound("That product doesn't exist.");
    const v = await cleanProduct(q, b, ex[0]);
    const slug = b.slug && slugify(b.slug) !== ex[0].slug ? await uniqueSlug(q, "products", b.slug, id) : ex[0].slug;
    const cols = PRODUCT_COLS.filter((c) => c !== "type");
    await q(`UPDATE products SET ${cols.map((c, i) => `${c} = ${colExpr(c, i + 2)}`).join(", ")}, slug = $${cols.length + 2}, updated_at = now() WHERE id = $1`, [id, ...cols.map((c) => colValue(c, v)), slug]);
    await savePackages(q, id, v.packages);
    if (v.type === "digital" && b.assets !== undefined) await saveAssets(q, id, b.assets);
  });
  return adminProduct(id);
}

// Quick toggles from the product list (availability, featured, archived).
export async function patchProduct(id, b) {
  const sets = [], vals = [id];
  if (b.status !== undefined) { if (!["available", "unavailable", "hidden"].includes(b.status)) throw bad("invalid_status", "Unknown availability."); vals.push(b.status); sets.push(`status = $${vals.length}`); }
  if (b.featured !== undefined) { vals.push(!!b.featured); sets.push(`featured = $${vals.length}`); }
  if (b.archived !== undefined) { vals.push(!!b.archived); sets.push(`archived = $${vals.length}`); if (b.archived) sets.push("featured = false"); }
  if (!sets.length) throw bad("nothing_to_change", "Nothing to change.");
  const { query } = await getDb();
  const r = await query(`UPDATE products SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING id`, vals);
  if (!r.rowCount) throw notFound("That product doesn't exist.");
  return adminProduct(id);
}

// Deleting is only allowed for products nobody has bought or submitted against; otherwise archive.
export async function deleteProduct(id) {
  const db = await getDb();
  return db.tx(async (q) => {
    const used = (await q(`SELECT 1 FROM order_items WHERE product_id = $1 UNION ALL SELECT 1 FROM distribution_submissions WHERE product_id = $1 UNION ALL SELECT 1 FROM custom_requests WHERE product_id = $1 LIMIT 1`, [id])).rows.length;
    if (used) throw new HttpError(409, "product_in_use", "This product has orders, so it can't be deleted. Archive it instead: it disappears from the site and the order history stays intact.");
    const r = await q(`DELETE FROM products WHERE id = $1`, [id]);
    if (!r.rowCount) throw notFound("That product doesn't exist.");
  });
}

export async function adminProduct(id) {
  const { query } = await getDb();
  const { rows } = await query(`${PRODUCT_SELECT} WHERE p.id = $1`, [id]);
  if (!rows.length) throw notFound("That product doesn't exist.");
  const p = rows[0];
  const pk = (await loadPackages(query, [Number(p.id)])).get(Number(p.id)) || [];
  const { rows: assets } = await query(`SELECT a.file_id, a.label, f.original_name, f.size, f.public_id FROM product_assets a JOIN files f ON f.id = a.file_id WHERE a.product_id = $1 ORDER BY a.sort, a.id`, [id]);
  const { rows: stats } = await query(`SELECT count(DISTINCT o.id)::int AS orders FROM order_items i JOIN orders o ON o.id = i.order_id AND o.payment_status IN ('paid', 'refund_pending') WHERE i.product_id = $1`, [id]);
  return {
    ...shapePublic(p, pk), status: p.status, archived: p.archived, sort: p.sort, delivery_note: p.delivery_note, intake_fields: p.intake_fields,
    image_id: p.image_id ? Number(p.image_id) : null, category_id: p.category_id ? Number(p.category_id) : null,
    packages: pk.map((k) => ({ id: k.id, name: k.name, description: k.description, price_kobo: k.price_kobo, sale_price_kobo: k.sale_price_kobo, features: k.features, delivery_period: k.delivery_period, max_tracks: k.max_tracks, active: k.active })),
    assets: assets.map((a) => ({ file_id: Number(a.file_id), label: a.label, name: a.original_name, size: Number(a.size), public_id: a.public_id })),
    paid_orders: stats[0].orders, created_at: p.created_at, updated_at: p.updated_at,
  };
}

export async function adminProducts({ archived = false } = {}) {
  const { query } = await getDb();
  const { rows } = await query(`${PRODUCT_SELECT} WHERE p.archived = $1 ORDER BY c.sort NULLS LAST, p.sort, p.id`, [!!archived]);
  const pk = await loadPackages(query, rows.map((r) => Number(r.id)));
  const { rows: sold } = await query(`SELECT i.product_id, count(DISTINCT o.id)::int AS n FROM order_items i JOIN orders o ON o.id = i.order_id AND o.payment_status IN ('paid', 'refund_pending') GROUP BY i.product_id`);
  const soldMap = new Map(sold.map((s) => [Number(s.product_id), s.n]));
  return rows.map((p) => ({ ...shapePublic(p, pk.get(Number(p.id))), status: p.status, archived: p.archived, sort: p.sort, paid_orders: soldMap.get(Number(p.id)) || 0, package_count: (pk.get(Number(p.id)) || []).filter((k) => k.active).length }));
}
