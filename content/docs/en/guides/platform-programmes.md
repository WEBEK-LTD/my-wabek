---
title: "Affiliates, apps marketplace, academy and trial"
description: "Earn commission by referring new customers, install partner apps with scoped permissions, learn with the WABEK Academy, see what WABEK saved you, and how the full-plan trial works."
seo_title: "Affiliates, apps, academy and trial"
seo_description: "Earn commission as a WABEK affiliate, install partner apps with limited permissions, learn in the academy, and see how the full-plan free trial works."
section: guides
order: 40
slug: guides/platform-programmes
---

# Affiliates, apps marketplace, academy and trial

This page covers the programmes WABEK runs around your account:

- **Affiliate program**: share your own link and earn a commission when people you refer pay for WABEK.
- **Apps marketplace**: install add-ons built by WABEK partners. Each one gets only the permissions you approve.
- **Academy**: short courses with quizzes. Approved resellers can also earn a certificate that anyone can verify.
- **"WABEK saved you"**: a card on the dashboard home that shows the time and money WABEK saved you, worked out from your own data.
- **Free trial**: when the platform turns it on, new accounts start with a trial of a full paid plan.

## Plan availability

| Feature | Plan feature | Limit |
|---|---|---|
| Apps marketplace | `allow_marketplace` | `max_marketplace_installs`: installed add-ons |
| "WABEK saved you" report | `allow_savings_widget` | — |
| Academy | `allow_academy` | — |
| Affiliate program | Not a plan feature: the platform switches it on or off for everyone | — |
| Free trial | Not a plan feature: the platform switches it on or off for new sign-ups | — |

`max_marketplace_installs` counts the apps that are installed and active on your account right now. Uninstalling an app frees its place. `-1` means unlimited and `0` means the feature is not included. See [Plans and limits](/docs/getting-started/plans-limits); your plan's values are on the **Pricing** page.

## Who on the team can use it

| Page | Access |
|---|---|
| **Integrations → Apps marketplace** and the "WABEK saved you" card | Team section **Apps marketplace and the "WABEK saved you" report** (`apps`). **View** lets members browse apps and see the card. **Edit** is needed to install or uninstall apps and to change the card's settings |
| **Settings → Affiliate program** | **Account owner only.** The program pays the owner personally, so team members can't open it |
| **Settings → Academy** | Every member of an account whose plan includes the Academy. Each person has their own progress |
| Publishing apps (**Publish an app**) | The owner or a team **admin** of an approved reseller account |

The **Admin** preset has edit access to `apps` and the **Viewer** preset has view access. See [Team and roles](/docs/guides/team-roles).

## Affiliate program

### How it works

1. A visitor opens your link `https://waabek.com/a/<code>`. You can also use the version that leads to the pricing page. The click is counted, but bots and link previews are skipped. Your browser stores a signed cookie, and **the first affiliate wins**: a later link does not replace an earlier one while its cookie is still valid.
2. If the visitor creates an account before the cookie expires (with email or with a social sign-in), the sign-up is credited to you. People who sign up through a reseller's invite are never credited to an affiliate.
3. Each time that customer pays a WABEK subscription invoice through the website checkout, you earn a commission. The commission is a percentage of the amount paid, for a set number of months counted from the customer's first payment (or for as long as the customer pays). A yearly payment counts as 12 months; if only some of them fall inside the period, only that part earns. You can earn a higher rate once you have more paying customers, and the platform can give you a personal rate.
4. A new commission stays **In refund period** for a hold period. After that it becomes **Available**.
5. A refund takes back the same share of the commission (a partial refund takes back part of it). A chargeback cancels the whole commission.

> **Note:** The commission rate, the number of months, the cookie length, the hold period and the minimum payout are set by the platform and can change. The current terms are on the public **Affiliates** page (`/affiliates`) and under **How it works** in your dashboard. Both read the live settings.

Some sign-ups and payments are marked **Under review** and wait for the WABEK team to check them before they can earn you anything. This happens with self-referrals (same account, email, network or device), a card that is yours or that other referred accounts already used, and many sign-ups from one network within a short time. Once the team has approved a customer, later payments are not held again for the same reason. Purchases made through app stores do not earn a commission.

### Join and get paid

1. Open **Settings → Affiliate program**.
2. Fill in **Apply to become an affiliate**: your website or profile (optional), how you will promote WABEK, and your **Payout method** and **Payout details**. Your payout details are stored encrypted. Then click **Send application**.
3. The WABEK team reviews every application by hand. Once yours is approved, **Your affiliate link** appears with **Copy link**.
4. Follow your clicks, sign-ups, paying customers and current rate. Your earnings are shown per currency (**Available**, **In refund period**, **Under review**, **Requested**, **Paid out**). The **Sign-ups**, **Commissions** and **Payouts** tabs list the details, and customers' emails are partly masked.
5. Click **Request payout** and enter an amount up to your available balance, at or above the minimum. You can have only one open request at a time.
6. An admin approves the request and sends the money by hand (bank transfer, PayPal, Wise or another method), then marks it paid with a reference.

