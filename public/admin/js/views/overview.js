// Overview: every number comes from /api/admin/overview for the chosen date range. Nothing here is estimated.
import { api, esc, naira, icon, head, loading, failed, fmtDateTime, relTime, pill, go, isoDaysAgo, lagosToday, statusText, table, bindRows, state } from "../core.js";

const PRESETS = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["month", "This month"], ["year", "12 months"], ["custom", "Custom"]];

function rangeFor(query) {
  const r = query.range || (query.from || query.to ? "custom" : "30");
  const today = lagosToday();
  if (r === "custom") return { r, from: query.from || isoDaysAgo(29), to: query.to || today };
  if (r === "month") return { r, from: `${today.slice(0, 8)}01`, to: today };
  if (r === "year") return { r, from: isoDaysAgo(364), to: today };
  const n = Number(r) || 30;
  return { r: String(n), from: isoDaysAgo(n - 1), to: today };
}

const compact = (kobo) => {
  const n = kobo / 100;
  if (n >= 1e6) return `₦${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `₦${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "")}K`;
  return `₦${Math.round(n)}`;
};
const dayLabel = (key, monthly) => (monthly
  ? new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })
  : new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }));
const longLabel = (key, monthly) => (monthly
  ? new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
  : new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }));

function niceMax(v) {
  if (v <= 0) return 100000; // ₦1,000 so an empty axis still reads sensibly
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// Single-series column chart (revenue per day or month). Bars use the darker brand cyan (#0793B2), which passes 3:1 on white.
function chartHtml(series, monthly, width = 720) {
  const total = series.reduce((s, x) => s + x.kobo, 0);
  if (!total) return `<div class="chart-empty"><div><strong>No paid orders in this period.</strong><br>Revenue appears here as soon as a payment is verified with Paystack.</div></div>`;
  const W = Math.max(280, Math.round(width)), H = 260, L = 52, R = 8, T = 12, B = 28;
  const max = niceMax(Math.max(...series.map((s) => s.kobo)));
  const iw = W - L - R, ih = H - T - B, band = iw / series.length;
  const bw = Math.max(2, Math.min(24, band - 2));
  const y = (v) => T + ih - (v / max) * ih;
  const ticks = [0, .25, .5, .75, 1].map((f) => f * max);
  const every = Math.ceil(series.length / Math.max(2, Math.floor(iw / 70)));
  let bars = "", labels = "";
  series.forEach((s, i) => {
    const cx = L + band * i + band / 2;
    const h = (s.kobo / max) * ih;
    const x0 = cx - bw / 2, base = T + ih, top = base - h, r = Math.min(4, bw / 2, h);
    const shape = h > 0 ? `<path class="bar" d="M${x0},${base}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${base}Z"/>` : "";
    bars += `<rect class="hit" x="${L + band * i}" y="${T}" width="${band}" height="${ih}" tabindex="0" data-i="${i}" aria-label="${esc(`${longLabel(s.key, monthly)}: ${naira(s.kobo)} from ${s.orders} paid order${s.orders === 1 ? "" : "s"}`)}"/>${shape}`;
    if (i % every === 0) labels += `<text class="tick" x="${cx}" y="${H - 8}" text-anchor="middle">${esc(dayLabel(s.key, monthly))}</text>`;
  });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Revenue by ${monthly ? "month" : "day"}">
    <g class="grid">${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>
    ${ticks.map((t) => `<text class="tick" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${compact(t)}</text>`).join("")}
    ${bars}${labels}</svg><div class="chart-tip" hidden></div></div>
    <details class="table-view"><summary>Show as a table</summary><div class="scroll">${table([
      { label: monthly ? "Month" : "Day", cell: (s) => esc(longLabel(s.key, monthly)) },
      { label: "Revenue", cls: "right", cell: (s) => `<span class="num">${naira(s.kobo)}</span>` },
      { label: "Paid orders", cls: "right", cell: (s) => `<span class="num">${s.orders}</span>` },
    ], series.slice().reverse(), null, { cards: false })}</div></details>`;
}

function bindChart(root, series, monthly) {
  const box = root.querySelector(".chart");
  if (!box) return;
  const tip = box.querySelector(".chart-tip");
  const show = (rect) => {
    const s = series[Number(rect.dataset.i)];
    tip.innerHTML = `<b>${naira(s.kobo)}</b><span>${esc(longLabel(s.key, monthly))} · ${s.orders} paid order${s.orders === 1 ? "" : "s"}</span>`;
    const br = rect.getBoundingClientRect(), cr = box.getBoundingClientRect();
    const svgBox = box.querySelector("svg").getBoundingClientRect();
    const x = Math.min(Math.max(br.left + br.width / 2 - cr.left, 90), cr.width - 90);
    tip.style.left = `${x}px`;
    tip.style.top = `${svgBox.top - cr.top + 24}px`;
    tip.hidden = false;
  };
  box.querySelectorAll(".hit").forEach((r) => {
    r.addEventListener("pointerenter", () => show(r));
    r.addEventListener("focus", () => show(r));
    r.addEventListener("pointerleave", () => { tip.hidden = true; });
    r.addEventListener("blur", () => { tip.hidden = true; });
  });
}

