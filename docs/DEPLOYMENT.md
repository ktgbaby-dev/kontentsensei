# Deploying KONTENT SENSEI

The site is one Vercel project: static pages in `public/` and a single serverless function (`api/index.js`) for every `/api/*` call. Data lives in Postgres (Neon), uploaded files in a private Vercel Blob store, payments go through Paystack (NGN) and emails through Resend.

## Current status (14 December 2026)

Done:

- **Vercel project** `kontentsensei` is live at https://kontentsensei.vercel.app and connected to GitHub `ktgbaby-dev/kontentsensei`. Every push to `main` deploys to production. The functions run in London (`lhr1`).
- **Blob store** `kontentsensei-files` is private, in London (`lhr1`), and connected. `BLOB_READ_WRITE_TOKEN` was set by Vercel.
- **`SITE_URL`** is set to `https://kontentsensei.vercel.app`. Change it when the domain is connected.
- **Server secrets** `SESSION_SECRET`, `CRON_SECRET` and `ADMIN_SETUP_TOKEN` are set with random values. The first two are write-only. The setup code can be revealed in Vercel → Project → Settings → Environment Variables.

Until the database is connected, the public pages load but the services page says the database isn't set up, and checkout and the dashboard can't work.

Still needed:

- **Database:** Neon, then `DATABASE_URL` (step 1)
- **Payments:** Paystack test key, plus the webhook URL `https://kontentsensei.vercel.app/api/paystack/webhook` (step 4)
- **Email:** Resend key, sending domain and `EMAIL_FROM` (step 5)
- **Owner login:** created after the database exists (step 6)

Steps 2 and 3 below are already done. They stay here in case the project ever needs rebuilding.

## 1. Database: Neon

1. Create a Neon project. Pick the region **AWS Europe West 2 (London)** so it sits next to the Vercel function region (`lhr1` in `vercel.json`).
2. Copy the **pooled** connection string (its host contains `-pooler`) and make sure it ends with `?sslmode=require`.
3. Optional: create the tables ahead of time with `DATABASE_URL=... npm run db:migrate`. The app also does this itself on first use.

Don't run `npm run seed:demo` against this database. It refuses to unless you force it, because demo products must never reach the live site.

## 2. Vercel project

1. Push the repository to GitHub and import it in Vercel. Framework preset: **Other**. Leave the build command empty; `vercel.json` sets the output folder to `public`.
2. Node.js version: **24.x** (from `package.json`).
3. Add the environment variables from `.env.example` (Settings → Environment Variables) for **Production** and, if you use them, **Preview**:

| Variable | Where it comes from |
| --- | --- |
| `SITE_URL` | The live address, e.g. `https://kontentsensei.com` (no trailing slash). Until a domain is connected, the `*.vercel.app` address. |
| `DATABASE_URL` | Neon, step 1. |
| `SESSION_SECRET` | 32+ random characters (see the command in `.env.example`). |
| `CRON_SECRET` | 16+ random characters. Vercel sends it to the daily task automatically. |
| `ADMIN_SETUP_TOKEN` | 16+ random characters, used once to create the owner login. |
| `PAYSTACK_SECRET_KEY` | Paystack, step 4. Test key first. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Resend, step 5. |
| `BLOB_READ_WRITE_TOKEN` | Added by Vercel when you connect the Blob store, step 3. |

4. Deploy. Open `https://<your-address>/api/health`. It should report the database as `ok`.

## 3. File storage: Vercel Blob (private)

1. Vercel → Storage → Create → **Blob**. Choose **Private** access.
2. Connect it to the project for Production (and Preview if wanted). Vercel adds `BLOB_READ_WRITE_TOKEN`.
3. Redeploy so the function picks up the token.

Uploads go straight from the browser to the private store through short-lived signed links, so large audio files don't pass through the function. Files are only ever served through the app's own checks: the customer's secret order link, or a signed-in dashboard user. Until a store is connected, the release form and product file uploads say that uploads aren't available yet.

