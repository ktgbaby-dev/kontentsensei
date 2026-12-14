// Dashboard entry: sign-in / first-time setup / forced password change, then the shell and the hash router.
import { api, post, state, esc, icon, brandMark, field, busy, clearErrors, reportError, toast, parseHash, errMessage, failed } from "./core.js";

const app = document.getElementById("app");

const NAV = [
  { path: "/", label: "Overview", icon: "home" },
  { path: "/orders", label: "Orders", icon: "bag", badge: "orders" },
  { path: "/distribution", label: "Distribution", icon: "disc", badge: "distribution" },
  { path: "/requests", label: "Custom requests", icon: "spark", badge: "requests" },
  { path: "/messages", label: "Messages", icon: "inbox", badge: "messages" },
  { path: "/customers", label: "Customers", icon: "users" },
  { path: "/payments", label: "Payments", icon: "card" },
  "sep",
  { path: "/products", label: "Products", icon: "tag" },
  { path: "/content", label: "Website content", icon: "layout" },
  { path: "/settings", label: "Settings", icon: "gear", badge: "emails" },
];

// path pattern -> [module, export]. Modules load on demand.
const ROUTES = [
  [/^\/$/, "overview", "overview"],
  [/^\/orders$/, "orders", "list"], [/^\/orders\/(\d+)$/, "orders", "detail"],
  [/^\/products$/, "products", "list"], [/^\/products\/new$/, "products", "create"], [/^\/products\/(\d+)$/, "products", "edit"], [/^\/categories$/, "products", "categories"],
  [/^\/distribution$/, "distribution", "list"], [/^\/distribution\/(\d+)$/, "distribution", "detail"],
  [/^\/requests$/, "requests", "list"], [/^\/requests\/(\d+)$/, "requests", "detail"],
  [/^\/customers$/, "customers", "list"], [/^\/customers\/(\d+)$/, "customers", "detail"],
  [/^\/messages$/, "messages", "list"], [/^\/messages\/(\d+)$/, "messages", "detail"],
  [/^\/payments$/, "payments", "list"],
  [/^\/content(?:\/([a-z]+))?$/, "content", "view"],
  [/^\/settings(?:\/([a-z]+))?$/, "settings", "view"],
  [/^\/account$/, "account", "view"],
];

// ---------------------------------------------------------------- auth screens
function authScreen(title, sub, body, submit) {
  app.innerHTML = `<div class="auth"><div class="a-card"><div class="a-brand">${brandMark}<span>KONTENT SENSEI<small>Owner dashboard</small></span></div>
    <h1>${esc(title)}</h1><p class="sub">${sub}</p><form class="a-form" novalidate>${body}<button class="btn btn-primary btn-block" type="submit">${esc(submit)}</button></form></div></div>`;
  return app.querySelector("form");
}

function showLogin(message = "") {
  const form = authScreen("Sign in", message ? esc(message) : "Use your dashboard email and password.",
    `${field({ name: "email", label: "Email address", type: "email", attrs: 'autocomplete="username" required' })}${field({ name: "password", label: "Password", type: "password", attrs: 'autocomplete="current-password" required' })}`, "Sign in");
  form.email.focus();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Signing in…");
    try {
      const { user } = await post("/api/admin/login", { email: form.email.value, password: form.password.value });
      state.user = user;
      if (user.must_change_password) showPassword(); else startShell();
    } catch (err) { busy(btn, false); reportError(form, err.status === 401 ? { ...err, field: "password", message: err.message } : err); }
  });
}

function showSetup() {
  const form = authScreen("Create the owner login", "This only works once, before any login exists. Enter the setup code from your hosting settings (ADMIN_SETUP_TOKEN).",
    `${field({ name: "token", label: "Setup code", type: "password", attrs: 'autocomplete="off" required' })}${field({ name: "name", label: "Your name", attrs: 'autocomplete="name" required' })}${field({ name: "email", label: "Email address", type: "email", attrs: 'autocomplete="username" required' })}${field({ name: "password", label: "Password", type: "password", hint: "At least 10 characters.", attrs: 'autocomplete="new-password" required' })}`, "Create login");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Creating…");
    try {
      await post("/api/admin/setup", { token: form.token.value, name: form.name.value, email: form.email.value, password: form.password.value });
      toast("Login created. Sign in to continue.", "ok");
      showLogin();
    } catch (err) { busy(btn, false); reportError(form, err.code === "bad_token" ? { ...err, field: "token", message: err.message } : err); }
  });
}

function showPassword() {
  const form = authScreen("Choose a new password", "You signed in with a temporary password. Choose your own to continue.",
    `${field({ name: "current", label: "Temporary password", type: "password", attrs: 'autocomplete="current-password" required' })}${field({ name: "password", label: "New password", type: "password", hint: "At least 10 characters.", attrs: 'autocomplete="new-password" required' })}${field({ name: "confirm", label: "Type it again", type: "password", attrs: 'autocomplete="new-password" required' })}`, "Save and continue");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearErrors(form);
    if (form.password.value !== form.confirm.value) return reportError(form, { field: "confirm", message: "The two passwords don't match." });
    const btn = form.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try { await post("/api/admin/password", { current: form.current.value, password: form.password.value }); state.user.must_change_password = false; toast("Password saved.", "ok"); startShell(); }
    catch (err) { busy(btn, false); reportError(form, err); }
  });
}

