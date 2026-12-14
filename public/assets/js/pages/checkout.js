import { api, boot, esc, icon, naira, notice, busy, showFieldError, clearErrors, countryOptions, randomKey, TYPE_LABEL, toast } from "/assets/js/app.js";

const site = await boot({ title: "Checkout" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const slug = params.get("product") || "";
const packageId = Number(params.get("package")) || null;
let quantity = Math.max(1, Number(params.get("qty")) || 1);

function fail(title, html) {
  $("loading")?.remove();
  $("checkout").hidden = true;
  $("error").hidden = false;
  $("error").innerHTML = `<div class="state-card"><span class="icon-tile">${icon("alert")}</span><h2>${esc(title)}</h2><p class="lead">${html}</p><div class="btn-row" style="justify-content:center"><a class="btn btn-primary" href="/services">See all services</a></div></div>`;
}

// One key per item choice, kept for this browser tab: pressing "Pay" twice, or coming back from Paystack and
// pressing it again, returns the SAME order instead of creating a second one.
function clientKey(fresh = false) {
  const k = `ks-ck:${slug}:${packageId || 0}:${quantity}`;
  let v = fresh ? null : sessionStorage.getItem(k);
  if (!v) { v = randomKey(32); sessionStorage.setItem(k, v); }
  return v;
}

const intakeField = (f) => {
  const id = `in-${f.key}`;
  const req = f.required ? " required" : "";
  const label = `<label for="${id}">${esc(f.label)}${f.required ? "" : ' <span class="opt">(optional)</span>'}</label>`;
  const hint = f.help ? `<p class="hint">${esc(f.help)}</p>` : "";
  let input;
  if (f.type === "textarea") input = `<textarea class="textarea" id="${id}" name="${esc(f.key)}" data-field="intake.${esc(f.key)}" maxlength="4000"${req}></textarea>`;
  else if (f.type === "select") input = `<select class="select" id="${id}" name="${esc(f.key)}" data-field="intake.${esc(f.key)}"${req}><option value="">Choose…</option>${f.options.map((o) => `<option>${esc(o)}</option>`).join("")}</select>`;
  else {
    const type = { url: "url", email: "email", number: "number", date: "date" }[f.type] || "text";
    input = `<input class="input" id="${id}" type="${type}" name="${esc(f.key)}" data-field="intake.${esc(f.key)}"${type === "url" ? ' placeholder="https://"' : ""}${type === "number" ? ' inputmode="decimal"' : ""} maxlength="500"${req}>`;
  }
  return `<div class="field${f.type === "textarea" ? " full" : ""}">${label}${input}${hint}</div>`;
};

let product;
try {
  if (!slug) throw Object.assign(new Error("Choose a service first."), { status: 404 });
  product = await api(`/api/products/${encodeURIComponent(slug)}`);
} catch (err) {
  fail(err.status === 404 ? "Choose a service first" : "We couldn't load your order", esc(err.status === 404 ? "This checkout link is incomplete or the service no longer exists." : err.message));
}

if (product) {
  if (product.type === "distribution") location.replace(`/distribution/submit?product=${encodeURIComponent(product.slug)}${packageId ? `&package=${packageId}` : ""}`);
  else if (product.type === "custom") location.replace(`/request?product=${encodeURIComponent(product.slug)}`);
  else if (!product.available) fail("This isn't available right now", `It isn't open for orders at the moment. <a href="/contact">Contact us</a> and we'll help.`);
  else render();
}

function render() {
  const pkgs = product.packages;
  let pkg = pkgs.find((k) => k.id === packageId) || null;
  if (pkgs.length && !pkg) pkg = pkgs[0];
  const maxQ = product.allow_quantity ? product.max_quantity : 1;
  quantity = Math.min(quantity, maxQ);
  const regular = pkg ? pkg.price_kobo : product.price_kobo;
  const sale = pkg ? pkg.sale_price_kobo : product.sale_price_kobo;
  const unit = sale !== null && sale !== undefined && sale < regular ? sale : regular;
  if (!unit) return fail("This item doesn't have a price yet", `<a href="/contact">Contact us</a> and we'll help you order it.`);
  const payments = site?.payments?.available;

  $("summary").innerHTML = `
    <h3>Your order</h3>
    <ul class="summary-list" style="margin-top:14px">
      <li><span>${esc(product.name)}${pkg ? `<br><small class="muted">${esc(pkg.name)} package</small>` : ""}</span><strong>${naira(unit)}</strong></li>
      ${quantity > 1 ? `<li><span>Quantity</span><strong>× ${quantity}</strong></li>` : ""}
      ${unit < regular ? `<li><span>You save</span><strong style="color:var(--cyan-ink)">${naira((regular - unit) * quantity)}</strong></li>` : ""}
      ${pkg?.delivery_period || product.delivery_period ? `<li><span>Delivery</span><strong>${esc(pkg?.delivery_period || product.delivery_period)}</strong></li>` : ""}
      <li><span>Type</span><strong>${esc(TYPE_LABEL[product.type])}</strong></li>
    </ul>
    <div class="summary-total"><span>Total</span><span class="price">${naira(unit * quantity)}</span></div>
    <p class="small muted" style="margin:14px 0 0">All prices are in Nigerian naira (NGN).</p>
    <a class="small" href="/services/${encodeURIComponent(product.slug)}">${icon("back", "arrow")} Change package</a>`;

  const intake = product.type === "service" ? product.intake_fields || [] : [];
  const terms = site?.policies?.has_terms ? `<a href="/terms" target="_blank">terms</a> and ` : "";
  $("form").innerHTML = `
    ${payments ? "" : notice("warn", `Online payment isn't open yet, so this order can't be paid here. <a href="/contact?topic=service&about=${encodeURIComponent(product.name)}">Contact us</a> and we'll help you order.`)}
    <fieldset><legend>Your details</legend>
    <div class="form-grid">
      <div class="field"><label for="name">Full name</label><input class="input" id="name" name="name" data-field="name" autocomplete="name" maxlength="80" required></div>
      <div class="field"><label for="email">Email address</label><input class="input" id="email" name="email" data-field="email" type="email" autocomplete="email" maxlength="254" required><p class="hint">We'll send your receipt and updates here.</p></div>
      <div class="field"><label for="phone">Phone or WhatsApp number</label><input class="input" id="phone" name="phone" data-field="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="40" placeholder="e.g. 0803 123 4567" required></div>
      <div class="field"><label for="country">Country</label><select class="select" id="country" name="country" data-field="country" autocomplete="country-name">${countryOptions()}</select></div>
    </div></fieldset>
    ${intake.length ? `<fieldset><legend>Your brief</legend><p class="muted small" style="margin-top:-6px">This helps us start straight away.</p><div class="form-grid">${intake.map(intakeField).join("")}</div></fieldset>` : ""}
    <div class="field"><label for="note">Anything else we should know? <span class="opt">(optional)</span></label><textarea class="textarea" id="note" name="note" data-field="note" maxlength="2000" rows="3"></textarea></div>
    ${product.type === "digital" ? notice("", "Your download links appear on your order page, and in your confirmation email, as soon as your payment is confirmed.", "download") : ""}
    <div class="field" data-field="confirmed"><label class="check"><input type="checkbox" id="confirmed" required> <span>I've checked my details and agree to the ${terms}<a href="/privacy" target="_blank">privacy policy</a>.</span></label></div>
    <div id="form-msg"></div>
    <button class="btn btn-primary btn-block" type="submit" id="pay"${payments ? "" : " disabled"}>${icon("card")} Pay ${naira(unit * quantity)} securely</button>
    <p class="small muted center" style="margin:0">You'll be taken to Paystack to pay by card, bank transfer or USSD, then brought back here.</p>`;

  $("loading").remove();
  $("checkout").hidden = false;
  const form = $("form");
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(form, pkg); });
}