## 4. Paystack

1. Paystack Dashboard → Settings → **API Keys & Webhooks** (Test mode first).
2. Copy the **Test Secret Key** (`sk_test_...`) into `PAYSTACK_SECRET_KEY`.
3. Set the **Test Webhook URL** to `https://<your-address>/api/paystack/webhook`.
4. No callback URL is needed in the dashboard: each payment tells Paystack where to send the customer back.
5. If the dashboard shows a webhook **signing secret** (`whsec_...`), put it in `PAYSTACK_WEBHOOK_SECRET`. Otherwise leave it empty and webhooks are checked with the secret key, Paystack's standard `x-paystack-signature` method.

Every payment is confirmed on the server by asking Paystack directly (amount, currency and reference must match) before an order is marked paid. The webhook does the same independently, so an order is still confirmed if the customer closes the tab before returning. Duplicate webhooks and repeated returns are recognised and ignored.

**Going live** (only when the owner says so): switch Paystack to Live, put the **live** secret key in `PAYSTACK_SECRET_KEY`, set the **Live Webhook URL** to the same address, set `PAYSTACK_ALLOW_LIVE=true`, and redeploy. Without that last variable, live keys are refused on purpose.

## 5. Resend (email)

1. Add and verify the business's sending domain in Resend (DNS records at the domain registrar).
2. Create an API key with sending access → `RESEND_API_KEY`.
3. Set `EMAIL_FROM`, for example `KONTENT SENSEI <hello@your-domain>`, using the verified domain.
4. In the dashboard, Settings → Notifications: enter the owner's alert address(es). Then Settings → Email log → **Send a test email**.

Emails are queued in the database first and sent from there, so nothing is lost if Resend is briefly down. Failed sends are retried automatically and can be retried by hand from the email log.

## 6. First owner login

1. Open `https://<your-address>/admin`. With no logins yet, it asks for the setup code.
2. Enter `ADMIN_SETUP_TOKEN`, the owner's name, email and a password (10+ characters).
3. Remove `ADMIN_SETUP_TOKEN` from Vercel (or change it) and redeploy. It only works while there are no logins anyway.

More logins: Dashboard → Settings → Team (owner only). Or from a terminal: `DATABASE_URL=... npm run admin:create -- --email someone@example.com --name "Name" --role staff`.

## 7. Daily automation

`vercel.json` schedules `/api/cron/run` once a day at 05:00 UTC (06:00 in Lagos). It:

- re-checks payments still waiting on Paystack
- sends queued emails and retries failed ones
- expires unpaid checkouts after the number of days set in Settings → Orders and quotes
- removes abandoned uploads

The owner can also run it from Settings → Email log → **Run daily tasks now**.

## 8. Domain

Vercel → Project → Settings → Domains → add the domain and follow the DNS instructions. Then update `SITE_URL` and the Paystack webhook URL to the new address and redeploy.

## Backups

- `DATABASE_URL=... npm run backup` writes a full JSON copy of the database to `backups/`. It contains customer details: store it privately.
- `npm run restore -- <file>` restores into an **empty** database (for example a new Neon branch).

Neon also keeps its own point-in-time history; check the retention on the chosen plan. Uploaded files stay in Blob and aren't part of the JSON backup.

## Security notes

- Secret keys are read only on the server (`lib/config.js`). The automated tests check that no `sk_test_`/`sk_live_` value appears in public files.
- Customer order, release and request pages open only with the secret link from the customer's email. Without it the API answers "not found".
- Dashboard sessions are HttpOnly, SameSite=Strict, Secure cookies. Every dashboard change also needs a header that only the dashboard page sends, and sign-in is rate-limited.
- Headers (`vercel.json`): strict Content-Security-Policy with no inline scripts, no framing, HSTS, and `noindex` on private pages and the dashboard.
