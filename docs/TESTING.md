# Testing

Everything runs locally against test doubles. No test touches the real Paystack, Resend or any live data.

Requirements: Node.js 24 and `npm install`.

## 1. Try it by hand

```
npm run dev -- --seed-demo
```

- Site: http://localhost:5690
- Dashboard: http://localhost:5690/admin. Demo logins are `owner@kontent.test` (owner) and `staff@kontent.test` (team member), local only. Their password is `DEMO_ADMIN_PASSWORD` if you set it before the first run, otherwise the local default in `scripts/seed-demo.mjs`.
- Paystack stand-in: http://localhost:5691. Checkout sends you here, with buttons to pay, decline or cancel.
- Captured emails: http://localhost:5692. Every email the site sends appears here instead of being delivered.

Demo products all end in "(demo)" and their prices are placeholders, not real prices. The local database lives in `.data/`; delete that folder to start fresh. Add `--cron=60` to run the daily automation every 60 seconds.

## 2. Automated API tests

```
npm test
```

17 tests run in about 20 seconds, each on its own fresh in-memory database. They cover:

- **Defaults:** no invented contact details, socials or products; empty categories stay hidden.
- **Dashboard security:** setup code, sign-in, the dashboard-only request header (including on sign-in, sign-out and setup), owner vs team roles, and signing out other sessions after a password change.
- **Products:** hidden, unavailable, archived and sale prices behave correctly on the storefront.
- **Checkout:**
  - prices always come from the server
  - payment is verified with Paystack
  - repeat submissions don't create duplicate orders
  - each email is sent once
- **Webhooks:**
  - bad signatures are refused
  - an amount mismatch never marks an order paid; the owner is alerted instead
- **Retries:** a failed payment can be retried on the same order with a new reference.
- **Digital products:**
  - files are delivered only after payment and downloads are logged
  - a product with nothing to deliver stays "Paid" and is flagged for the owner
- **Uploads:** wrong types, disguised files and small or non-square artwork are refused.
- **Distribution:** validation, payment, owner review with requested corrections and resubmission, and emails.
- **Custom requests:** brief, quote, replacing a quote, payment, and the request marked paid.
- **Contact and find-my-order:** owner alerts, the spam trap, and links sent only to the right email.
- **Order workflow:**
  - an unpaid order can't progress
  - notes and messages work
  - cancel and refund go through Paystack
  - unpaid orders expire and a late payment still counts
- **Overview:** figures come only from real records.
- **Content editing:** changes show on the site.
- **Backup:** a backup restores into an empty database.

## 3. End-to-end browser tests

```
npm run test:e2e
```

Starts its own server on a throwaway database (port 5790) and drives your installed Chrome or Edge. It runs everything on a 1280 × 800 desktop window and again on a 375 × 812 phone:

- **Public pages:** every page loads with no errors or placeholder text, has the "Powered by" K footer link, and doesn't scroll sideways.
- **Checkout:**
  1. buy a digital product
  2. the card is declined
  3. try again and pay
  4. the order page confirms the payment
- **Private links:** an order link without its secret token shows nothing.
- **Dashboard:** sign in, then open the overview with its chart, the new order, and every list and settings page. On the phone, also the menu drawer.
- **Security:**
  - dashboard data needs a session
  - sign-in, sign-out and setup refuse calls that don't come from the dashboard
  - unsigned webhooks are refused
  - no Paystack secret key appears in public files

Last run: 63 passed, 0 failed. Options:

- `E2E_HEADED=1` to watch it run
- `E2E_BROWSER=<path>` to choose a browser

## 4. Before launch, with the real test keys

After deploying with the Paystack **test** key (see `DEPLOYMENT.md`), do one real run on the deployed site:

1. **Buy each type of product** with Paystack's test card. Check the order page, the customer email and the owner alert.
2. **Decline a payment**, then retry it from the order page.
3. **Close the tab** on the Paystack page after paying. The webhook should still mark the order paid within a minute: check it in the dashboard.
4. **Submit a release** with real audio and artwork. Ask for changes from the dashboard, correct it as the artist, then approve it.
5. **Send a custom request**, quote it from the dashboard, and pay the quote.
6. **Refund** one test order from the dashboard and confirm Paystack shows the refund.
7. **Settings → Email log:** send a test email and check every email arrived.