// ---------------------------------------------------------------- shell
let view, shell, current = 0;

function startShell() {
  const u = state.user;
  app.innerHTML = `<div class="a-shell">
    <header class="a-top"><button class="menu-btn" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="a-side">${icon("menu")}<span class="dot" hidden></span></button>
      <a class="a-brand" href="#/">${brandMark}<span>KONTENT SENSEI</span></a></header>
    <aside class="a-side" id="a-side" aria-label="Dashboard"><a class="a-brand" href="#/">${brandMark}<span>KONTENT SENSEI<small>Owner dashboard</small></span></a>
      <nav aria-label="Sections"><ul class="a-nav">${NAV.map((n) => n === "sep" ? `<li class="sep" role="separator"></li>` : `<li><a href="#${n.path}" data-path="${n.path}">${icon(n.icon)}<span>${esc(n.label)}</span>${n.badge ? `<span class="count" data-badge="${n.badge}" hidden></span>` : ""}</a></li>`).join("")}</ul></nav>
      <div class="a-side-foot"><div class="a-me">${esc(u.name)}<span>${u.role === "owner" ? "Owner" : "Team member"} · ${esc(u.email)}</span></div>
        <a href="#/account">${icon("user")}Your account</a><a href="/" target="_blank" rel="noopener">${icon("ext")}View the website</a><button type="button" data-logout>${icon("out")}Sign out</button></div></aside>
    <div class="a-scrim" data-close-nav></div>
    <main class="a-main" id="view" tabindex="-1"></main></div>`;
  shell = app.querySelector(".a-shell");
  view = app.querySelector("#view");
  const menuBtn = app.querySelector(".menu-btn");
  const setNav = (open) => { shell.classList.toggle("nav-open", open); menuBtn.setAttribute("aria-expanded", String(open)); };
  menuBtn.addEventListener("click", () => setNav(!shell.classList.contains("nav-open")));
  app.querySelector("[data-close-nav]").addEventListener("click", () => setNav(false));
  app.querySelector(".a-side").addEventListener("click", (e) => { if (e.target.closest("a")) setNav(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && shell?.classList.contains("nav-open")) setNav(false); });
  app.querySelector("[data-logout]").addEventListener("click", async () => {
    try { await post("/api/admin/logout"); } catch { /* signed out either way */ }
    state.user = null; location.hash = "#/"; showLogin("You've signed out.");
  });
  window.removeEventListener("hashchange", route);
  window.addEventListener("hashchange", route);
  route();
  refreshBadges();
}

async function refreshBadges() {
  if (!state.user) return;
  try {
    const b = await api("/api/admin/badges");
    let any = false;
    document.querySelectorAll("[data-badge]").forEach((el) => {
      const n = Number(b[el.dataset.badge] || 0);
      el.textContent = n > 99 ? "99+" : String(n);
      el.hidden = n === 0;
      el.setAttribute("aria-label", `${n} need attention`);
      any ||= n > 0;
    });
    const dot = document.querySelector(".menu-btn .dot");
    if (dot) dot.hidden = !any;
  } catch { /* badges are a convenience */ }
}
state.refreshBadges = refreshBadges;
setInterval(() => { if (document.visibilityState === "visible") refreshBadges(); }, 60000);

async function route() {
  if (!view) return;
  const { path, query } = parseHash();
  const n = ++current;
  document.querySelectorAll(".a-nav a").forEach((a) => {
    const p = a.dataset.path;
    const on = p === "/" ? path === "/" : path === p || path.startsWith(`${p}/`) || (p === "/products" && path === "/categories");
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  const hit = ROUTES.find(([re]) => re.test(path));
  if (!hit) { view.innerHTML = `<div class="empty"><span class="icon-tile">${icon("search")}</span><h3>Page not found</h3><p>That dashboard page doesn't exist.</p><a class="btn btn-ghost btn-sm" href="#/">Go to the overview</a></div>`; document.title = "Not found · KONTENT SENSEI"; return; }
  const [re, mod, fn] = hit;
  const params = path.match(re).slice(1);
  try {
    const m = await import(`./views/${mod}.js`);
    if (n !== current) return;
    const el = document.createElement("div");
    view.replaceChildren(el);
    window.scrollTo(0, 0);
    await m[fn](el, { params, query, path, isCurrent: () => n === current });
    const h1 = view.querySelector("h1");
    document.title = `${h1 ? h1.textContent.trim() : "Dashboard"} · KONTENT SENSEI`;
  } catch (err) {
    if (n !== current) return;
    console.error(err);
    failed(view, err, route);
  }
}

// ---------------------------------------------------------------- boot
state.onSignedOut = () => { if (state.user) { state.user = null; showLogin("Your session ended. Sign in again to carry on."); } };
state.onPasswordNeeded = () => showPassword();

(async function boot() {
  try {
    const { needs_setup } = await api("/api/admin/setup");
    if (needs_setup) return showSetup();
  } catch (err) {
    app.innerHTML = `<div class="auth"><div class="a-card"><h1>Can't reach the dashboard</h1><p class="sub">${esc(errMessage(err))}</p><button class="btn btn-primary" type="button">Try again</button></div></div>`;
    app.querySelector("button").addEventListener("click", () => location.reload());
    return;
  }
  try {
    const { user } = await api("/api/admin/me");
    state.user = user;
    if (user.must_change_password) showPassword(); else startShell();
  } catch { showLogin(); }
})();