async function submit(form, pkg, retried = false) {
  clearErrors(form);
  $("form-msg").innerHTML = "";
  if (!$("confirmed").checked) return showFieldError(form, { field: "confirmed", message: "Please tick the box to confirm your details." });
  const btn = $("pay");
  const intake = {};
  for (const f of product.intake_fields || []) intake[f.key] = form.querySelector(`[name="${CSS.escape(f.key)}"]`)?.value || "";
  const body = {
    product: product.slug, package_id: pkg?.id ?? null, quantity, client_key: clientKey(retried), confirmed: true,
    customer: { name: $("name").value, email: $("email").value, phone: $("phone").value, country: $("country").value },
    intake, note: $("note").value,
  };
  busy(btn, true, "Opening secure payment…");
  try {
    const out = await api("/api/checkout", { method: "POST", body });
    const orderUrl = `/order?ref=${encodeURIComponent(out.order_reference)}&t=${encodeURIComponent(out.access_token)}`;
    if (out.authorization_url) { location.href = out.authorization_url; return; }
    location.href = orderUrl;
  } catch (err) {
    busy(btn, false);
    if (err.code === "duplicate_request" && !retried) return submit(form, pkg, true);
    if (err.data?.order_reference && err.data?.access_token) {
      // The order was saved but the payment page didn't open: send them to the order page to try again.
      toast(err.message, "bad");
      setTimeout(() => { location.href = `/order?ref=${encodeURIComponent(err.data.order_reference)}&t=${encodeURIComponent(err.data.access_token)}&payfail=1`; }, 1200);
      return;
    }
    if (!showFieldError(form, err)) $("form-msg").innerHTML = notice("bad", esc(err.message));
  }
}
