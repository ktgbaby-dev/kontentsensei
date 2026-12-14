// End-to-end API tests on a real Postgres engine (PGlite) with the local Paystack + Resend test doubles and
// local file storage. Every customer flow and the owner's main actions are exercised through HTTP.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startHarness, png, wav, pdf, exe, lagosDate, addDays, OWNER, WHSEC } from "./helpers.js";
import { setNow, resetClock, advance, now } from "../lib/clock.js";
import { signCurrent } from "../lib/paystack.js";

let h;
before(async () => { h = await startHarness(); });
after(async () => { resetClock(); await h.close(); });
beforeEach(async () => { resetClock(); await h.reset(); });

const customer = (over = {}) => ({ name: "Ada Artist", email: "ada@example.test", phone: "08012345678", country: "Nigeria", ...over });
const emailsTo = (addr) => h.resend.state.emails.filter((e) => e.to.includes(addr));
const ownerEmails = () => emailsTo(OWNER);
const DASH = { "X-Requested-With": "ks-admin" };
const paystackRef = (url) => [...h.paystack.state.transactions.values()].find((t) => url.endsWith(t.access_code))?.reference;
const key = () => `ck_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 32);
const sessionKey = () => `sess_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;

async function owner() {
  await h.signInOwner();
  const s = await h.api("GET", "/api/admin/settings", { admin: true });
  await h.api("PUT", "/api/admin/settings/notifications", { admin: true, body: { ...s.data.settings.notifications, owner_emails: OWNER, new_customer: true } });
}

async function catalog() {
  const cats = (await h.api("GET", "/api/admin/categories", { admin: true })).data.categories;
  const cat = (slug) => cats.find((c) => c.slug === slug).id;
  const service = (await h.api("POST", "/api/admin/products", { admin: true, body: {
    type: "service", name: "Promo campaign", category_id: cat("music-promotion"), summary: "A campaign", delivery_period: "2 weeks",
    intake_fields: [{ label: "Song link", type: "url", required: true }, { label: "Goal", type: "select", required: true, options: ["Streams", "Followers"] }],
    packages: [{ name: "Starter", price: "15000" }, { name: "Growth", price: "40000", sale_price: "35000" }],
  } })).data;
  const digital = (await h.api("POST", "/api/admin/products", { admin: true, body: { type: "digital", name: "Checklist", category_id: cat("digital-products"), price: "2500", delivery_note: "Open the PDF." } })).data;
  const dist = (await h.api("POST", "/api/admin/products", { admin: true, body: {
    type: "distribution", name: "Distribution", category_id: cat("music-distribution"),
    packages: [{ name: "Single", price: "10000", max_tracks: 3 }, { name: "EP", price: "20000", max_tracks: 6 }],
  } })).data;
  const custom = (await h.api("POST", "/api/admin/products", { admin: true, body: { type: "custom", name: "Custom campaign", category_id: cat("custom-marketing-packages") } })).data;
  return { service, digital, dist, custom };
}

async function pay(placed, outcome = "pay", { webhook = true, verify = true } = {}) {
  const ref = paystackRef(placed.data.authorization_url);
  await h.paystack.complete(ref, outcome, { webhook });
  if (!verify) return { ref };
  const v = await h.api("POST", `/api/orders/${placed.data.order_reference}/verify`, { body: { t: placed.data.access_token, payment_reference: ref } });
  return { ref, verify: v };
}

const buyService = (p, over = {}) => h.api("POST", "/api/checkout", { body: {
  product: p.slug, package_id: p.packages[0].id, customer: customer(), intake: { song_link: "https://example.test/song", goal: "Streams" }, confirmed: true, client_key: key(), ...over } });

// ---------------------------------------------------------------------------------------------
test("defaults: no invented contact details, socials or products; empty categories stay hidden", async () => {
  const site = await h.api("GET", "/api/site");
  assert.equal(site.status, 200);
  assert.equal(site.data.business.email, "");
  assert.equal(site.data.business.whatsapp, "");
  assert.deepEqual(site.data.socials, {});
  assert.deepEqual(site.data.categories, [], "categories without products are not shown");
  assert.ok(site.data.faqs.length > 0);
  const cat = await h.api("GET", "/api/catalog");
  assert.equal(cat.data.products.length, 0);
  assert.equal((await h.api("GET", "/api/products/anything")).status, 404);
  const health = await h.api("GET", "/api/health");
  assert.equal(health.data.paystack, "test");
  assert.equal(health.data.storage, "local");
});

