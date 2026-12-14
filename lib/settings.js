// Business settings and website content, stored as one JSON document per section in `settings`.
// Defaults hold only facts from the brief and descriptions of how the platform works. Contact details,
// social links and owner emails start EMPTY and stay hidden on the site until the owner fills them in.
import { getDb } from "./db.js";
import { bad, int, isEmail, normPhone, str } from "./http.js";
import { emailConfig } from "./config.js";

export const GENRES = [
  "Afrobeats", "Afro-fusion", "Afro-pop", "Afro House", "Amapiano", "Alté", "Highlife", "Fuji", "Jùjú", "Gospel",
  "Hip-Hop/Rap", "R&B/Soul", "Pop", "Dancehall", "Reggae", "Electronic", "House", "Jazz", "Rock", "Alternative",
  "Country", "Classical", "Instrumental", "Spoken Word", "Children's Music", "World", "Other",
];

export const SOCIAL_KEYS = ["instagram", "x", "tiktok", "youtube", "facebook", "linkedin", "spotify", "apple_music", "audiomack", "boomplay", "soundcloud"];

export const DEFAULTS = {
  business: { name: "KONTENT SENSEI", tagline: "Music marketing, promotion and distribution.", email: "", whatsapp: "", phone: "" },
  socials: Object.fromEntries(SOCIAL_KEYS.map((k) => [k, ""])),
  home: {
    hero_eyebrow: "Music marketing · Promotion · Distribution",
    hero_title: "Release it right. Then make it move.",
    hero_highlight: "make it move",
    hero_text: "KONTENT SENSEI helps independent artists, labels and music teams distribute their releases, promote them and grow the audience behind them, with clear packages you can buy online and follow from brief to delivery.",
    hero_image_id: null,
    primary_cta: "Explore services",
    secondary_cta: "Submit a release",
    featured_title: "Featured services",
    featured_text: "Ready-to-buy packages. Each one shows what's included, what we need from you and how long it takes.",
    distribution_title: "Distribution, handled with care",
    distribution_text: "Submit your single, EP or album through our release portal: artist details, credits, audio and artwork in one place. Our team reviews every submission and keeps you updated at each stage, from review to completion.",
    marketing_title: "Marketing and promotion built around the record",
    marketing_text: "Choose a ready-made package or ask for a custom plan. Tell us about the music, the audience and the goal, and we take it from brief to delivery while you follow the progress online.",
    digital_title: "Digital products",
    digital_text: "Resources for artists and music teams, available to download as soon as your payment is confirmed.",
    how_title: "How it works",
    how_steps: [
      { title: "Choose a service", text: "Browse the packages and pick the one that fits your release or your goal." },
      { title: "Share the details", text: "Complete the short brief or the release form so we have everything we need." },
      { title: "Pay securely", text: "Check out with Paystack. You get an order reference and a confirmation email straight away." },
      { title: "Follow the progress", text: "Track your order or submission online and get an email each time its status changes." },
    ],
    about_title: "About KONTENT SENSEI",
    about_text: "KONTENT SENSEI is a music marketing, promotion and distribution business working with independent artists, upcoming and established musicians, record labels, managers and music executives.\n\nWe sell ready-to-buy services and digital products, take care of release submissions, and put together custom campaigns for artists and teams who need something tailored.",
    about_image_id: null,
    why_title: "Why work with KONTENT SENSEI",
    why_points: [
      { title: "Made for music", text: "Every service is shaped around releases, artists, labels and the people who manage them." },
      { title: "Clear before you pay", text: "Each package lists what is included, what we need from you and the expected delivery time." },
      { title: "One place for everything", text: "Your brief, files, payment and updates sit together under one reference you can track." },
      { title: "Secure payments", text: "Checkout runs on Paystack, and work starts only after your payment is confirmed." },
      { title: "Real review", text: "People on our team check every distribution submission and tell you clearly if anything needs fixing." },
    ],
    faq_title: "Questions, answered",
    contact_title: "Talk to us",
    contact_text: "Questions about a service, a release or an order? Send a message and we will get back to you.",
  },
  footer: { text: "Music marketing, promotion and distribution for artists, labels and music teams." },
  seo: { description: "KONTENT SENSEI: music marketing, promotion and distribution. Buy services and digital products online and submit your releases through our distribution portal." },
  policies: {
    privacy: "This website collects the details you give us when you place an order, submit a release, request a quote or send a message: your name, email address, phone number and country, the information and files you provide for the work, and a record of your payments.\n\nWe use these details to deliver what you ordered, to contact you about it and to keep business and payment records. Payments are handled by Paystack; we never see or store your card details. Emails are sent through our email provider, and files you upload are kept in private storage that only our team can open.\n\nTo ask about the information we hold about you, or to have it corrected or deleted where the law allows, contact us using the details on our contact page.",
    terms: "",
  },
  notifications: {
    owner_emails: "",
    new_order: true,
    new_submission: true,
    new_request: true,
    new_message: true,
    new_customer: false,
    customer_order_status: { processing: true, in_progress: true, awaiting_customer: true, completed: true, cancelled: true, refunded: true },
    customer_submission_status: { under_review: true, approved: true, processing: true, completed: true, rejected: true },
  },
  distribution: {
    genres: GENRES,
    min_lead_days: 7,
    guidelines: "Audio: WAV or FLAC preferred (MP3 and AIFF accepted), one file per track.\nArtwork: square JPG or PNG, 3000 × 3000 pixels recommended (1400 × 1400 is the minimum we accept).\nCredits: list every songwriter and producer by their real or professional name.",
  },
  commerce: { quote_valid_days: 14, unpaid_expiry_days: 7, download_days: 30 },
};

