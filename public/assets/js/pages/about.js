import { boot, esc, lines, revealOnScroll } from "/assets/js/app.js";

const site = await boot({ title: "About" });
const home = site?.home;
if (home) {
  if (home.about_title) document.getElementById("about-title").textContent = home.about_title;
  if (home.about_text) document.getElementById("about-text").innerHTML = home.about_text.split(/\n{2,}/).map((p) => `<p>${lines(p)}</p>`).join("");
  if (home.about_image?.url) {
    const img = document.getElementById("about-img");
    img.src = home.about_image.url;
    if (home.about_image.width) { img.width = home.about_image.width; img.height = home.about_image.height; }
  }
  if (home.why_title) document.getElementById("why-title").textContent = home.why_title;
  document.getElementById("why-list").innerHTML = (home.why_points || []).map((w) => `<div class="why reveal"><h3>${esc(w.title)}</h3><p>${esc(w.text)}</p></div>`).join("");
  if (!(home.why_points || []).length) document.getElementById("why-list").closest("section").hidden = true;
}
revealOnScroll();
