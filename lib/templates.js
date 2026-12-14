// Email content: branded, single-column, inline-styled HTML that survives email clients, plus a text version.
import { esc } from "./http.js";
import { naira } from "./money.js";
import { ORDER_STATUS } from "./orders.js";

const CYAN = "#08A8CB";
const CYAN_INK = "#04738C";
const NAVY = "#072852";
const NIGHT = "#041325";
const INK = "#0A1626";
const MUTED = "#4A5A6E";
const LINE = "#DCE6EE";
const PAPER = "#F0F6F9";

export const SUBMISSION_STATUS = {
  payment_pending: "Payment pending", submitted: "Submitted", under_review: "Under review", action_required: "Action required",
  approved: "Approved", processing: "Processing", completed: "Completed", rejected: "Rejected",
};
export const REQUEST_STATUS = { new: "New", reviewing: "Reviewing", quoted: "Quote sent", paid: "Paid", declined: "Declined", closed: "Closed" };

const name = (s) => s.business.name || "KONTENT SENSEI";
const lines = (t) => esc(t).replace(/\n/g, "<br>");

function detailTable(rows) {
  return `<table role="presentation" width="100%" style="border-collapse:collapse;margin:10px 0">${rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `
    <tr><td style="padding:8px 14px 8px 0;color:${MUTED};vertical-align:top;white-space:nowrap;font-size:14px;border-bottom:1px solid ${LINE}">${esc(k)}</td>
    <td style="padding:8px 0;color:${INK};font-size:14px;border-bottom:1px solid ${LINE}">${lines(v)}</td></tr>`).join("")}</table>`;
}
const textTable = (rows) => rows.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `${k}: ${v}`).join("\n");

function itemsBlock(order, items) {
  const rows = items.map((i) => [`${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.product_name}${i.package_name ? ` (${i.package_name})` : ""}`, naira(i.line_total_kobo)]);
  if (order.discount_kobo > 0) rows.push(["Discount", `−${naira(order.discount_kobo)}`]);
  rows.push(["Total", naira(order.total_kobo)]);
  return {
    html: `<table role="presentation" width="100%" style="border-collapse:collapse;margin:8px 0">${rows.map(([k, v], i) => `<tr>
      <td style="padding:9px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${INK};${i === rows.length - 1 ? "font-weight:700" : ""}">${esc(k)}</td>
      <td style="padding:9px 0;border-bottom:1px solid ${LINE};font-size:14px;text-align:right;white-space:nowrap;color:${INK};${i === rows.length - 1 ? "font-weight:700" : ""}">${esc(v)}</td></tr>`).join("")}</table>`,
    text: rows.map(([k, v]) => `- ${k}: ${v}`).join("\n"),
  };
}

