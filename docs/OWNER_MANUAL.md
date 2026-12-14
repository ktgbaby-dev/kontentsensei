# KONTENT SENSEI: owner's guide to the dashboard

Sign in at **your-site/admin**. Everything on this page happens in the dashboard; you never need to touch code.

The numbers in the coloured badges in the menu are things waiting for you: new paid orders, releases to review, open custom requests and new messages.

---

## Overview

Your business at a glance: revenue after refunds, orders, releases waiting for review, requests, messages and new customers.

- Pick a period at the top (7 days, 30 days, this month, 12 months or your own dates).
- **Revenue by day/month** only counts money Paystack has actually confirmed. Hover over (or tap) a bar for the exact figure, or open **Show as a table**.
- A yellow **"… need your attention"** box appears when an order has a problem, for example a payment that arrived after an order was cancelled, or a digital product paid for before its files were added.
- **Set-up check** at the bottom shows whether payments, email and file storage are connected.

Every figure comes from real orders and payments. Nothing is estimated.

## Orders

Every checkout, from the moment someone clicks "Pay".

| Status | Meaning |
| --- | --- |
| Pending payment | The customer started checkout but hasn't paid. Unpaid orders expire automatically. |
| Paid | Payment confirmed by Paystack. Ready for you to start. |
| Processing / In progress | You're working on it. |
| Awaiting customer | You need something from them. Your note is emailed to them. |
| Completed | Delivered. |
| Cancelled / Refunded | Closed. |

On an order you can:

- **Move the work along:** pick the next status, add a note for the customer, and choose whether to email them.
- **Email the customer their link:** resends their private order page link.
- **Cancel order** (with a reason), or **Refund** (owner only). Refunds go back through Paystack; the order shows "Refund in progress" until Paystack confirms.
- **Check payment with Paystack:** if a customer says they paid but the order still says pending, this asks Paystack directly.
- Leave **private notes** (only your team sees them) and **message the customer** by email.

An order is only ever marked paid after the server checks with Paystack itself. A customer can't fake a payment by changing a link.

**Digital products** are delivered automatically: once payment is confirmed, the customer's order page shows their download buttons. If you sell a digital product before adding its files, the order stays "Paid" and is flagged in the "need your attention" box on the Overview. Add the files in Products, then mark the order completed so the customer is emailed.

## Distribution (releases)

Releases artists submit through the release form, with their tracks, artwork and documents.

1. **Start review:** tells the artist you're looking at it.
2. Listen to each track in the browser, check the artwork and details.
3. Then:
   - **Ask for changes:** tell the artist exactly what to fix. They get an email with a link to correct and resubmit.
   - **Approve**, then **Processing** while you deliver it to the stores, then **Completed**. You can add a note, such as store links, which the artist sees.
   - **Reject:** a reason is required and is sent to the artist.

Files are private: only signed-in dashboard users and the artist (through their own secret link) can open them.

The site doesn't connect directly to Spotify, Apple Music, Audiomack or other stores. You deliver releases to the stores yourself (or through your distributor) and record the progress here.

## Custom requests

Briefs from customers who want something not on the price list.

1. Read the brief. **Mark as reviewing** to let them know.
2. **Send a quote:** a title, the price in naira, what's included and the delivery time. The customer gets an email with a link to pay. Sending a new quote replaces the old one.
3. When they pay, a normal order is created and appears under Orders.
4. Or **Decline** (with a reason) or **Close**.

## Customers

Everyone who has ordered, submitted a release, sent a request or messaged you, with their full history. You can correct their name, phone and country, leave notes, and email them.

## Messages

Messages from the contact form. Reply by email from here (the customer can simply reply to your email), then **Mark as done**.

## Payments

Every Paystack transaction, including failed and abandoned ones, with totals collected and refunded for the period. Useful for matching with your Paystack settlements.

## Products

What customers can buy. Four kinds:

- **Service:** for example a promotion campaign. Can have packages (Starter, Growth…) and questions the customer answers at checkout (their song link, goals…).
- **Distribution:** opens the release form after payment. Packages set how many tracks are allowed.
- **Digital product:** files the customer downloads after paying, plus optional access instructions.
- **Custom package:** no price. Customers send a brief and you quote.

For each product you can set the price and an optional sale price, image, description, what's included, FAQs and the delivery time. **Availability:**

- *On sale:* shown and buyable.
- *Unavailable:* shown but can't be bought.
- *Hidden:* not listed. Use this while setting a product up.

**Featured** products appear on the home page. Use the arrows to change the order. **Archive** removes a product from the site but keeps its order history.

**Categories** (button at the top of Products) group products on the services page.

Prices are always taken from here when someone checks out, never from the customer's browser.

## Website content

The words and pictures on your site, in tabs:

- **Home and About:** headline, intro, buttons, section headings, "How it works" steps, "Why work with us" points, and the About text and photo.
- **Business and contact:** business name, email, WhatsApp, phone. These only appear on the site once you fill them in.
- **Social links:** paste full profile links (https://…). Only the ones you fill in are shown.
- **FAQs:** add, edit, reorder or hide questions.
- **Footer and SEO:** footer text and the description Google shows.
- **Policies:** your privacy policy and terms. Have a lawyer check your terms before publishing them.
- **Release form:** the genres artists can choose, the minimum days before a release date, and your guidelines.

Changes go live as soon as you press **Save**.

## Settings

- **Notifications:** where your alerts go (new orders, releases, requests, messages, new customers), and which status changes email the customer.
- **Orders and quotes:** how many days unpaid checkouts and quotes stay valid, and how long download links work.
- **Team:** add logins for your team. A new person gets a temporary password, shown once, which they replace when they first sign in. Team members can do everything except refunds, deleting, logins and these settings. You can reset a password or switch a login off at any time.
- **Email log:** every email the site has sent, with its status. Retry failed ones, send yourself a test email, or run the daily tasks now.

## Your account

Change your password. Doing so signs you out on your other devices.

---

### Good habits

- Check the dashboard daily, or rely on the alert emails.
- If a customer says they paid but nothing changed, open the order and use **Check payment with Paystack** before doing anything else.
- Never share your password; give each team member their own login.
- Ask your developer to run a backup before big changes.
