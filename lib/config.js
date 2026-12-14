// Environment configuration. Nothing secret is ever sent to the browser.

export const TZ = "Africa/Lagos";

export function env(name, fallback = "") {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

export const isProd = () => env("VERCEL_ENV") === "production" || env("NODE_ENV") === "production";

// The public address of the site, used in Paystack callback URLs and email links.
export function siteUrl(request) {
  const configured = env("SITE_URL");
  if (configured) return configured.replace(/\/+$/, "");
  if (request) {
    const u = new URL(request.url);
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || u.host;
    const proto = request.headers.get("x-forwarded-proto") || u.protocol.replace(":", "");
    return `${proto}://${host}`;
  }
  return "http://localhost:5690";
}

export function paystackConfig() {
  const secret = env("PAYSTACK_SECRET_KEY");
  return {
    secret,
    configured: !!secret,
    mode: secret.startsWith("sk_live_") ? "live" : secret.startsWith("sk_test_") ? "test" : secret ? "custom" : "off",
    liveAllowed: env("PAYSTACK_ALLOW_LIVE") === "true",
    publicKey: env("PAYSTACK_PUBLIC_KEY"),
    baseUrl: env("PAYSTACK_BASE_URL", "https://api.paystack.co").replace(/\/+$/, ""),
    // whsec_... signing secrets for the Paystack-Signature header; comma-separated during a rotation.
    webhookSecrets: env("PAYSTACK_WEBHOOK_SECRET").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

export function emailConfig() {
  return {
    apiKey: env("RESEND_API_KEY"),
    configured: !!env("RESEND_API_KEY"),
    baseUrl: env("RESEND_BASE_URL", "https://api.resend.com").replace(/\/+$/, ""),
    from: env("EMAIL_FROM"),
    replyTo: env("EMAIL_REPLY_TO"),
    ownerEmailEnv: env("OWNER_NOTIFICATION_EMAIL"),
  };
}

// Private file storage for audio, artwork, documents and digital product files.
//   vercel-blob  production: a PRIVATE Vercel Blob store (BLOB_READ_WRITE_TOKEN). The browser uploads
//                straight to the store with a short-lived presigned URL, so file size is not limited by
//                the 4.5 MB function body limit; downloads use short-lived presigned URLs too.
//   local        development and tests only: files go to a folder on this computer.
export function storageConfig() {
  const token = env("BLOB_READ_WRITE_TOKEN");
  const forced = env("STORAGE_DRIVER");
  const driver = forced || (token ? "vercel-blob" : isProd() || env("VERCEL") === "1" ? "off" : "local");
  return {
    driver: ["vercel-blob", "local"].includes(driver) ? driver : "off",
    token,
    localDir: env("LOCAL_STORAGE_DIR", ".data/uploads"),
    configured: driver === "local" || (driver === "vercel-blob" && !!token),
    limits: {
      audio: Number(env("MAX_AUDIO_MB", "200")) * 1024 * 1024,
      artwork: Number(env("MAX_ARTWORK_MB", "20")) * 1024 * 1024,
      document: Number(env("MAX_DOCUMENT_MB", "10")) * 1024 * 1024,
      product_file: Number(env("MAX_PRODUCT_FILE_MB", "500")) * 1024 * 1024,
    },
  };
}
