import { api, boot, esc, notice, busy, showFieldError, clearErrors, countryOptions, randomKey } from "/assets/js/app.js";

const site = await boot({ title: "Request a custom package" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const form = $("form");
let product = null;
if (params.get("product")) {
  try { product = await api(`/api/products/${encodeURIComponent(params.get("product"))}`); } catch { product = null; }
  if (product && product.type !== "custom") product = null;
}

form.innerHTML = `
  ${product ? notice("", `<p><b>${esc(product.name)}</b></p>${product.summary ? `<p>${esc(product.summary)}</p>` : ""}`, "sliders") : ""}
  <fieldset><legend>About you</legend><div class="form-grid">
    <div class="field"><label for="name">Full name</label><input class="input" id="name" data-field="name" autocomplete="name" maxlength="80" required></div>
    <div class="field"><label for="email">Email address</label><input class="input" id="email" type="email" data-field="email" autocomplete="email" maxlength="254" required><p class="hint">Your quote will be sent here.</p></div>
    <div class="field"><label for="phone">Phone or WhatsApp number <span class="opt">(optional)</span></label><input class="input" id="phone" type="tel" data-field="phone" autocomplete="tel" inputmode="tel" maxlength="40"></div>
    <div class="field"><label for="country">Country</label><select class="select" id="country" data-field="country" autocomplete="country-name">${countryOptions()}</select></div>
    <div class="field"><label for="artist">Artist, band or label name <span class="opt">(optional)</span></label><input class="input" id="artist" maxlength="120"></div>
    <div class="field"><label for="project">What's the project? <span class="opt">(optional)</span></label><input class="input" id="project" maxlength="120" placeholder="e.g. Launch campaign for a new single" value="${product ? esc(product.name) : ""}"></div>
  </div></fieldset>
  <fieldset><legend>Your brief</legend><div class="form-grid">
    <div class="field full"><label for="brief">What do you need?</label><textarea class="textarea" id="brief" data-field="brief" maxlength="6000" rows="6" required placeholder="Tell us about the music, who it's for and what you'd like us to do."></textarea><p class="hint">A few sentences is enough. The more we know, the more accurate your quote.</p></div>
    <div class="field full"><label for="goals">What does success look like? <span class="opt">(optional)</span></label><textarea class="textarea" id="goals" maxlength="2000" rows="3"></textarea></div>
    <div class="field"><label for="budget">Budget <span class="opt">(optional)</span></label><input class="input" id="budget" maxlength="120" placeholder="e.g. ₦250,000"></div>
    <div class="field"><label for="timeline">When do you need it? <span class="opt">(optional)</span></label><input class="input" id="timeline" maxlength="120" placeholder="e.g. Before the release on 1 March"></div>
    <div class="field full"><label for="links">Links to the music or your profiles <span class="opt">(optional)</span></label><textarea class="textarea" id="links" maxlength="1500" rows="2" placeholder="One link per line"></textarea></div>
  </div></fieldset>
  <div class="field" data-field="consent"><label class="check"><input type="checkbox" id="consent"> <span>I agree to KONTENT SENSEI using these details to reply to my request, as described in the <a href="/privacy" target="_blank">privacy policy</a>.</span></label></div>
  <div id="msg"></div>
  <button class="btn btn-primary btn-block" type="submit" id="send">Send my request</button>`;

const ck = randomKey(32);
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearErrors(form);
  $("msg").innerHTML = "";
  if ($("brief").value.trim().length < 20) return showFieldError(form, { field: "brief", message: "Tell us a bit more about what you need (at least a couple of sentences)." });
  if (!$("consent").checked) return showFieldError(form, { field: "consent", message: "Please tick the box so we can reply to you." });
  const btn = $("send");
  busy(btn, true, "Sending…");
  try {
    const out = await api("/api/requests", { method: "POST", body: {
      client_key: ck, product: product?.slug || "",
      customer: { name: $("name").value, email: $("email").value, phone: $("phone").value, country: $("country").value },
      artist_name: $("artist").value, project_type: $("project").value, brief: $("brief").value, goals: $("goals").value, budget: $("budget").value, timeline: $("timeline").value, links: $("links").value,
    } });
    location.href = `/request/status?ref=${encodeURIComponent(out.reference)}&t=${encodeURIComponent(out.token)}&sent=1`;
  } catch (err) {
    busy(btn, false);
    if (!showFieldError(form, err)) $("msg").innerHTML = notice("bad", esc(err.message));
  }
});
void site;