test("admin auth: setup token, login, CSRF header, roles and session revocation", async () => {
  assert.equal((await h.api("GET", "/api/admin/setup")).data.needs_setup, true);
  // sign-in, sign-out and setup refuse calls that don't come from the dashboard page itself
  for (const path of ["setup", "login", "logout"]) assert.equal((await h.api("POST", `/api/admin/${path}`, { body: { token: "test-setup-token-0123456789", email: "boss@kontent.test", name: "Boss", password: "long-enough-pw-1" } })).status, 403, path);
  assert.equal((await h.api("POST", "/api/admin/setup", { headers: DASH, body: { token: "wrong", email: "a@b.test", name: "A", password: "long-enough-pw-1" } })).status, 403);
  assert.equal((await h.api("POST", "/api/admin/setup", { headers: DASH, body: { token: "test-setup-token-0123456789", email: "boss@kontent.test", name: "Boss", password: "long-enough-pw-1" } })).status, 200);
  assert.equal((await h.api("POST", "/api/admin/setup", { headers: DASH, body: { token: "test-setup-token-0123456789", email: "x@kontent.test", name: "X", password: "long-enough-pw-1" } })).status, 409);
  assert.equal((await h.api("POST", "/api/admin/login", { headers: DASH, body: { email: "boss@kontent.test", password: "wrong-password" } })).status, 401);
  const login = await h.api("POST", "/api/admin/login", { headers: DASH, body: { email: "boss@kontent.test", password: "long-enough-pw-1" } });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.match(login.headers.get("set-cookie"), /HttpOnly/);
  h.setCookie(cookie);
  assert.equal((await h.api("GET", "/api/admin/me", { admin: true })).data.user.role, "owner");
  assert.equal((await h.api("POST", "/api/admin/categories", { body: { name: "X" }, cookie })).status, 403, "no dashboard header");
  assert.equal((await h.api("GET", "/api/admin/orders", { cookie: "" })).status, 401);
  const staff = await h.api("POST", "/api/admin/users", { admin: true, body: { email: "staff@kontent.test", name: "Staff", role: "staff" } });
  const sl = await h.api("POST", "/api/admin/login", { headers: DASH, body: { email: "staff@kontent.test", password: staff.data.temporaryPassword } });
  const staffCookie = sl.headers.get("set-cookie").split(";")[0];
  assert.equal((await h.api("GET", "/api/admin/orders", { cookie: staffCookie })).data.error, "must_change_password");
  const pw = await h.api("POST", "/api/admin/password", { cookie: staffCookie, headers: { "X-Requested-With": "ks-admin" }, body: { current: staff.data.temporaryPassword, password: "staff-new-password-9" } });
  const staffCookie2 = pw.headers.get("set-cookie").split(";")[0];
  assert.equal((await h.api("GET", "/api/admin/orders", { cookie: staffCookie })).status, 401, "old session ended");
  assert.equal((await h.api("GET", "/api/admin/orders", { cookie: staffCookie2 })).status, 200);
  const staffSettings = await h.api("GET", "/api/admin/settings", { cookie: staffCookie2 });
  assert.equal(staffSettings.data.settings.notifications, undefined, "staff can't read owner notification settings");
  assert.equal((await h.api("PUT", "/api/admin/settings/notifications", { cookie: staffCookie2, headers: { "X-Requested-With": "ks-admin" }, body: {} })).status, 403);
});

test("products: owner changes show on the storefront (hidden, unavailable, archived, sale price)", async () => {
  await owner();
  const { service, custom } = await catalog();
  let cat = (await h.api("GET", "/api/catalog")).data;
  assert.equal(cat.products.length, 4);
  const pub = (await h.api("GET", `/api/products/${service.slug}`)).data;
  assert.equal(pub.packages[1].sale_price_kobo, 3500000);
  assert.equal(pub.intake_fields.length, 2);
  assert.equal(pub.price_kobo, null);
  const site = (await h.api("GET", "/api/site")).data;
  assert.equal(site.categories.length, 4, "categories with products now appear");

  await h.api("POST", `/api/admin/products/${service.id}/state`, { admin: true, body: { status: "hidden" } });
  assert.equal((await h.api("GET", `/api/products/${service.slug}`)).status, 404);
  await h.api("POST", `/api/admin/products/${service.id}/state`, { admin: true, body: { status: "unavailable" } });
  assert.equal((await h.api("GET", `/api/products/${service.slug}`)).data.available, false);
  assert.equal((await buyService(service)).status, 409, "unavailable can't be bought");
  await h.api("POST", `/api/admin/products/${custom.id}/state`, { admin: true, body: { archived: true } });
  cat = (await h.api("GET", "/api/catalog")).data;
  assert.ok(!cat.products.some((p) => p.id === custom.id));
  // validation
  const badSale = await h.api("POST", "/api/admin/products", { admin: true, body: { type: "digital", name: "Bad", price: "1000", sale_price: "2000" } });
  assert.equal(badSale.status, 400);
  const custBuy = await h.api("POST", "/api/checkout", { body: { product: custom.slug, customer: customer(), confirmed: true } });
  assert.notEqual(custBuy.status, 200);
});