const SECTIONS = Object.keys(DEFAULTS);

function merge(def, val) {
  if (Array.isArray(def)) return Array.isArray(val) ? val : def;
  if (def && typeof def === "object") {
    const out = {};
    for (const k of Object.keys(def)) out[k] = val && typeof val === "object" && k in val ? merge(def[k], val[k]) : def[k];
    return out;
  }
  return val === undefined ? def : val;
}

export async function getSettings(q) {
  const run = q || (await getDb()).query;
  const { rows } = await run(`SELECT key, value FROM settings`);
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(SECTIONS.map((s) => [s, merge(DEFAULTS[s], stored[s])]));
}

export function ownerRecipients(settings) {
  const list = String(settings.notifications.owner_emails || "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(isEmail);
  const fallback = emailConfig().ownerEmailEnv;
  if (!list.length && isEmail(fallback)) list.push(fallback.toLowerCase());
  return [...new Set(list)].slice(0, 5);
}

// ---------- validation ----------
const httpsUrl = (v, field) => {
  const s = str(v, 300);
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") throw new Error();
    return u.toString();
  } catch {
    throw bad("invalid_url", "Use a full link that starts with https://", { field });
  }
};
const text = (v, max, field, required = false) => {
  const s = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "";
  if (required && !s) throw bad("required", "This can't be empty.", { field });
  return s;
};
const flag = (v, def) => (typeof v === "boolean" ? v : def);

async function imageIdOrNull(v, field) {
  if (v === null || v === undefined || v === "") return null;
  const id = int(v);
  if (!Number.isInteger(id) || id < 1) throw bad("invalid_image", "That image isn't valid.", { field });
  const { query } = await getDb();
  const { rows } = await query(`SELECT 1 FROM media WHERE id = $1`, [id]);
  if (!rows.length) throw bad("invalid_image", "That image no longer exists. Upload it again.", { field });
  return id;
}

