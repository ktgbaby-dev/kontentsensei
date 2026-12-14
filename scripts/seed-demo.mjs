// LOCAL DEMO DATA ONLY. Fills a local (PGlite) database with clearly-labelled sample products so every flow
// (checkout, distribution, quotes, the dashboard) can be clicked through before the real catalogue exists.
// Every product name ends in "(demo)" and every price is a placeholder, NOT a KONTENT SENSEI price.
// Refuses to touch a real Postgres database unless --force-demo is given.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, getDb } from "../lib/db.js";
import { saveSection, getSettings } from "../lib/settings.js";
import { createProduct } from "../lib/catalog.js";
import { createUser } from "../lib/auth.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.DATABASE_URL ??= "pglite:" + join(root, ".data", "dev");

export async function seedDemo({ adminPassword } = {}) {
  if (!process.env.DATABASE_URL.startsWith("pglite:") && !process.argv.includes("--force-demo")) {
    throw new Error("Refusing to put demo data in a real database. Use --force-demo if you really mean it.");
  }
  const db = await getDb();
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM products`);
  if (rows[0].n > 0) return { skipped: true };
  const cat = async (slug) => Number((await db.query(`SELECT id FROM categories WHERE slug = $1`, [slug])).rows[0]?.id) || null;
  const note = "Sample product for testing the website locally. Not a real KONTENT SENSEI service or price.";

  await createProduct({
    type: "distribution", name: "Release distribution (demo)", category_id: await cat("music-distribution"), featured: true,
    summary: "Demo package for testing the release portal: single, EP or album.", description: note,
    features: ["Release review by the team (demo)", "Status updates by email (demo)"],
    requirements: ["Final audio for every track", "Square cover artwork", "Songwriter and producer credits"],
    packages: [
      { name: "Single (demo)", price: "10000", max_tracks: 3, delivery_period: "Demo: 7–10 days", features: ["Up to 3 tracks"] },
      { name: "EP (demo)", price: "20000", max_tracks: 8, delivery_period: "Demo: 10–14 days", features: ["2 to 8 tracks"] },
      { name: "Album (demo)", price: "35000", sale_price: "30000", max_tracks: 20, delivery_period: "Demo: 14–21 days", features: ["2 to 20 tracks"] },
    ],
  });
  await createProduct({
    type: "service", name: "Release promotion campaign (demo)", category_id: await cat("music-promotion"), featured: true,
    summary: "Demo service with a short brief, for testing checkout.", description: note, delivery_period: "Demo: 2 weeks",
    features: ["Campaign plan (demo)", "Weekly update (demo)"], deliverables: ["Campaign report (demo)"], requirements: ["A link to the song"],
    intake_fields: [
      { label: "Link to the song", type: "url", required: true },
      { label: "Main goal", type: "select", required: true, options: ["More streams", "More followers", "Launch a new release"] },
      { label: "Who is the music for?", type: "textarea", help: "The audience you most want to reach." },
    ],
    packages: [{ name: "Starter (demo)", price: "15000" }, { name: "Growth (demo)", price: "40000", sale_price: "35000" }],
    faqs: [{ q: "Is this a real package?", a: "No. This is demo data for local testing only." }],
  });
  await createProduct({
    type: "service", name: "Artist development session (demo)", category_id: await cat("artist-development"),
    summary: "Demo service without packages.", description: note, price: "12000", delivery_period: "Demo: within 5 days",
    intake_fields: [{ label: "What would you like to work on?", type: "textarea", required: true }],
  });
  await createProduct({
    type: "digital", name: "Release planning checklist (demo)", category_id: await cat("digital-products"), featured: true,
    summary: "Demo digital product, for testing instant delivery.", description: note, price: "2500", allow_quantity: false,
    delivery_note: "Demo delivery note: in the real product, download instructions or access details appear here once payment is confirmed.",
  });
  await createProduct({
    type: "custom", name: "Custom campaign (demo)", category_id: await cat("custom-marketing-packages"),
    summary: "Demo custom package: send a brief and get a quote.", description: note,
  });

  const s = await getSettings();
  await saveSection("notifications", { ...s.notifications, owner_emails: "owner@kontent.test" });
  const password = adminPassword || process.env.DEMO_ADMIN_PASSWORD || "demo-owner-password-123";
  await createUser({ email: "owner@kontent.test", name: "Demo Owner", role: "owner", password }).catch(() => {});
  await createUser({ email: "staff@kontent.test", name: "Demo Staff", role: "staff", password }).catch(() => {});
  return { skipped: false, password };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const out = await seedDemo();
    if (out.skipped) console.log("The database already has products; demo data not added.");
    else {
      mkdirSync(join(root, ".data"), { recursive: true });
      writeFileSync(join(root, ".data", "DEV-CREDENTIALS.txt"), `LOCAL DEMO ONLY\nDashboard: http://localhost:5690/admin\nowner@kontent.test / ${out.password}\nstaff@kontent.test / ${out.password}\n`);
      console.log("Demo data added. Local logins are in .data/DEV-CREDENTIALS.txt");
    }
  } finally {
    await closeDb();
  }
}