function layout(settings, { eyebrow, heading, intro, body = "", button, note }) {
  const brand = name(settings);
  const contact = [settings.business.email, settings.business.whatsapp && `WhatsApp ${settings.business.whatsapp}`].filter(Boolean).join(" · ");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;background:${PAPER};padding:18px 0">
  <div style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:${INK}">
    <div style="background:${NIGHT};padding:20px 26px">
      <span style="display:inline-block;width:10px;height:22px;background:${CYAN};border-radius:3px;vertical-align:middle;margin-right:4px"></span><span style="display:inline-block;width:10px;height:14px;background:${CYAN};border-radius:3px;vertical-align:middle;margin-right:10px;opacity:.7"></span><span style="color:#ffffff;font-size:17px;font-weight:700;letter-spacing:2px;vertical-align:middle">${esc(brand.toUpperCase())}</span>
    </div>
    <div style="height:4px;background:${CYAN}"></div>
    <div style="padding:26px">
      ${eyebrow ? `<div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${CYAN_INK};font-weight:700;margin-bottom:8px">${esc(eyebrow)}</div>` : ""}
      <h1 style="font-size:23px;line-height:1.25;margin:0 0 12px;color:${NAVY}">${esc(heading)}</h1>
      ${intro ? `<p style="margin:0 0 16px;color:${MUTED};font-size:15px;line-height:1.6">${lines(intro)}</p>` : ""}
      ${body}
      ${button ? `<p style="margin:24px 0 6px"><a href="${esc(button.href)}" style="background:${CYAN};color:${NIGHT};padding:14px 24px;border-radius:999px;text-decoration:none;display:inline-block;font-weight:700;font-size:15px">${esc(button.label)}</a></p>` : ""}
      ${note ? `<p style="margin:18px 0 0;color:${MUTED};font-size:13px;line-height:1.5">${lines(note)}</p>` : ""}
    </div>
    <div style="padding:16px 26px;background:${PAPER};color:${MUTED};font-size:12px;line-height:1.6">${esc(brand)}${contact ? ` · ${esc(contact)}` : ""}</div>
  </div></body></html>`;
}

function msg(settings, subject, parts, textBody) {
  return { subject, html: layout(settings, parts), text: `${parts.heading}\n\n${parts.intro ? parts.intro + "\n\n" : ""}${textBody}${parts.button ? `\n\n${parts.button.label}: ${parts.button.href}` : ""}\n\n${name(settings)}` };
}

const orderLink = (origin, o) => `${origin}/order?ref=${encodeURIComponent(o.reference)}&t=${encodeURIComponent(o.access_token)}`;
const subLink = (origin, s) => `${origin}/submission?ref=${encodeURIComponent(s.reference)}&t=${encodeURIComponent(s.access_token)}`;
const reqLink = (origin, r) => `${origin}/request/status?ref=${encodeURIComponent(r.reference)}&t=${encodeURIComponent(r.access_token)}`;
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";

// ---------------------------------------------------------------- customer emails
export function orderPaid(ctx) {
  const { settings, order, items, origin } = ctx;
  const it = itemsBlock(order, items);
  const digital = items.some((i) => i.product_type === "digital") && order.status === "completed";
  const preparing = items.some((i) => i.product_type === "digital") && !digital;
  const intro = digital
    ? `Thanks, ${firstName(order.customer_name)}. Your payment is confirmed and your purchase is ready. Open your order to download your files and see any access instructions.`
    : preparing
      ? `Thanks, ${firstName(order.customer_name)}. Your payment is confirmed. We're getting your files ready and will email you as soon as you can download them.`
    : order.kind === "quote"
      ? `Thanks, ${firstName(order.customer_name)}. Your payment for the custom package is confirmed. We'll be in touch as the work moves along.`
      : `Thanks, ${firstName(order.customer_name)}. Your payment is confirmed and your order is with our team. We'll email you each time its status changes.`;
  const delivery = items.map((i) => i.delivery_period).filter(Boolean)[0];
  const body = detailTable([["Order", order.reference], ["Paid", naira(order.total_kobo)], ["Estimated delivery", delivery]]) + it.html;
  return msg(settings, `Payment received: order ${order.reference} confirmed`, { eyebrow: "Payment received", heading: digital ? "Your purchase is ready" : "Your order is confirmed", intro, body, button: { label: digital ? "Open your downloads" : "View your order", href: orderLink(origin, order) }, note: "Keep this email: the button opens your order page, where you can follow progress." },
    `${textTable([["Order", order.reference], ["Paid", naira(order.total_kobo)], ["Estimated delivery", delivery]])}\n\n${it.text}`);
}

export function submissionReceived(ctx) {
  const { settings, order, submission, tracks, origin } = ctx;
  const rows = [["Submission", submission.reference], ["Release", `${submission.release_title} (${submission.release_type.toUpperCase()})`], ["Artist", submission.artist_name], ["Tracks", String(tracks.length)], ["Release date", submission.release_date], ["Payment", order ? `${naira(order.total_kobo)} · order ${order.reference}` : ""]];
  return msg(settings, `Release received: ${submission.release_title} (${submission.reference})`, {
    eyebrow: "Distribution submission", heading: "We've received your release",
    intro: `Thanks, ${firstName(submission.artist_name)}. Your payment is confirmed and your submission is now with our team for review. Payment doesn't mean the release is approved yet: if anything needs changing, we'll email you with exactly what to fix.`,
    body: detailTable(rows), button: { label: "Track your submission", href: subLink(origin, submission) },
  }, textTable(rows));
}

const ORDER_STATUS_COPY = {
  processing: "We've started processing your order.",
  in_progress: "Work on your order is in progress.",
  awaiting_customer: "We need something from you to continue. Please see the note below or reply to this email.",
  completed: "Your order is complete. Thank you for working with us.",
  cancelled: "Your order has been cancelled.",
  refunded: "Your payment has been refunded through Paystack. Depending on your bank it can take a few working days to show.",
};

export function orderStatus(ctx) {
  const { settings, order, origin, payload } = ctx;
  const label = ORDER_STATUS[payload.status] || payload.status;
  const body = detailTable([["Order", order.reference], ["Status", label]]) + (payload.note ? `<div style="background:${PAPER};border-left:4px solid ${CYAN};padding:12px 14px;border-radius:8px;font-size:14px;line-height:1.6;margin-top:12px">${lines(payload.note)}</div>` : "");
  return msg(settings, `Order ${order.reference}: ${label}`, { eyebrow: "Order update", heading: label, intro: ORDER_STATUS_COPY[payload.status] || "", body, button: { label: "View your order", href: orderLink(origin, order) } },
    `${textTable([["Order", order.reference], ["Status", label]])}${payload.note ? `\n\n${payload.note}` : ""}`);
}

