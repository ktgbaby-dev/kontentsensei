import { boot, lines } from "/assets/js/app.js";

const box = document.getElementById("policy");
const which = box.dataset.policy;
const site = await boot({ title: which === "terms" ? "Terms" : "Privacy" });
const text = site?.policies?.[which] || "";
if (which === "terms" && !text.trim()) {
  // No terms published yet: say so plainly instead of showing invented terms.
  box.innerHTML = `<p>Our terms of service haven't been published yet. If you have a question before you buy, please <a href="/contact">contact us</a>.</p><p>You can read how we handle your information in our <a href="/privacy">privacy policy</a>.</p>`;
} else if (!text.trim()) {
  box.innerHTML = `<p>Please <a href="/contact">contact us</a> with any questions about how we handle your information.</p>`;
} else {
  box.innerHTML = text.split(/\n{2,}/).map((p) => `<p>${lines(p)}</p>`).join("");
}