const VALIDATORS = {
  async business(v) {
    const email = str(v.email, 254).toLowerCase();
    if (email && !isEmail(email)) throw bad("invalid_email", "Enter a valid email address.", { field: "email" });
    // Nigerian numbers typed locally (0801…) are stored in international form, which wa.me links need.
    const intl = (n) => (/^0\d{10}$/.test(n) ? `+234${n.slice(1)}` : n);
    const whatsapp = v.whatsapp ? intl(normPhone(v.whatsapp)) : "";
    if (v.whatsapp && !whatsapp) throw bad("invalid_phone", "Enter the WhatsApp number with its country code, e.g. +234…", { field: "whatsapp" });
    const phone = v.phone ? intl(normPhone(v.phone)) : "";
    if (v.phone && !phone) throw bad("invalid_phone", "Enter a valid phone number.", { field: "phone" });
    return { name: text(v.name, 80, "name", true), tagline: text(v.tagline, 160, "tagline"), email, whatsapp, phone };
  },
  async socials(v) {
    return Object.fromEntries(SOCIAL_KEYS.map((k) => [k, httpsUrl(v[k], k)]));
  },
  async home(v) {
    const d = DEFAULTS.home;
    const steps = Array.isArray(v.how_steps) ? v.how_steps.slice(0, 6).map((s, i) => ({ title: text(s?.title, 60, `how_steps.${i}.title`, true), text: text(s?.text, 240, `how_steps.${i}.text`) })) : d.how_steps;
    const points = Array.isArray(v.why_points) ? v.why_points.slice(0, 8).map((s, i) => ({ title: text(s?.title, 60, `why_points.${i}.title`, true), text: text(s?.text, 240, `why_points.${i}.text`) })) : d.why_points;
    const title = text(v.hero_title, 90, "hero_title", true);
    const highlight = text(v.hero_highlight, 60, "hero_highlight");
    if (highlight && !title.includes(highlight)) throw bad("invalid_highlight", "Copy these words exactly from the headline, or leave this empty.", { field: "hero_highlight" });
    return {
      hero_eyebrow: text(v.hero_eyebrow, 80, "hero_eyebrow"),
      hero_title: title,
      hero_highlight: highlight,
      hero_text: text(v.hero_text, 400, "hero_text"),
      hero_image_id: await imageIdOrNull(v.hero_image_id, "hero_image_id"),
      primary_cta: text(v.primary_cta, 30, "primary_cta", true),
      secondary_cta: text(v.secondary_cta, 30, "secondary_cta", true),
      featured_title: text(v.featured_title, 80, "featured_title", true),
      featured_text: text(v.featured_text, 240, "featured_text"),
      distribution_title: text(v.distribution_title, 80, "distribution_title", true),
      distribution_text: text(v.distribution_text, 500, "distribution_text"),
      marketing_title: text(v.marketing_title, 80, "marketing_title", true),
      marketing_text: text(v.marketing_text, 500, "marketing_text"),
      digital_title: text(v.digital_title, 80, "digital_title", true),
      digital_text: text(v.digital_text, 240, "digital_text"),
      how_title: text(v.how_title, 80, "how_title", true),
      how_steps: steps,
      about_title: text(v.about_title, 80, "about_title", true),
      about_text: text(v.about_text, 2000, "about_text"),
      about_image_id: await imageIdOrNull(v.about_image_id, "about_image_id"),
      why_title: text(v.why_title, 80, "why_title", true),
      why_points: points,
      faq_title: text(v.faq_title, 80, "faq_title", true),
      contact_title: text(v.contact_title, 80, "contact_title", true),
      contact_text: text(v.contact_text, 300, "contact_text"),
    };
  },
  async footer(v) { return { text: text(v.text, 240, "text") }; },
  async seo(v) { return { description: text(v.description, 300, "description") }; },
  async policies(v) { return { privacy: text(v.privacy, 12000, "privacy"), terms: text(v.terms, 12000, "terms") }; },
  async notifications(v) {
    const emails = String(v.owner_emails || "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const badOne = emails.find((e) => !isEmail(e));
    if (badOne) throw bad("invalid_email", `"${badOne}" isn't a valid email address.`, { field: "owner_emails" });
    const d = DEFAULTS.notifications;
    const map = (src, def) => Object.fromEntries(Object.keys(def).map((k) => [k, flag(src?.[k], def[k])]));
    return {
      owner_emails: [...new Set(emails)].slice(0, 5).join(", "),
      new_order: flag(v.new_order, d.new_order), new_submission: flag(v.new_submission, d.new_submission),
      new_request: flag(v.new_request, d.new_request), new_message: flag(v.new_message, d.new_message),
      new_customer: flag(v.new_customer, d.new_customer),
      customer_order_status: map(v.customer_order_status, d.customer_order_status),
      customer_submission_status: map(v.customer_submission_status, d.customer_submission_status),
    };
  },
  async distribution(v) {
    const genres = Array.isArray(v.genres) ? [...new Set(v.genres.map((g) => str(g, 40)).filter(Boolean))].slice(0, 80) : DEFAULTS.distribution.genres;
    if (!genres.length) throw bad("required", "Keep at least one genre.", { field: "genres" });
    const lead = int(v.min_lead_days);
    if (!Number.isInteger(lead) || lead < 0 || lead > 90) throw bad("invalid_number", "Use a number of days between 0 and 90.", { field: "min_lead_days" });
    return { genres, min_lead_days: lead, guidelines: text(v.guidelines, 2000, "guidelines") };
  },
  async commerce(v) {
    const n = (k, min, max) => {
      const x = int(v[k]);
      if (!Number.isInteger(x) || x < min || x > max) throw bad("invalid_number", `Use a whole number between ${min} and ${max}.`, { field: k });
      return x;
    };
    return { quote_valid_days: n("quote_valid_days", 1, 90), unpaid_expiry_days: n("unpaid_expiry_days", 1, 60), download_days: n("download_days", 0, 3650) };
  },
};

export async function saveSection(section, value, adminId) {
  if (!SECTIONS.includes(section)) throw bad("unknown_section", "Unknown settings section.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("bad_json", "Send the settings as an object.");
  const clean = await VALIDATORS[section](value);
  const { query } = await getDb();
  await query(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES ($1, $2::text::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [section, JSON.stringify(clean), adminId ?? null]);
  return clean;
}