const SUB_COPY = {
  under_review: "Our team is now reviewing your release.",
  action_required: "Your release needs a few changes before we can continue. Open your submission to see what to fix, update it and send it back.",
  approved: "Good news: your release has passed our review.",
  processing: "Your release is being processed.",
  completed: "Your release submission is complete.",
  rejected: "We're unable to take this release forward. The reason is below.",
};

export function submissionStatus(ctx) {
  const { settings, submission, origin, payload } = ctx;
  const label = SUBMISSION_STATUS[payload.status] || payload.status;
  const note = payload.message;
  const body = detailTable([["Submission", submission.reference], ["Release", submission.release_title], ["Status", label]]) + (note ? `<div style="background:${PAPER};border-left:4px solid ${payload.status === "rejected" || payload.status === "action_required" ? "#FF6F4F" : CYAN};padding:12px 14px;border-radius:8px;font-size:14px;line-height:1.6;margin-top:12px">${lines(note)}</div>` : "");
  return msg(settings, `${submission.release_title}: ${label} (${submission.reference})`, { eyebrow: "Release update", heading: label, intro: SUB_COPY[payload.status] || "", body, button: { label: payload.status === "action_required" ? "Update your submission" : "View your submission", href: subLink(origin, submission) } },
    `${textTable([["Submission", submission.reference], ["Release", submission.release_title], ["Status", label]])}${note ? `\n\n${note}` : ""}`);
}

export function requestReceived(ctx) {
  const { settings, request, origin } = ctx;
  return msg(settings, `We've received your request (${request.reference})`, {
    eyebrow: "Custom request", heading: "Thanks, your brief is in",
    intro: `Hi ${firstName(request.name)}, we've received your request. We'll review it and email you a quote with a secure payment link.`,
    body: detailTable([["Reference", request.reference], ["Project", request.project_type]]), button: { label: "View your request", href: reqLink(origin, request) },
  }, textTable([["Reference", request.reference], ["Project", request.project_type]]));
}

export function quoteSent(ctx) {
  const { settings, request, order, origin } = ctx;
  const rows = [["Quote", request.quote_title], ["Amount", naira(order.total_kobo)], ["Reference", order.reference], ["Valid until", order.expires_at ? new Date(order.expires_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }) : ""]];
  return msg(settings, `Your quote from ${name(settings)}: ${request.quote_title}`, {
    eyebrow: "Your quote", heading: request.quote_title,
    intro: `Hi ${firstName(request.name)}, here is our quote for your request ${request.reference}.`,
    body: detailTable(rows) + (request.quote_message ? `<p style="font-size:14px;line-height:1.6;margin:14px 0 0">${lines(request.quote_message)}</p>` : ""),
    button: { label: `Review and pay ${naira(order.total_kobo)}`, href: orderLink(origin, order) },
    note: "Payment is taken securely by Paystack. If you have questions about the quote, just reply to this email.",
  }, `${textTable(rows)}${request.quote_message ? `\n\n${request.quote_message}` : ""}`);
}

export function directMessage(ctx) {
  const { settings, payload, origin, link } = ctx;
  return msg(settings, payload.subject || `A message from ${name(settings)}`, {
    eyebrow: payload.reference ? `About ${payload.reference}` : "Message", heading: payload.subject || "A message from our team",
    body: `<p style="font-size:15px;line-height:1.65;margin:0">${lines(payload.body)}</p>`,
    button: link ? { label: "Open the details", href: origin + link } : null,
  }, payload.body);
}

export function accessLink(ctx) {
  const { settings, payload, origin } = ctx;
  return msg(settings, `Your link for ${payload.reference}`, {
    eyebrow: "Find my order", heading: "Here's your secure link",
    intro: `Here is your secure link to ${payload.reference}. Keep it to yourself: anyone with this link can see the details. If you didn't ask for it, you can ignore this email.`,
    button: { label: `Open ${payload.reference}`, href: origin + payload.path },
  }, "");
}

// ---------------------------------------------------------------- owner emails
const adminLink = (origin, path) => `${origin}/admin#${path}`;