const tile = ({ label, value, note = "", href = "", hero = false }) => {
  const tag = href ? "a" : "div";
  return `<${tag} class="stat${hero ? " stat-hero" : ""}"${href ? ` href="${href}"` : ""}><div class="label">${esc(label)}</div><div class="value">${value}</div>${note ? `<div class="note">${note}</div>` : ""}</${tag}>`;
};

function systemHtml(sys, liveProducts) {
  const items = [
    sys.paystack === "live" ? ["ok", "Live payments are on", "Customers pay real money through Paystack."]
      : sys.paystack === "test" ? ["warn", "Paystack is in test mode", "No real money is collected. Add your live keys before launch (see the go-live checklist)."]
      : sys.paystack === "custom" ? ["warn", "Paystack key not recognised", "The secret key should start with sk_live_ or sk_test_."]
      : ["warn", "Payments are off", "Add PAYSTACK_SECRET_KEY and PAYSTACK_PUBLIC_KEY in the hosting settings."],
    sys.email ? ["ok", "Emails are set up", "Order and status emails go out through Resend."] : ["warn", "Emails aren't being sent", "Add RESEND_API_KEY and EMAIL_FROM in the hosting settings."],
    sys.storage === "blob" ? ["ok", "File storage is connected", "Uploads are kept in private Vercel Blob storage."] : sys.storage === "local" ? ["warn", "Using local test storage", "Connect Vercel Blob (BLOB_READ_WRITE_TOKEN) before launch."] : ["warn", "File uploads are off", "Connect Vercel Blob so artists can upload releases."],
    sys.owner_emails ? ["ok", "Alerts have somewhere to go", "New orders and messages are emailed to you."] : ["warn", "No email for alerts", "Add one in Settings → Notifications."],
    sys.contact_set ? ["ok", "Contact details are on the site", ""] : ["warn", "No contact details on the site", "Add your email, WhatsApp or phone in Website content → Business & contact."],
    liveProducts > 0 ? ["ok", `${liveProducts} product${liveProducts === 1 ? "" : "s"} on sale`, ""] : ["warn", "Nothing is on sale", "Add a product, or make one available, in Products."],
  ];
  return `<ul class="status-list">${items.map(([tone, t, d]) => `<li class="${tone}">${icon(tone === "ok" ? "check" : "alert")}<div><strong>${esc(t)}</strong>${d ? `<span>${esc(d)}</span>` : ""}</div></li>`).join("")}</ul>`;
}

const ENTITY_HREF = { order: "orders", submission: "distribution", request: "requests", message: "messages", customer: "customers" };

