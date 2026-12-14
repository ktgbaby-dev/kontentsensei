# Go-live checklist

Work through this in order. The site already refuses live Paystack keys until the last section, so nothing can charge a real card by accident.

## Accounts and settings (owner)

- [x] Vercel project `kontentsensei` created, connected to GitHub, and deployed at https://kontentsensei.vercel.app
- [x] Neon database connected through Vercel Storage (adds the pooled `DATABASE_URL`)
- [x] Vercel Blob store created as **Private** and connected (`BLOB_READ_WRITE_TOKEN`). Store: `kontentsensei-files`, London
- [x] `SESSION_SECRET`, `CRON_SECRET` and `ADMIN_SETUP_TOKEN` set to long random values
- [x] `SITE_URL` set to the live address (`https://kontentsensei.vercel.app` for now)
- [ ] Resend: sending domain verified, `RESEND_API_KEY` and `EMAIL_FROM` set
- [ ] Paystack **test** secret key set; test webhook URL `https://kontentsensei.vercel.app/api/paystack/webhook` saved in Paystack
- [ ] Deployed; `/api/health` shows the database `ok`, Paystack `test`, email `configured`, storage `vercel-blob`
- [ ] Owner login created at `/admin`; `ADMIN_SETUP_TOKEN` removed afterwards

## Real business content (owner supplies; nothing is invented)

- [ ] Business and contact: the real public email, WhatsApp and phone (Website content → Business and contact)
- [ ] Social links: the real profile links only
- [ ] Products: the real services, packages, prices and delivery times, with images
- [ ] Digital products: their files or access instructions attached before they go on sale
- [ ] Home and About text reviewed. The About photo uses the supplied portrait (400 × 400 px). A larger original (at least 800 × 800) would look sharper on high-resolution screens; upload it from Website content → Home and About.
- [ ] FAQs reviewed: answers match how the business actually works
- [ ] Privacy policy reviewed, and terms of service written and checked by a lawyer, then added under Policies
- [ ] Release form: genres, minimum lead days and guidelines set
- [ ] Settings → Notifications: owner alert address(es) set; test email received
- [ ] Settings → Orders and quotes: unpaid expiry, quote validity and download window agreed
- [ ] Team logins created for anyone who helps

## Test run on the deployed site (test keys)

- [ ] Every step in `TESTING.md` section 4 done and checked
- [ ] Test orders refunded or cancelled. To clear test data completely before launch, use a fresh Neon branch or database for production.
- [ ] Checked on a real phone: home, a product, checkout, the order page, the release form, and the dashboard

## Launch day

- [ ] Paystack account activated for live payments (business verification complete)
- [ ] Live secret key in `PAYSTACK_SECRET_KEY`
- [ ] Live webhook URL saved in Paystack (same address)
- [ ] `PAYSTACK_ALLOW_LIVE=true`, then redeploy
- [ ] One small real purchase made and refunded from the dashboard
- [ ] Domain connected; `SITE_URL` and the Paystack webhook URL updated to it
- [ ] First backup taken (`npm run backup`) and stored privately

## After launch

- [ ] Check the dashboard daily, or rely on alert emails
- [ ] Watch Settings → Email log for failed emails in the first week
- [ ] Take regular backups, and check Neon's restore history on the chosen plan
