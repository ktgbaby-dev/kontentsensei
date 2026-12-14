// End-to-end browser test. Starts its own dev server on a fresh, throwaway database with the local
// Paystack and Resend test doubles, then drives a real Chrome or Edge through the main journeys
// on a desktop window and a 375 px phone. Nothing here touches real Paystack, Resend or your data.
//
//   npm run test:e2e
//   E2E_BROWSER="C:/path/to/chrome.exe" npm run test:e2e     (use a specific browser)
//   E2E_HEADED=1 npm run test:e2e                             (watch it run)
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PORT = 5790, BASE = `http://localhost:${PORT}`;
const ADMIN = { email: "owner@kontent.test", password: "e2e-owner-password-123" };

const BROWSERS = [
  process.env.E2E_BROWSER,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].filter(Boolean);

let passed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (err) { failures.push(name); console.log(`  FAIL ${name}\n       ${String(err.message || err).split("\n")[0]}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---------------------------------------------------------------- server
const dataDir = mkdtempSync(join(tmpdir(), "ks-e2e-"));
const server = spawn(process.execPath, ["dev/server.js", "--mocks", "--seed-demo", `--port=${PORT}`, "--paystack-port=5791", "--resend-port=5792"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, DATABASE_URL: `pglite:${dataDir}`, DEMO_ADMIN_PASSWORD: ADMIN.password, SITE_URL: BASE, PORT: String(PORT) },
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* not up yet */ }
    if (server.exitCode !== null) throw new Error(`Dev server exited:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Dev server didn't start in 60 s:\n${serverLog}`);
}

function cleanup() {
  server.kill();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* PGlite may still hold files on Windows */ }
}

