import { api, boot, esc, icon, notice, busy, showFieldError, clearErrors, socialLinks, waLink } from "/assets/js/app.js";

const site = await boot({ title: "Contact" });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const b = site?.business || {};

// Only the contact details the owner has actually set appear here.
const items = [];
if (b.email) items.push(`<li><a href="mailto:${esc(b.email)}">${icon("mail")}<span>${esc(b.email)}<small>Email</small></span></a></li>`);
if (b.whatsapp) items.push(`<li><a href="${waLink(b.whatsapp)}" target="_blank" rel="noopener">${icon("whatsapp")}<span>${esc(b.whatsapp)}<small>WhatsApp</small></span></a></li>`);
if (b.phone) items.push(`<li><a href="tel:${esc(b.phone)}">${icon("phone")}<span>${esc(b.phone)}<small>Phone</small></span></a></li>`);
$("contact-list").innerHTML = items.join("");
$("socials").innerHTML = socialLinks(site?.socials);
// Nothing set yet: hide the card rather than show an empty "other ways" box.
if (!items.length && !$("socials").innerHTML) $("contact-list").closest(".card").hidden = true;

let topics = { general: "General question" };
try { topics = (await api("/api/contact/topics")).topics; } catch { /* the default topic still works */ }
const topic = topics[params.get("topic")] ? params.get("topic") : "general";
const about = (params.get("about") || "").slice(0, 120);

const form = $("form");
form.innerHTML = `
  <div class="form-grid">
    <div class="field"><label for="name">Your name</label><input class="input" id="name" data-field="name" autocomplete="name" maxlength="80" required></div>
    <div class="field"><label for="email">Email address</label><input class="input" id="email" type="email" data-field="email" autocomplete="email" maxlength="254" required></div>
    <div class="field"><label for="phone">Phone or WhatsApp <span class="opt">(optional)</span></label><input class="input" id="phone" type="tel" data-field="phone" autocomplete="tel" inputmode="tel" maxlength="40"></div>
    <div class="field"><label for="topic">What's it about?</label><select class="select" id="topic">${Object.entries(topics).map(([k, v]) => `<option value="${esc(k)}"${k === topic ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
    <div class="field" id="ref-field"><label for="reference">Reference <span class="opt">(optional)</span></label><input class="input" id="reference" maxlength="20" autocapitalize="characters" placeholder="e.g. KS-7KQ2MD"><p class="hint">From your confirmation email, if you have one.</p></div>
    <div class="field"><label for="subject">Subject <span class="opt">(optional)</span></label><input class="input" id="subject" maxlength="150" value="${about ? esc(`About: ${about}`) : ""}"></div>
    <div class="field full"><label for="message">Message</label><textarea class="textarea" id="message" data-field="message" maxlength="5000" rows="6" required></textarea></div>
    <div class="hp" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" tabindex="-1" autocomplete="off"></div>
  </div>
  <div class="field" data-field="consent"><label class="check"><input type="checkbox" id="consent"> <span>I agree to KONTENT SENSEI using these details to reply to me, as described in the <a href="/privacy" target="_blank">privacy policy</a>.</span></label></div>
  <div id="msg"></div>
  <button class="btn btn-primary btn-block" type="submit" id="send">${icon("mail")} Send message</button>`;

const refField = $("ref-field");
const syncRef = () => { refField.hidden = !["order", "distribution", "custom"].includes($("topic").value); };
$("topic").addEventListener("change", syncRef);
syncRef();

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearErrors(form);
  $("msg").innerHTML = "";
  if ($("message").value.trim().length < 10) return showFieldError(form, { field: "message", message: "Write your message (at least a sentence)." });
  if (!$("consent").checked) return showFieldError(form, { field: "consent", message: "Please tick the box so we can reply to you." });
  const btn = $("send");
  busy(btn, true, "Sending…");
  try {
    await api("/api/contact", { method: "POST", body: { name: $("name").value, email: $("email").value, phone: $("phone").value, topic: $("topic").value, reference: refField.hidden ? "" : $("reference").value, subject: $("subject").value, message: $("message").value, website: $("website").value } });
    form.innerHTML = `<div class="state-card ok" style="padding:20px 0"><span class="icon-tile">${icon("check")}</span><h2>Message sent</h2><p class="lead">Thanks for getting in touch. We'll reply to the email address you gave us.</p><div class="btn-row" style="justify-content:center"><a class="btn btn-ghost" href="/services">Browse services</a></div></div>`;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    busy(btn, false);
    if (!showFieldError(form, err)) $("msg").innerHTML = notice("bad", esc(err.message));
  }
});
