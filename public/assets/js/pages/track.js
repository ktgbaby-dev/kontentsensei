import { api, boot, esc, notice, busy, showFieldError, clearErrors } from "/assets/js/app.js";

await boot({ title: "Find my order" });
const $ = (id) => document.getElementById(id);
const form = $("form");
const params = new URLSearchParams(location.search);
if (params.get("ref")) $("reference").value = params.get("ref").toUpperCase().slice(0, 20);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearErrors(form);
  $("msg").innerHTML = "";
  const email = $("email").value.trim();
  const reference = $("reference").value.trim().toUpperCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showFieldError(form, { field: "email", message: "Enter the email address you used." });
  if (!/^KS[DQ]?-[A-Z0-9]{4,12}$/.test(reference)) return showFieldError(form, { field: "reference", message: "Enter your reference: it starts with KS-, KSD- or KSQ-." });
  const btn = form.querySelector("button[type=submit]");
  busy(btn, true, "Sending…");
  try {
    await api("/api/find", { method: "POST", body: { email, reference } });
    // The answer is the same whether or not anything matched, so nobody can use this form to look up other people's orders.
    $("msg").innerHTML = notice("ok", `<p><b>Check your inbox.</b></p><p>If ${esc(reference)} matches ${esc(email)}, we've sent the secure link there. It can take a few minutes; check your spam folder too.</p>`, "mail");
  } catch (err) {
    $("msg").innerHTML = notice("bad", esc(err.status === 429 ? "Too many attempts. Please wait a while and try again." : err.message));
  } finally {
    busy(btn, false);
  }
});
