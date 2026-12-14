// Small shared helpers: references, tokens, slugs and list cleaning.
import { randomBytes, createHash } from "node:crypto";
import { bad, str } from "./http.js";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I: easy to read out on the phone

export function code(length = 6) {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

export const newOrderRef = () => `KS-${code(6)}`;
export const newSubmissionRef = () => `KSD-${code(6)}`;
export const newRequestRef = () => `KSQ-${code(6)}`;
export const newToken = () => randomBytes(24).toString("base64url");
export const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");

export function slugify(s) {
  return String(s || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 70) || "item";
}

// A list of short strings (features, deliverables...). Accepts an array or newline-separated text.
export function stringList(v, { max = 30, maxLen = 200, field } = {}) {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/\r?\n/) : [];
  const out = arr.map((x) => str(typeof x === "string" ? x : "", maxLen)).filter(Boolean);
  if (out.length > max) throw bad("too_many", `Keep this list to ${max} lines or fewer.`, { field });
  return out;
}

// Multi-line free text, trimmed and capped.
export const longText = (v, max) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
