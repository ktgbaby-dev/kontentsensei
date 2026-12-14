# KONTENT SENSEI

Music marketing, promotion and distribution platform. It has four parts:

- **Public website:** home, services, about and contact pages.
- **Storefront** with four product types:
  - services, with packages and checkout questions
  - release distribution
  - digital downloads
  - custom packages, quoted on request
- **Distribution portal:** artists submit releases with tracks, artwork and documents, and follow their status.
- **Owner dashboard** at `/admin` for:
  - orders, releases, quotes, customers, messages and payments
  - products and website content
  - team logins and settings

Payments use **Paystack** (NGN), verified on the server and by signed webhooks. Emails use **Resend**, queued and retried. Data lives in **Postgres** (Neon) and files in a **private Vercel Blob** store.

**Live (setup in progress):** https://kontentsensei.vercel.app. It deploys automatically from `main`. It still needs a database, Paystack and Resend; see [Deployment](docs/DEPLOYMENT.md).

## Stack

- **Node.js 24**, no framework.
- **Static pages** in `public/`. Plain ES modules, with no inline scripts, so a strict Content-Security-Policy applies.
- **One serverless function** (`api/index.js`) routes every `/api/*` call to `lib/`.
- **Dependencies:**
  - production: `pg` and `@vercel/blob`
  - development and tests: PGlite (an embedded Postgres) and `playwright-core`

```
api/index.js          Vercel function entry
lib/                  business logic (orders, payments, distribution, catalog, notifications, auth…)
lib/routes/           public, dashboard and system API routes
lib/migrations/       SQL schema, applied automatically
public/               the website (HTML, CSS, JS, images, fonts)
public/admin/         the owner dashboard (single-page app)
dev/                  local server + Paystack and Resend test doubles (not deployed)
scripts/              migrate, create-admin, backup, restore, seed-demo
tests/                API tests (node --test)
tests-e2e/            browser tests (desktop + phone)
docs/                 deployment, owner manual, testing, go-live checklist
```

## Run it locally

```
npm install
npm run dev -- --seed-demo
```

Open http://localhost:5690. Checkout uses a local Paystack stand-in (port 5691) and emails are captured at http://localhost:5692. Nothing real is charged or sent. `docs/TESTING.md` covers the demo logins.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Local server with the Paystack and Resend test doubles |
| `npm test` | API tests (17) |
| `npm run test:e2e` | Browser tests on desktop and a 375 px phone (63 checks) |
| `npm run db:migrate` | Apply database migrations |
| `npm run admin:create` | Create a dashboard login from the terminal |
| `npm run backup` / `npm run restore` | Full database backup to JSON / restore into an empty database |
| `npm run seed:demo` | Local demo products only (refuses a real database) |

## Documentation

- [Deployment](docs/DEPLOYMENT.md): Neon, Vercel, Blob, Paystack, Resend, first login, domain, backups
- [Owner manual](docs/OWNER_MANUAL.md): using the dashboard day to day
- [Testing](docs/TESTING.md): local, automated and pre-launch test runs
- [Go-live checklist](docs/GO_LIVE_CHECKLIST.md)
- [`.env.example`](.env.example): every setting, explained

## What the owner still needs to provide

None of these have been invented or filled in with placeholders:

- **Services:** the real products, prices, packages and delivery times.
- **Contact:** the public email, WhatsApp, phone and social links.
- **Accounts and keys:**
  - Paystack keys, with the webhook URL `/api/paystack/webhook`
  - a Resend API key and a verified sending domain
  - a Neon database
  - a Vercel Blob store
- **Legal:** terms of service, which a lawyer should check.

## Deliberate limits

- **No direct store integrations:** there's no API link to Spotify, Apple Music, Audiomack or other stores. The owner delivers releases and records progress in the dashboard.
- **Daily automation:** it runs once a day, which is what the Vercel Hobby plan allows. It can also be run by hand from Settings.
- **Live payments:** they stay switched off until `PAYSTACK_ALLOW_LIVE=true` is set.

---

Built by Kal's Digital.