export function ownerOrderPaid(ctx) {
  const { settings, order, items, origin, payload } = ctx;
  const it = itemsBlock(order, items);
  const rows = [["Order", order.reference], ["Customer", `${order.customer_name}${payload.new_customer ? " (new customer)" : ""}`], ["Email", order.customer_email], ["Phone", order.customer_phone], ["Paid", naira(order.total_kobo)], ["Paystack reference", payload.payment_reference]];
  const intake = (order.intake || []).map((a) => [a.label, a.value]);
  return msg(settings, `New paid order ${order.reference}: ${naira(order.total_kobo)}${payload.new_customer ? " (new customer)" : ""}`, {
    eyebrow: "New purchase", heading: `${items[0]?.product_name || "Order"}: ${naira(order.total_kobo)}`,
    intro: "A payment was verified with Paystack and the order is ready for you.",
    body: detailTable(rows) + it.html + (intake.length ? `<h2 style="font-size:16px;margin:18px 0 4px;color:${NAVY}">Brief</h2>${detailTable(intake)}` : "") + (order.customer_note ? `<p style="font-size:14px;line-height:1.6"><b>Note from the customer:</b><br>${lines(order.customer_note)}</p>` : ""),
    button: { label: "Open in dashboard", href: adminLink(origin, `orders/${order.id}`) },
  }, `${textTable(rows)}\n\n${it.text}${intake.length ? `\n\nBrief:\n${textTable(intake)}` : ""}`);
}

export function ownerSubmission(ctx) {
  const { settings, submission, tracks, order, origin, payload } = ctx;
  const rows = [["Submission", submission.reference], ["Artist", submission.artist_name], ["Email", submission.email], ["Release", `${submission.release_title} (${submission.release_type.toUpperCase()})`], ["Genre", submission.primary_genre], ["Release date", submission.release_date], ["Tracks", tracks.map((t) => `${t.track_number}. ${t.title}`).join("\n")], ["Package", submission.service_name], ["Payment", order ? `${naira(order.total_kobo)} verified · order ${order.reference}` : ""]];
  const updated = payload.kind === "resubmitted";
  return msg(settings, updated ? `Release updated after changes: ${submission.release_title} (${submission.reference})` : `New release submission: ${submission.release_title} (${submission.reference})`, {
    eyebrow: updated ? "Submission updated" : "New distribution submission", heading: `${submission.artist_name}: ${submission.release_title}`,
    intro: updated ? `The artist sent the submission back (revision ${submission.revision}).${submission.artist_message ? `\n\nTheir note: ${submission.artist_message}` : ""}` : "A new release is waiting for review. Payment has been verified.",
    body: detailTable(rows), button: { label: "Review in dashboard", href: adminLink(origin, `distribution/${submission.id}`) },
  }, textTable(rows));
}

export function ownerRequest(ctx) {
  const { settings, request, origin } = ctx;
  const rows = [["Reference", request.reference], ["Name", request.name], ["Email", request.email], ["Phone", request.phone], ["Artist / brand", request.artist_name], ["Project", request.project_type], ["Budget", request.budget], ["Timeline", request.timeline], ["Goals", request.goals], ["Links", request.links], ["Brief", request.brief]];
  return msg(settings, `New custom request ${request.reference}: ${request.project_type || request.name}`, { eyebrow: "Custom request", heading: `New request from ${request.name}`, intro: "Review the brief and send a quote from the dashboard.", body: detailTable(rows), button: { label: "Open request", href: adminLink(origin, `requests/${request.id}`) } }, textTable(rows));
}

export function ownerMessage(ctx) {
  const { settings, message, origin } = ctx;
  const rows = [["From", message.name], ["Email", message.email], ["Phone", message.phone], ["Topic", message.topic], ["Reference", message.related_reference], ["Subject", message.subject], ["Message", message.body]];
  return msg(settings, `Customer needs help: ${message.subject || message.topic} (${message.name})`, { eyebrow: "New message", heading: message.subject || "A customer needs help", body: detailTable(rows), button: { label: "Open in dashboard", href: adminLink(origin, `messages/${message.id}`) }, note: "Replying to this email goes straight to the customer." }, textTable(rows));
}

export function ownerCustomer(ctx) {
  const { settings, customer, origin } = ctx;
  const rows = [["Name", customer.name], ["Email", customer.email], ["Phone", customer.phone], ["Country", customer.country]];
  return msg(settings, `New customer: ${customer.name}`, { eyebrow: "New customer", heading: customer.name, body: detailTable(rows), button: { label: "View customer", href: adminLink(origin, `customers/${customer.id}`) } }, textTable(rows));
}

export function ownerAlert(ctx) {
  const { settings, origin, payload } = ctx;
  return msg(settings, `Needs attention: ${payload.title}`, { eyebrow: "Needs attention", heading: payload.title, intro: payload.message, button: payload.path ? { label: "Open in dashboard", href: adminLink(origin, payload.path) } : null }, "");
}

export function testEmail(ctx) {
  return msg(ctx.settings, `Test email from ${name(ctx.settings)}`, { eyebrow: "Test", heading: "Email is working", intro: "This is a test from your dashboard. Order confirmations and owner alerts will look like this." }, "");
}