export async function overview(el, { query }) {
  const range = rangeFor(query);
  el.innerHTML = `${head({ title: `Hello, ${state.user.name.split(" ")[0]}`, sub: "Your business at a glance. Every figure comes from real orders and payments." })}
    <form class="filters" data-range>
      <div class="field"><span class="label" style="font-size:.78rem;color:var(--muted)">Period</span><div class="seg" role="group" aria-label="Period">${PRESETS.map(([v, l]) => `<button type="button" data-r="${v}" aria-pressed="${range.r === v}">${l}</button>`).join("")}</div></div>
      <div class="field" data-custom${range.r === "custom" ? "" : " hidden"}><label for="o-from">From</label><input class="input" id="o-from" type="date" name="from" value="${range.from}" max="${lagosToday()}"></div>
      <div class="field" data-custom${range.r === "custom" ? "" : " hidden"}><label for="o-to">To</label><input class="input" id="o-to" type="date" name="to" value="${range.to}" max="${lagosToday()}"></div>
    </form><div data-body>${loading()}</div>`;
  const form = el.querySelector("[data-range]");
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-r]");
    if (!b) return;
    if (b.dataset.r === "custom") { form.querySelectorAll("[data-custom]").forEach((f) => { f.hidden = false; }); form.querySelectorAll("[data-r]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); return; }
    go("/", b.dataset.r === "30" ? {} : { range: b.dataset.r }, { replace: true });
  });
  form.addEventListener("change", () => {
    const from = form.from.value, to = form.to.value;
    if (from && to && from <= to) go("/", { range: "custom", from, to }, { replace: true });
  });

  const body = el.querySelector("[data-body]");
  let d;
  try { d = await api(`/api/admin/overview?from=${range.from}&to=${range.to}`); }
  catch (err) { return failed(body, err, () => overview(el, { query })); }
  const monthly = d.range.monthly;
  const periodName = range.r === "custom" ? `${d.range.from} to ${d.range.to}` : PRESETS.find(([v]) => v === range.r)?.[1].toLowerCase();

  body.innerHTML = `
    ${d.attention.length ? `<div class="notice warn" style="margin-bottom:18px">${icon("alert")}<div><strong>${d.attention.length} order${d.attention.length === 1 ? " needs" : "s need"} your attention</strong>
      <ul class="a-list" style="margin-top:6px">${d.attention.map((o) => `<li><div><a class="t" href="#/orders/${o.id}">${esc(o.reference)}</a> · ${esc(o.customer_name)}<div class="d">${esc(o.needs_attention)}</div></div><span class="small">${relTime(o.updated_at)}</span></li>`).join("")}</ul></div></div>` : ""}
    <div class="stats">
      ${tile({ hero: true, label: `Revenue, ${periodName}`, value: naira(d.revenue.net_kobo), note: `${d.revenue.paid_orders} paid order${d.revenue.paid_orders === 1 ? "" : "s"}${d.revenue.refunded_kobo ? ` · ${naira(d.revenue.gross_kobo)} taken, ${naira(d.revenue.refunded_kobo)} refunded` : ""}` })}
      ${tile({ label: "This month so far", value: naira(d.month.net_kobo), note: "After refunds" })}
      ${tile({ label: "Orders placed", value: d.orders.created, note: `${d.orders.completed} completed in this period` })}
      ${tile({ label: "Open orders now", value: d.orders.open, note: d.orders.awaiting_customer ? `${d.orders.awaiting_customer} waiting on the customer` : "Paid and being worked on", href: "#/orders?status=open" })}
      ${tile({ label: "Releases to review", value: d.submissions.to_review, note: d.submissions.action_required ? `${d.submissions.action_required} waiting on artists` : `${d.submissions.in_progress} in progress`, href: "#/distribution?status=submitted" })}
      ${tile({ label: "Custom requests", value: d.requests.open, note: `${d.requests.quoted} quote${d.requests.quoted === 1 ? "" : "s"} awaiting payment`, href: "#/requests" })}
      ${tile({ label: "New messages", value: d.messages.new, href: "#/messages?status=new" })}
      ${tile({ label: "New customers", value: d.customers.new, note: `${d.customers.paying} paid in this period`, href: "#/customers" })}
      ${tile({ label: "Unpaid checkouts", value: d.outstanding.count, note: d.outstanding.count ? `${naira(d.outstanding.kobo)} started but not paid yet` : "None waiting", href: "#/orders?payment=unpaid" })}
    </div>
    <div class="a-card"><div class="card-head"><h2>Revenue by ${monthly ? "month" : "day"}</h2><span class="small muted">${esc(d.range.from)} to ${esc(d.range.to)} · Lagos time · after refunds</span></div><div data-chart></div></div>
    <div class="a-grid-2 gap-top">
      <div class="a-card"><div class="card-head"><h2>Latest payments</h2><a class="small" href="#/payments">All payments</a></div>${d.recent_payments.length ? `<ul class="a-list">${d.recent_payments.map((p) => `<li><div><a class="t" href="#/orders/${p.order_id}">${esc(p.customer_name)}</a><div class="d">${esc(p.items || p.order_reference)} · ${fmtDateTime(p.paid_at)}</div></div><span class="num" style="font-weight:800">${naira(p.paid_amount_kobo ?? p.amount_kobo)}</span></li>`).join("")}</ul>` : `<p class="muted">No payments yet.</p>`}</div>
      <div class="a-card"><h2>Recent activity</h2>${d.recent_activity.length ? `<ul class="a-list">${d.recent_activity.map((a) => {
        const href = ENTITY_HREF[a.entity_type] ? `#/${ENTITY_HREF[a.entity_type]}/${a.entity_id}` : "";
        const what = a.kind === "status" ? `${statusText(a.from_value) ? `${esc(statusText(a.from_value))} → ` : ""}${esc(a.to_label || statusText(a.to_value))}` : a.kind === "created" ? `New ${esc(a.entity_type === "submission" ? "release" : a.entity_type)}` : esc(statusText(a.kind));
        return `<li><div>${href ? `<a class="t" href="${href}">${esc(a.label || a.entity_type)}</a>` : `<span class="t">${esc(a.label || a.entity_type)}</span>`}<div class="d">${what}${a.note && a.kind !== "status" ? ` · ${esc(a.note.slice(0, 80))}` : ""}</div></div><span class="small muted nowrap">${relTime(a.created_at)}</span></li>`;
      }).join("")}</ul>` : `<p class="muted">Nothing has happened yet.</p>`}</div>
    </div>
    <div class="a-card gap-top"><h2>Set-up check</h2>${systemHtml(d.system, d.live_products)}</div>`;
  // The chart is drawn at its real pixel width (so text never stretches) and redrawn when that width changes.
  const holder = body.querySelector("[data-chart]");
  let lastW = 0;
  const draw = () => {
    const w = holder.clientWidth;
    if (!w || Math.abs(w - lastW) < 2) return;
    lastW = w;
    const open = holder.querySelector("details.table-view")?.open;
    holder.innerHTML = chartHtml(d.series, monthly, w);
    if (open) holder.querySelector("details.table-view").open = true;
    bindChart(holder, d.series, monthly);
  };
  draw();
  const ro = new ResizeObserver(() => draw());
  ro.observe(holder);
  window.addEventListener("hashchange", () => ro.disconnect(), { once: true });
  bindRows(body);
}