// ---------------------------------------------------------------- helpers
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // Expected: the dashboard asks "am I signed in?" before login and gets 401.
    if (/status of 401/.test(t) && page.url().includes("/admin")) return;
    errors.push(`console: ${t}${m.location()?.url ? ` (${m.location().url})` : ""}`);
  });
  page.on("response", (r) => { if (r.status() === 404 && !r.url().includes("/no-such-page")) errors.push(`404: ${r.url()}`); });
  return errors;
}
// Wait for text on the page; on timeout, say what the page showed instead.
async function waitForText(page, re, timeout = 15000) {
  try { await page.waitForFunction((src) => new RegExp(src, "i").test(document.body.innerText), re.source, { timeout }); }
  catch {
    const shown = (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
    throw new Error(`waited for /${re.source}/ at ${new URL(page.url()).pathname}; the page showed: "${shown}"`);
  }
}
const noOverflow = async (page) => {
  const { sw, w } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  assert(sw <= w, `page is ${sw}px wide in a ${w}px window (sideways scrolling)`);
};

const PUBLIC_PAGES = ["/", "/services", "/services/release-planning-checklist-demo", "/distribution", "/about", "/contact", "/track", "/privacy", "/terms", "/request"];

async function publicPages(ctx, label) {
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  for (const path of PUBLIC_PAGES) {
    await check(`${label}: ${path} loads cleanly`, async () => {
      errors.length = 0;
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      assert(res.status() === 200, `HTTP ${res.status()}`);
      const h1 = (await page.locator("h1").first().textContent())?.trim();
      assert(h1 && !/loading/i.test(h1), `heading is "${h1}"`);
      const body = await page.locator("body").innerText();
      assert(!/lorem ipsum|undefined|\[object Object\]|NaN/i.test(body), "page shows placeholder or broken text");
      const powered = page.locator("footer a.powered-by");
      assert((await powered.count()) === 1 && (await powered.getAttribute("href")) === "https://kal-s-digital.vercel.app", "footer is missing the Powered by K link");
      await noOverflow(page);
      assert(!errors.length, errors.join(" | "));
    });
  }
  await check(`${label}: unknown address shows the not-found page`, async () => {
    const res = await page.goto(`${BASE}/no-such-page`, { waitUntil: "networkidle" });
    assert(res.status() === 404, `HTTP ${res.status()}`);
  });
  await page.close();
}

async function checkoutJourney(ctx, label) {
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  let orderUrl = "";
  await check(`${label}: digital product checkout, declined card, then retry and pay`, async () => {
    await page.goto(`${BASE}/services/release-planning-checklist-demo`, { waitUntil: "networkidle" });
    await page.click("#go");
    await page.waitForSelector("#form #name");
    await page.fill("#name", "E2E Buyer");
    await page.fill("#email", "buyer@kontent.test");
    await page.fill("#phone", "0803 123 4567");
    await page.check("#confirmed");
    await page.click("#pay");
    await page.waitForSelector("#pay-fail", { timeout: 15000 });
    await page.click("#pay-fail");
    await page.waitForURL(/\/order\?/, { timeout: 15000 });
    await waitForText(page, /didn't go through/);
    orderUrl = page.url();
    await page.click("#pay");
    await page.waitForSelector("#pay-success", { timeout: 15000 });
    await page.click("#pay-success");
    await page.waitForURL(/\/order\?/, { timeout: 15000 });
    await waitForText(page, /Payment confirmed|order is complete/, 20000);
    assert((await page.locator("main .pill", { hasText: "Paid" }).count()) > 0, "no Paid badge on the order page");
    await noOverflow(page);
    assert(!errors.length, errors.join(" | "));
  });
  await check(`${label}: order link without its secret token shows nothing private`, async () => {
    const ref = new URL(orderUrl).searchParams.get("ref");
    assert(ref, "no order reference captured");
    const r = await fetch(`${BASE}/api/orders/${encodeURIComponent(ref)}`);
    assert(r.status === 404 || r.status === 403 || r.status === 400, `API answered ${r.status} without a token`);
  });
  await page.close();
  return orderUrl;
}

async function adminJourney(ctx, label, { mobile, orderRef }) {
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  await check(`${label}: dashboard sign-in and overview`, async () => {
    await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
    await page.fill('input[name="email"]', ADMIN.email);
    await page.fill('input[name="password"]', ADMIN.password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => /^Hello/.test(document.querySelector("h1")?.textContent || ""), null, { timeout: 15000 });
    await page.waitForSelector(".chart svg, .chart-empty");
    await noOverflow(page);
  });
  if (orderRef) await check(`${label}: the new paid order is in the orders list`, async () => {
    await page.goto(`${BASE}/admin#/orders?search=${encodeURIComponent(orderRef)}`);
    await page.waitForFunction((ref) => document.body.innerText.includes(ref), orderRef, { timeout: 10000 });
    await noOverflow(page);
  });
  for (const hash of ["#/distribution", "#/requests", "#/customers", "#/messages", "#/payments", "#/products", "#/categories", "#/content/home", "#/content/faqs", "#/settings/notifications", "#/settings/team", "#/settings/emails", "#/account"]) {
    await check(`${label}: dashboard ${hash} opens`, async () => {
      await page.goto(`${BASE}/admin${hash}`);
      await page.waitForFunction(() => { const h = document.querySelector("#view h1, main h1"); return h && !/Loading/.test(h.textContent); }, null, { timeout: 10000 });
      assert(!(await page.locator(".failed").count()), "the page shows a loading error");
      await noOverflow(page);
    });
  }
  if (mobile) await check(`${label}: menu drawer opens and navigates`, async () => {
    await page.click(".menu-btn");
    await page.click('.a-nav a[data-path="/orders"]');
    await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Orders");
  });
  await check(`${label}: no errors in the dashboard`, async () => assert(!errors.length, errors.join(" | ")));
  await page.close();
}

async function securityChecks() {
  await check("API: dashboard data needs a signed-in session", async () => {
    const r = await fetch(`${BASE}/api/admin/orders`);
    assert(r.status === 401, `answered ${r.status}`);
  });
  await check("API: sign-in, sign-out and setup only accept calls from the dashboard", async () => {
    for (const path of ["login", "logout", "setup"]) {
      const r = await fetch(`${BASE}/api/admin/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify(ADMIN) });
      assert(r.status === 403, `${path} answered ${r.status}`);
    }
  });
  await check("API: webhook rejects an unsigned call", async () => {
    const r = await fetch(`${BASE}/api/paystack/webhook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: "charge.success", data: { reference: "x" } }) });
    assert(r.status === 401 || r.status === 400, `answered ${r.status}`);
  });
  await check("Pages: secret keys never reach the browser", async () => {
    const html = await (await fetch(`${BASE}/checkout`)).text();
    const js = await (await fetch(`${BASE}/assets/js/pages/checkout.js`)).text();
    assert(!/sk_(test|live)_/.test(html + js), "a Paystack secret key appears in public files");
  });
}

// ---------------------------------------------------------------- run
const exe = BROWSERS.find((p) => existsSync(p));
if (!exe) { console.error("No Chrome or Edge found. Set E2E_BROWSER to a Chromium-based browser."); process.exit(2); }

let browser;
try {
  console.log("Starting a dev server on a fresh database…");
  await waitForServer();
  browser = await chromium.launch({ executablePath: exe, headless: !process.env.E2E_HEADED });

  console.log("\nDesktop (1280 × 800)");
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await publicPages(desk, "desktop");
  const orderUrl = await checkoutJourney(desk, "desktop");
  const orderRef = orderUrl ? new URL(orderUrl).searchParams.get("ref") : null;
  await adminJourney(desk, "desktop", { mobile: false, orderRef });
  await desk.close();

  console.log("\nPhone (375 × 812)");
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await publicPages(phone, "phone");
  await checkoutJourney(phone, "phone");
  await adminJourney(phone, "phone", { mobile: true, orderRef });
  await phone.close();

  console.log("\nSecurity");
  await securityChecks();
} catch (err) {
  failures.push(`setup: ${err.message}`);
  console.error(err);
} finally {
  await browser?.close();
  cleanup();
}
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