If the platform pauses the program, new applications close, links stop tracking new visitors, new invoices earn no commission, and payout requests are refused until the program reopens.

## Apps marketplace

### Install an app

1. Open **Integrations → Apps marketplace**. Under **Browse**, you can search apps and filter them by category. There are three kinds of app: **Integration**, **Template pack** and **Automation pack**.
2. Open an app to see its details, ratings and **Permissions**.
3. Click **Install**, or **Buy and install** for a paid app. Read the list of permissions, tick **I allow this app to use these permissions on my account** and confirm.
4. WABEK creates **a separate API key for this app**. The key has only the permissions you approved, and it is handed to the app's server once. Your other keys are never shared. A **Template pack** adds its quick replies to your account.
5. A paid app is a **one-time** payment through a secure checkout. It is installed when the payment arrives. If the payment is fully refunded or disputed, the app is uninstalled.

If the server of a **free** app doesn't confirm the installation, nothing is installed and you can try again later. A **paid** app stays installed: it shows **Waiting for the app to connect**, WABEK asks its server again for a few days, and you can click **Reconnect** yourself.

Changed your mind on the payment page? Click **Cancel purchase** in the **Installed** tab. If you uninstall an app you paid for, you can install it again without paying twice.

### Manage and uninstall

The **Installed** tab lists your apps with their permissions and when you installed them. **Uninstall** switches the app's key off **immediately**, removes any quick replies a template pack added, and tells the app that it was removed. Webhooks that the app registered are removed too. You can still uninstall apps after your plan stops including the marketplace.

An app marked **Suspended** was paused by the WABEK team. It can't use your account until it is approved again; you don't need to do anything, and you can uninstall it.

Only accounts that installed an app can rate it.

### Publishing apps (partners)

Approved resellers can publish their own apps from **Apps marketplace → Publish an app**. You describe the app in a manifest (name and description in each language, category, kind, permissions, install webhook, price: free or one-time). The WABEK team tests and reviews every app before it appears in the marketplace. See [Marketplace apps (partners)](/docs/api/marketplace) for the install events and the token exchange, and the [Reseller program](/docs/guides/reseller) to become a reseller.

## Academy

1. Open **Settings → Academy** to see the published courses and your progress.
2. Open a course and read each lesson. Lessons can include text, images and YouTube, Vimeo or Loom videos. Click **Mark as complete** at the end of each one.
3. After you finish every lesson, the quiz unlocks: click **Take the quiz**. Answers are graded on the server. A question counts only if you choose exactly the right answers, and each course sets its own pass mark. You can try again as often as you like.

Courses marked **Resellers** and the **Reseller certification** are only for **approved resellers**. A person on a reseller account who passes **every** certification course gets a certificate. It is issued automatically when you pass, or you can click **Get my certificate**. The certificate is a PDF with a serial number (`WBK-XXXX-XXXX`), a QR code and a **Verification link**. Anyone can check it at `https://waabek.com/academy/verify/<serial>`, which shows whether it is valid or revoked.

## "WABEK saved you"

This card appears on the dashboard **Home** when your plan includes the report. It shows numbers for one calendar month in your time zone, and you can switch between the last six months. Hover over or focus the info icon next to a figure to see **How it's calculated**.

| Metric | What it counts |
|---|---|
| Time saved by auto-replies | Chatbot and AI assistant replies × your average handling time per reply ÷ 60 |
| Fake COD orders avoided | Cash-on-delivery orders that customers cancelled or never confirmed on WhatsApp before shipping. If you set a cost per failed delivery in COD settings, this also shows the money saved |
| Recovered cart revenue | Orders placed after a WhatsApp abandoned-cart reminder |
| Payments auto-matched | Payment receipts that AI matched to an unpaid order |
| No-shows avoided | Appointments that got a reminder and that the customer then attended or confirmed |

A metric with no data in that month is hidden. If there is no data for this month or last month, the whole card is hidden. In the card's **Settings**, you can change the **Average handling time per reply (minutes)** and choose which metrics to show.

## Free trial

When the platform turns the trial on, **new accounts** get a full paid plan for a set number of days. No card is needed.

- An account gets the trial only once. It doesn't get one if it already had a subscription or a plan with an end date, for example a trial from a reseller's invite.
- During the trial, a banner shows the days left and a **Choose a plan** button. Reminder emails go out 4 days and 1 day before the trial ends, and again when it ends.
- If you subscribe, you keep your plan. If you don't, the account moves to **the Free plan** when the trial ends. **Nothing is deleted.** Features outside the Free plan are switched off. Records above the Free plan's limits become **read-only**: your oldest records stay editable, and the newer ones above the limit can't be edited. This applies to contacts, chatbot flows and quick replies. You can still delete records, and you can still opt out or block a read-only contact. The banner lists what is read-only.
- Resellers choose whether customers who sign up with their invite get the platform trial (**Settings → Reseller**). If the platform trial is switched off, nobody gets it.

## Related

- API: [Marketplace apps (partners)](/docs/api/marketplace)
- [Reseller program](/docs/guides/reseller) · [Plans and limits](/docs/getting-started/plans-limits) · [Team and roles](/docs/guides/team-roles)