test("checkout: service brief required, prices from the server, payment verified, idempotent, emails once", async () => {
  await owner();
  const { service } = await catalog();
  const noBrief = await buyService(service, { intake: { goal: "Streams" } });
  assert.equal(noBrief.status, 400);
  assert.equal(noBrief.data.field, "intake.song_link");
  const ck = key();
  const placed = await buyService(service, { package_id: service.packages[1].id, client_key: ck, total_kobo: 1, price: 1 });
  assert.equal(placed.status, 200);
  assert.ok(placed.data.authorization_url);
  const order = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(order.total_kobo, 3500000, "sale price applied, client-sent price ignored");
  assert.equal(order.status, "pending_payment");
  assert.equal(order.can_pay, true);
  assert.equal((await h.api("GET", `/api/orders/${placed.data.order_reference}?t=wrong`)).status, 404);
  // the same checkout sent twice gives the same order
  const again = await buyService(service, { package_id: service.packages[1].id, client_key: ck });
  assert.equal(again.data.order_reference, placed.data.order_reference);

  const { ref, verify } = await pay(placed);
  assert.equal(verify.data.status, "success");
  await h.paystack.resendWebhook(ref);
  await h.api("POST", `/api/orders/${placed.data.order_reference}/verify`, { body: { t: placed.data.access_token, payment_reference: ref } });
  const paid = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(paid.status, "paid");
  assert.equal(paid.payment_status, "paid");
  const db = await h.getDb();
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM payments WHERE status = 'success'`)).rows[0].n, 1);
  assert.equal(emailsTo("ada@example.test").length, 1, "one confirmation");
  assert.match(emailsTo("ada@example.test")[0].subject, /KS-/);
  const owners = ownerEmails().map((e) => e.subject);
  assert.equal(owners.filter((s) => /New paid order/.test(s)).length, 1);
  assert.equal(owners.filter((s) => /New customer/.test(s)).length, 1);
  assert.equal((await h.api("POST", `/api/orders/${placed.data.order_reference}/pay`, { body: { t: placed.data.access_token } })).status, 409, "can't pay twice");
});

test("webhooks: bad signatures refused; amount mismatch never marks an order paid", async () => {
  await owner();
  const { service } = await catalog();
  const raw = JSON.stringify({ event: "charge.success", data: { reference: "x" } });
  const bad = await fetch(`${h.base}/api/paystack/webhook`, { method: "POST", headers: { "Paystack-Signature": signCurrent(Buffer.from(raw), "whsec_wrong") }, body: raw });
  assert.equal(bad.status, 401);
  const ok = await fetch(`${h.base}/api/paystack/webhook`, { method: "POST", headers: { "Paystack-Signature": signCurrent(Buffer.from(raw), WHSEC) }, body: raw });
  assert.equal(ok.status, 200);

  const placed = await buyService(service);
  const ref = paystackRef(placed.data.authorization_url);
  h.paystack.state.amountOverride = { reference: ref, amount: 100 };
  await h.paystack.complete(ref, "pay");
  const o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.notEqual(o.payment_status, "paid");
  assert.ok(ownerEmails().some((e) => /Needs attention/.test(e.subject)));
});

test("failed payment can be retried on the same order with a new reference", async () => {
  await owner();
  const { service } = await catalog();
  const placed = await buyService(service);
  const first = await pay(placed, "fail");
  assert.equal(first.verify.data.status, "failed");
  let o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.payment_status, "failed");
  assert.equal(o.can_pay, true);
  const retry = await h.api("POST", `/api/orders/${placed.data.order_reference}/pay`, { body: { t: placed.data.access_token } });
  assert.equal(retry.status, 200);
  const second = paystackRef(retry.data.authorization_url);
  assert.notEqual(second, first.ref);
  await h.paystack.complete(second, "pay");
  o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.payment_status, "paid");
});

test("digital product: delivered only after payment, download logged, owner sees it", async () => {
  await owner();
  const { digital } = await catalog();
  const up = await h.api("POST", "/api/admin/uploads", { admin: true, body: { name: "checklist.pdf", size: pdf().length, type: "application/pdf" } });
  assert.equal(up.status, 200);
  await fetch(up.data.upload.url, { method: "PUT", headers: up.data.upload.headers, body: pdf() });
  const done = await h.api("POST", `/api/admin/uploads/${up.data.file.id}/complete`, { admin: true });
  assert.equal(done.data.file.status, "stored");
  const full = (await h.api("GET", `/api/admin/products/${digital.id}`, { admin: true })).data;
  const saved = await h.api("PUT", `/api/admin/products/${digital.id}`, { admin: true, body: { ...full, price: "2500", assets: [{ file: up.data.file.id, label: "The checklist" }] } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.assets.length, 1);
  assert.deepEqual((await h.api("GET", `/api/products/${digital.slug}`)).data.files, ["The checklist"]);

  const placed = await h.api("POST", "/api/checkout", { body: { product: digital.slug, customer: customer(), confirmed: true, client_key: key() } });
  let o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.delivery, undefined, "nothing to download before payment");
  const dl0 = await h.api("GET", `/api/orders/${placed.data.order_reference}/files/${up.data.file.id}?t=${placed.data.access_token}`);
  assert.equal(dl0.status, 403);
  await pay(placed);
  o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.status, "completed", "digital-only orders complete on payment");
  assert.equal(o.delivery.files[0].label, "The checklist");
  const dl = await h.api("GET", `/api/orders/${placed.data.order_reference}/files/${up.data.file.id}?t=${placed.data.access_token}`, { raw: true });
  assert.equal(dl.status, 302);
  const file = await fetch(dl.headers.get("location"));
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-disposition"), /attachment/);
  const admin = (await h.api("GET", `/api/admin/orders/${o.reference ? (await h.api("GET", "/api/admin/orders", { admin: true })).data.rows[0].id : 0}`, { admin: true })).data;
  assert.equal(admin.downloads.n, 1);
  // a customer can't use the admin-only product upload
  assert.equal((await h.api("POST", "/api/uploads", { body: { kind: "product_file", name: "a.pdf", size: 10, session_key: sessionKey() } })).status, 403);
});

test("digital product with nothing to deliver yet: stays Paid, owner flagged, email doesn't promise files", async () => {
  await owner();
  const catId = (await h.api("GET", "/api/admin/catalog", { admin: true })).data.categories.find((c) => c.slug === "digital-products").id;
  const empty = (await h.api("POST", "/api/admin/products", { admin: true, body: { type: "digital", name: "Coming soon pack", category_id: catId, price: "3000" } })).data;
  const placed = await h.api("POST", "/api/checkout", { body: { product: empty.slug, customer: customer(), confirmed: true, client_key: key() } });
  assert.equal(placed.status, 200, JSON.stringify(placed.data));
  await pay(placed);
  const o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.payment_status, "paid");
  assert.equal(o.status, "paid", "not marked completed while there's nothing to hand over");
  const rows = (await h.api("GET", "/api/admin/orders", { admin: true })).data.rows;
  const admin = (await h.api("GET", `/api/admin/orders/${rows.find((r) => r.reference === placed.data.order_reference).id}`, { admin: true })).data;
  assert.match(admin.order.needs_attention || "", /nothing to deliver/);
  await h.api("POST", "/api/admin/run-automation", { admin: true });
  const mail = emailsTo("ada@example.test").find((e) => /Payment received/.test(e.subject));
  assert.ok(mail, "confirmation email sent");
  assert.doesNotMatch(mail.html, /purchase is ready/);
});

async function releaseFiles(sk, tracks = 1) {
  const art = await h.upload("artwork", "cover.png", png(3000, 3000), sk, { type: "image/png" });
  assert.equal(art.status, 200, JSON.stringify(art.data));
  const audio = [];
  for (let i = 0; i < tracks; i++) {
    const a = await h.upload("audio", `track-${i + 1}.wav`, wav(), sk, { type: "audio/wav" });
    assert.equal(a.status, 200, JSON.stringify(a.data));
    audio.push(a.data.file.id);
  }
  return { artwork: art.data.file.id, audio };
}

const releaseBody = (dist, files, sk, over = {}) => ({
  product: dist.slug, package_id: dist.packages[0].id, session_key: sk, confirmed: true, client_key: key(), rights_confirmed: true,
  artist: { artist_name: "Ada A", legal_name: "Ada Artist", email: "ada@example.test", phone: "08012345678", country: "Nigeria", bio: "Singer.", links: { spotify: "https://open.spotify.com/artist/x" } },
  release: { title: "First Light", type: "single", primary_genre: "Afrobeats", release_date: addDays(lagosDate(now()), 30), language: "English", copyright_holder: "Ada Artist" },
  tracks: files.audio.map((a, i) => ({ title: `Song ${i + 1}`, primary_artist: "Ada A", songwriters: "Ada Artist", audio_file: a })),
  artwork_file: files.artwork,
  ...over,
});

test("uploads: wrong type, disguised files, small or non-square artwork are refused", async () => {
  const sk = sessionKey();
  const bad = await h.upload("audio", "virus.exe", exe(), sk);
  assert.equal(bad.status, 400);
  const disguised = await h.upload("audio", "song.wav", exe(), sk);
  assert.equal(disguised.status, 422);
  const small = await h.upload("artwork", "small.png", png(800, 800), sk);
  assert.equal(small.status, 422);
  assert.match(small.data.message, /too small/);
  const wide = await h.upload("artwork", "wide.png", png(3000, 2000), sk);
  assert.match(wide.data.message, /square/);
  const doc = await h.upload("document", "split.pdf", pdf(), sk);
  assert.equal(doc.status, 200);
  const tooBig = await h.api("POST", "/api/uploads", { body: { kind: "artwork", name: "x.png", size: 999 * 1024 * 1024, session_key: sk } });
  assert.equal(tooBig.data.error, "file_too_large");
});

test("distribution: validation, payment, owner review with corrections, order follows, emails", async () => {
  await owner();
  const { dist } = await catalog();
  const sk = sessionKey();
  const files = await releaseFiles(sk, 4);
  // validation
  const four = await h.api("POST", "/api/distribution", { body: releaseBody(dist, files, sk) });
  assert.equal(four.status, 400);
  assert.equal(four.data.error, "too_many_tracks");
  const one = { ...files, audio: files.audio.slice(0, 1) };
  assert.equal((await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sk, { release: { ...releaseBody(dist, one, sk).release, type: "ep" } }) })).data.error, "too_few_tracks");
  assert.equal((await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sk, { rights_confirmed: false }) })).data.error, "rights_required");
  assert.equal((await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sk, { release: { ...releaseBody(dist, one, sk).release, release_date: lagosDate(now()) } }) })).data.error, "too_soon");
  const badIsrc = releaseBody(dist, one, sk); badIsrc.tracks[0].isrc = "123";
  assert.equal((await h.api("POST", "/api/distribution", { body: badIsrc })).data.error, "invalid_isrc");
  assert.equal((await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sessionKey()) })).data.error, "file_missing", "files from another session can't be used");

  const placed = await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sk) });
  assert.equal(placed.status, 200, JSON.stringify(placed.data));
  const subUrl = `/api/submissions/${placed.data.submission_reference}?t=${placed.data.submission_token}`;
  assert.equal((await h.api("GET", subUrl)).data.status, "payment_pending");
  assert.equal(ownerEmails().length, 0, "owner hears about it only once it is paid");
  await pay(placed);
  let sub = (await h.api("GET", subUrl)).data;
  assert.equal(sub.status, "submitted");
  assert.equal(sub.tracks[0].title, "Song 1");
  assert.ok(emailsTo("ada@example.test").some((e) => /received|submission/i.test(e.subject)));
  assert.ok(ownerEmails().some((e) => /New release submission/.test(e.subject)));
  // the same files can't be reused for another release
  const reuse = await h.api("POST", "/api/distribution", { body: releaseBody(dist, one, sk) });
  assert.equal(reuse.data.error, "file_used");

  const list = (await h.api("GET", "/api/admin/distribution?status=pending_review", { admin: true })).data;
  assert.equal(list.total, 1);
  const id = list.rows[0].id;
  const detail = (await h.api("GET", `/api/admin/distribution/${id}`, { admin: true })).data;
  assert.equal(detail.tracks.length, 1);
  const link = (await h.api("GET", `/api/admin/distribution/${id}/files/${detail.tracks[0].audio.id}?inline=1`, { admin: true })).data.url;
  const audio = await fetch(link);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("content-type"), "audio/wav");

  assert.equal((await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: "completed" } })).status, 409, "no skipping review");
  await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: "under_review" } });
  assert.equal((await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: "action_required" } })).status, 400, "message needed");
  await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: "action_required", message: "Please replace the audio with a WAV master." } });
  sub = (await h.api("GET", subUrl)).data;
  assert.equal(sub.editable, true);
  assert.match(sub.action_message, /WAV master/);
  assert.equal(sub.order.status, "awaiting_customer");
  assert.ok(emailsTo("ada@example.test").some((e) => /Action required/i.test(e.subject)));

  // the artist fixes it: a new audio file, same artwork
  const fresh = await h.upload("audio", "master.wav", wav(), sk, { type: "audio/wav" });
  const body = releaseBody(dist, { artwork: sub.artwork.id, audio: [fresh.data.file.id] }, sk, { t: placed.data.submission_token, message: "New master attached." });
  const re = await h.api("POST", `/api/submissions/${placed.data.submission_reference}/resubmit`, { body });
  assert.equal(re.status, 200, JSON.stringify(re.data));
  sub = (await h.api("GET", subUrl)).data;
  assert.equal(sub.status, "submitted");
  assert.equal(sub.revision, 2);
  assert.equal(sub.tracks[0].audio.name, "master.wav");
  assert.ok(ownerEmails().some((e) => /updated after changes/.test(e.subject)));
  assert.equal((await h.api("POST", `/api/submissions/${placed.data.submission_reference}/resubmit`, { body })).status, 409, "not editable any more");

  for (const s of ["under_review", "approved", "processing"]) await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: s } });
  const done = await h.api("POST", `/api/admin/distribution/${id}/status`, { admin: true, body: { status: "completed", message: "Delivered." } });
  assert.equal(done.data.submission.status, "completed");
  assert.equal(done.data.order.status, "completed");
  sub = (await h.api("GET", subUrl)).data;
  assert.equal(sub.completion_note, "Delivered.");
  assert.ok(sub.timeline.length >= 6);
});

test("custom request: brief, quote, a new quote replaces the old, pay, request marked paid", async () => {
  await owner();
  const { custom } = await catalog();
  const short = await h.api("POST", "/api/requests", { body: { customer: customer(), brief: "Too short" } });
  assert.equal(short.status, 400);
  const r = await h.api("POST", "/api/requests", { body: { product: custom.slug, customer: customer(), artist_name: "Ada A", project_type: "Album rollout", budget: "Flexible", brief: "We need a six-week rollout plan for an album release in March.", client_key: key() } });
  assert.equal(r.status, 200);
  assert.ok(ownerEmails().some((e) => /New custom request/.test(e.subject) && e.reply_to === "ada@example.test"));
  assert.ok(emailsTo("ada@example.test").some((e) => /received your request/.test(e.subject)));
  const reqId = (await h.api("GET", "/api/admin/requests", { admin: true })).data.rows[0].id;
  assert.equal((await h.api("POST", `/api/admin/requests/${reqId}/quote`, { admin: true, body: { title: "Rollout", amount: "abc" } })).status, 400);
  const q1 = await h.api("POST", `/api/admin/requests/${reqId}/quote`, { admin: true, body: { title: "Rollout plan", amount: "150000", message: "Six weeks." } });
  assert.equal(q1.data.request.status, "quoted");
  const q2 = await h.api("POST", `/api/admin/requests/${reqId}/quote`, { admin: true, body: { title: "Rollout plan v2", amount: "120000" } });
  assert.equal(q2.data.orders.length, 2);
  assert.equal(q2.data.orders[1].status, "cancelled", "the first quote is withdrawn");
  const pub = (await h.api("GET", `/api/requests/${r.data.reference}?t=${r.data.token}`)).data;
  assert.equal(pub.quote.total_kobo, 12000000);
  assert.ok(emailsTo("ada@example.test").filter((e) => /Your quote/.test(e.subject)).length >= 1);
  const retry = await h.api("POST", `/api/orders/${pub.quote.order_reference}/pay`, { body: { t: pub.quote.order_token } });
  await pay({ data: { authorization_url: retry.data.authorization_url, order_reference: pub.quote.order_reference, access_token: pub.quote.order_token } });
  const after = (await h.api("GET", `/api/requests/${r.data.reference}?t=${r.data.token}`)).data;
  assert.equal(after.status, "paid");
  assert.equal((await h.api("POST", `/api/admin/requests/${reqId}/quote`, { admin: true, body: { title: "x", amount: "1000" } })).status, 409);
});

test("contact form and find-my-order: owner alerted, honeypot ignored, links only to the right email", async () => {
  await owner();
  const { service } = await catalog();
  const c = await h.api("POST", "/api/contact", { body: { name: "Tunde", email: "tunde@example.test", topic: "order", subject: "Help", message: "Where is my order please?", reference: "ks-abc123" } });
  assert.equal(c.status, 200);
  const alert = ownerEmails().find((e) => /Customer needs help/.test(e.subject));
  assert.equal(alert.reply_to, "tunde@example.test");
  assert.equal(emailsTo("tunde@example.test").length, 0, "no automatic email to whatever address is typed in");
  await h.api("POST", "/api/contact", { body: { name: "Bot", email: "bot@example.test", message: "Buy cheap stuff now!!", website: "spam.example" } });
  assert.equal((await h.api("GET", "/api/admin/messages", { admin: true })).data.total, 1);

  const placed = await buyService(service);
  const before = emailsTo("ada@example.test").length;
  assert.equal((await h.api("POST", "/api/find", { body: { email: "someone@else.test", reference: placed.data.order_reference } })).data.ok, true);
  assert.equal(emailsTo("someone@else.test").length, 0);
  await h.api("POST", "/api/find", { body: { email: "ADA@example.test", reference: placed.data.order_reference.toLowerCase() } });
  const sent = emailsTo("ada@example.test").slice(before);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].html.includes(placed.data.access_token));
});

test("order workflow: unpaid can't progress, notes and messages, cancel + refund through Paystack", async () => {
  await owner();
  const { service } = await catalog();
  const placed = await buyService(service);
  const id = (await h.api("GET", "/api/admin/orders", { admin: true })).data.rows[0].id;
  assert.equal((await h.api("POST", `/api/admin/orders/${id}/status`, { admin: true, body: { status: "in_progress" } })).status, 409);
  await pay(placed);
  assert.equal((await h.api("POST", `/api/admin/orders/${id}/status`, { admin: true, body: { status: "awaiting_customer" } })).status, 400, "note required");
  const s1 = await h.api("POST", `/api/admin/orders/${id}/status`, { admin: true, body: { status: "awaiting_customer", note: "Send the cover art please." } });
  assert.equal(s1.data.order.status, "awaiting_customer");
  assert.ok(emailsTo("ada@example.test").some((e) => /Awaiting customer/.test(e.subject)));
  await h.api("POST", "/api/admin/notes", { admin: true, body: { entity: "order", id, body: "Called the artist." } });
  const m = await h.api("POST", "/api/admin/message", { admin: true, body: { entity: "order", id, subject: "Quick question", body: "Do you have a press photo?" } });
  assert.equal(m.data.email_status, "sent");
  const pub = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.ok(pub.timeline.some((t) => /press photo/.test(t.note)), "message shows on the customer's page");
  const detail = (await h.api("GET", `/api/admin/orders/${id}`, { admin: true })).data;
  assert.equal(detail.notes.length, 1);
  assert.ok(!pub.timeline.some((t) => /Called the artist/.test(t.note || "")), "internal notes stay private");

  assert.equal((await h.api("POST", `/api/admin/orders/${id}/cancel`, { admin: true, body: {} })).status, 400, "paid cancel needs a reason");
  const cancelled = await h.api("POST", `/api/admin/orders/${id}/cancel`, { admin: true, body: { reason: "Artist asked to cancel." } });
  assert.equal(cancelled.data.order.status, "cancelled");
  assert.ok(cancelled.data.order.needs_attention);
  const refund = await h.api("POST", `/api/admin/orders/${id}/refund`, { admin: true, body: { confirm: true } });
  assert.equal(refund.status, 200, JSON.stringify(refund.data));
  assert.equal(refund.data.order.payment_status, "refund_pending");
  await new Promise((r) => setTimeout(r, 400)); // the test double sends refund.processed shortly after
  const final = (await h.api("GET", `/api/admin/orders/${id}`, { admin: true })).data;
  assert.equal(final.order.payment_status, "refunded");
  assert.equal(final.order.status, "refunded");
  assert.equal((await h.api("POST", `/api/admin/orders/${id}/refund`, { admin: true, body: { confirm: true } })).data.error, "not_refundable");
});

test("unpaid orders expire; a late payment still counts", async () => {
  await owner();
  const { service } = await catalog();
  setNow(Date.now());
  const placed = await buyService(service);
  const ref = paystackRef(placed.data.authorization_url);
  advance(8 * 86_400_000);
  const run = await h.api("POST", "/api/cron/run", { headers: { Authorization: "Bearer test-cron-secret-0123456789" } });
  assert.equal(run.status, 200);
  assert.equal(run.data.result.expired_orders.expired, 1);
  let o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.status, "cancelled");
  await h.paystack.complete(ref, "pay");
  o = (await h.api("GET", `/api/orders/${placed.data.order_reference}?t=${placed.data.access_token}`)).data;
  assert.equal(o.payment_status, "paid");
  assert.equal(o.status, "paid", "reopened because the money arrived");
  assert.equal((await h.api("GET", "/api/cron/run")).status, 401);
});

test("dashboard overview: numbers come from real records only", async () => {
  await owner();
  const { service, digital } = await catalog();
  let ov = (await h.api("GET", "/api/admin/overview", { admin: true })).data;
  assert.equal(ov.revenue.net_kobo, 0);
  assert.equal(ov.orders.created, 0);
  assert.ok(ov.series.every((d) => d.kobo === 0));
  const a = await buyService(service);
  await pay(a);
  await h.api("POST", "/api/checkout", { body: { product: digital.slug, customer: customer({ email: "b@example.test" }), confirmed: true, client_key: key() } });
  ov = (await h.api("GET", "/api/admin/overview", { admin: true })).data;
  assert.equal(ov.revenue.net_kobo, 1500000);
  assert.equal(ov.revenue.paid_orders, 1);
  assert.equal(ov.orders.created, 2);
  assert.equal(ov.outstanding.count, 1);
  assert.equal(ov.outstanding.kobo, 250000);
  assert.equal(ov.customers.paying, 1);
  assert.equal(ov.series.reduce((s, d) => s + d.kobo, 0), 1500000);
  assert.equal(ov.recent_payments.length, 1);
  const range = (await h.api("GET", "/api/admin/overview?from=2020-01-01&to=2020-01-31", { admin: true })).data;
  assert.equal(range.revenue.net_kobo, 0);
  assert.equal(range.series.length, 31);
});

test("content: owner edits business details, socials and FAQs; they show on the site", async () => {
  await owner();
  assert.equal((await h.api("PUT", "/api/admin/settings/socials", { admin: true, body: { instagram: "not a url" } })).status, 400);
  await h.api("PUT", "/api/admin/settings/socials", { admin: true, body: { instagram: "https://instagram.com/kontentsensei" } });
  const s = (await h.api("GET", "/api/admin/settings", { admin: true })).data.settings;
  await h.api("PUT", "/api/admin/settings/business", { admin: true, body: { ...s.business, email: "hello@kontent.test", whatsapp: "08011112222" } });
  await h.api("POST", "/api/admin/faqs", { admin: true, body: { question: "New question?", answer: "New answer." } });
  const site = (await h.api("GET", "/api/site")).data;
  assert.equal(site.socials.instagram, "https://instagram.com/kontentsensei");
  assert.equal(site.business.email, "hello@kontent.test");
  assert.equal(site.business.whatsapp, "+2348011112222");
  assert.ok(site.faqs.some((f) => f.question === "New question?"));
});

test("backup and restore: a full copy restores into an empty database", async () => {
  await owner();
  const { service } = await catalog();
  await pay(await buyService(service));
  const { exportAll, restoreAll } = await import("../lib/backup.js");
  const { openDatabase } = await import("../lib/db.js");
  const data = JSON.parse(JSON.stringify(await exportAll(await h.getDb())));
  assert.equal(data.counts.orders, 1);
  const fresh = await openDatabase("pglite:memory");
  const counts = await restoreAll(fresh, data);
  assert.equal(counts.orders, 1);
  assert.equal(counts.products, 4);
  await assert.rejects(() => restoreAll(fresh, data), /already has data/);
  await fresh.close();
});
