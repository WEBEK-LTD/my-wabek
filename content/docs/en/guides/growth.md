---
title: "Growth: quotes, loyalty, referrals and win-back"
description: "Send branded quotes customers accept from a WhatsApp link, run points and coupons, a bring-a-friend programme, Google review requests, birthday, renewal and win-back messages, and abandoned-cart reminders."
seo_title: "Growth: quotes, loyalty, referrals"
seo_description: "Send quotes customers accept on WhatsApp, run loyalty points, coupons and referrals, ask for Google reviews and win back customers and abandoned carts."
section: guides
order: 5
slug: guides/growth
---

# Growth: quotes, loyalty, referrals and win-back

These tools sit in the **CRM** menu and help you sell more to the customers you already talk to on WhatsApp:

| Page | What it does |
|---|---|
| **Quotes** | Branded quotes with line items and tax. The customer opens, downloads (PDF) and accepts them from a WhatsApp link; you see when and how long they read |
| **Loyalty & coupons** | Points on every purchase, rewards customers claim on WhatsApp, and coupon codes such as `SUMMER20` |
| **Referrals** | A personal "bring a friend" link for each customer; they earn points when the friend joins or buys |
| **Google reviews** | Asks customers for a Google review after a purchase or a resolved chat. Low ratings give you private feedback first |
| **Auto campaigns** | Daily birthday wishes, renewal reminders and win-back messages, with optional personal discount codes |
| **Cart recovery** | Up to three timed reminders for WooCommerce, Wix or API shoppers who leave without ordering |
| **CRM settings** | Your brand, quote defaults and how these messages are sent |

> **Note:** **Google reviews** here sends review *requests*. Reading and replying to the reviews on your Google profile is a different page — see [Google review monitoring](/docs/guides/google-reviews).

## Plan availability

Each page appears in the menu only when your plan includes it. The live values per plan are on the **Pricing** page; see [Plans and limits](/docs/getting-started/plans-limits).

| Feature | Plan feature | Limit |
|---|---|---|
| Quotes | `allow_quotes` | `max_quotes_month` — quotes created in the current calendar month (UTC) |
| Coupons & loyalty points | `allow_loyalty` | `max_coupons` — active coupon codes you created |
| Referral program | `allow_referrals` | — |
| Google review requests | `allow_review_requests` | — |
| Birthday, renewal & win-back messages | `allow_auto_campaigns` | — |
| Abandoned-cart reminders | `allow_cart_recovery` | `max_cart_reminders` — reminders per cart (at most 3) |

For every limit, `-1` means unlimited and `0` means not included.

## Who on the team can use it

In **Settings → Team**, the section **CRM: quotes, loyalty, referrals, reviews** (permission group `growth`) covers all seven pages:

- **View** — see quotes, members, coupons, referrals, requests, campaigns and carts.
- **Edit** — create and send quotes, record purchases, adjust points, manage coupons and rewards, send review requests, run campaigns, stop cart reminders and change settings.

The **Marketing** preset gets Edit, the **Support** preset gets View. Members may only see the quotes they or their team created, depending on their record scope. See [Team and roles](/docs/guides/team-roles).

## 1. CRM settings first

Open **CRM → CRM settings**.

| Section | What to set |
|---|---|
| **Brand** | Business name, logo (https PNG or JPG), brand colour, address, phone, email, website, tax/VAT number and a footer line. Shown on quote PDFs and on the quote, review and referral pages. An empty name uses your white-label brand name, then your account name |
| **Quote defaults** | Number prefix (default `Q-`) and next number (a number that is already used is refused), currency, default tax %, validity (default 14 days), what happens **When the customer accepts**, **Tell me on WhatsApp when a quote is accepted**, default terms and the message sent with the quote link |
| **Sending** | The WhatsApp number that sends these messages (default: your default connected number), the default customer language, and a template for Cloud API messages outside the 24-hour window |

> **Warning:** On a **Cloud API** number, quotes, points notices, review requests, campaigns and cart reminders reach a customer outside the 24-hour window only through an approved template. Create one in WhatsApp Manager with a single body variable `{{1}}`, then enter its name and language code in **Sending**: the whole WABEK text is passed as `{{1}}`. Without it, those messages only reach customers who wrote to you in the last 24 hours. Numbers connected with WhatsApp Web don't need a template. See [The 24-hour window](/docs/getting-started/messaging-window).

Customer messages use the contact's `language` variable when it is set (Arabic, English, French or Turkish), otherwise the default customer language. Each message text can be changed per language.

## 2. Quotes

1. Go to **CRM → Quotes → New quote**.
2. Pick a contact or type the customer's name and WhatsApp number. Add a subject, language, currency and **Valid until** date.
3. Add **Line items** (quantity, unit price, discount %, tax %) and an optional **Quote discount** (percent or fixed amount). Totals are calculated for you.
4. Choose **When the customer accepts**: *Only mark the quote accepted*, *Create an order* (an order in **Orders** with the quote's lines, see [Commerce](/docs/guides/commerce)) or *Mark the linked deal as won* (choose the **deal**; a deal in another currency is won and keeps its value). **Create quote** on an open deal fills in the deal, its customer and its currency.
5. Click **Save**, then **Send on WhatsApp**. You can also **Download PDF**, **Copy link** or **Open customer page**.

The customer page (`https://waabek.com/q/…`) shows your brand, the lines and the terms. The customer can download the PDF, **accept** (typing their name) or **decline** (with an optional reason). The status moves through *Draft → Sent → Opened → Accepted / Declined*; a sent quote past its date becomes *Expired* and can only be sent again with a new date.

You can still change a quote the customer already has; WABEK asks first. A customer who has the older version open can't accept it: the page shows the new one and asks them to read it again.

With *Create an order*, the order costs exactly what the customer accepted, tax included. A line with a fraction, such as 2.5 hours, becomes one item with the quantity in its name. If the order cannot be created, you get a notification, and the quote page says why and lets you try again with **Create the order**.

**Tracking** shows when the quote was sent, first and last opened, how many times, and the reading time of each viewing session. A quote the customer has answered can't be edited — use **Duplicate** to make a new version.

## 3. Loyalty points and coupons

Open **CRM → Loyalty & coupons** and turn the programme on in **Settings**:

- **Points per 1 unit of currency spent** (e.g. `1` → an order of 250 earns 250 points) and an optional minimum order.
- Send a WhatsApp message with the points earned after each order.
- **Answer points, rewards and redeem messages automatically**, plus extra words for "balance".
- How long reward codes stay valid (default 30 days).

**Points are earned** when a purchase is recorded: a Wix order, a WooCommerce or other shop through the API, an order paid in full in **Orders** (not one that a store copies in already paid), a paid cash-on-delivery order, or **Record a purchase** for in-store and phone sales. The same order never earns twice: an order number you already recorded, or a coupon that isn't valid, is refused before anything is saved. Use **Adjust points** to add or remove points by hand.

**Rewards** (tab **Rewards → New reward**) set what customers get for their points, e.g. 10% off for 500 points. The number on each card is the one customers send; paused rewards have none. On WhatsApp customers send the exact word (not inside a sentence):

| Customer sends | Reply |
|---|---|
| `points`, `balance`, `نقاط`, `رصيد`, `mes points`, `bakiye` | Their points balance |
| `rewards`, `مكافآت` | The list of rewards |
| `redeem 1`, `استبدال 1` | A one-time personal coupon code; the points are deducted |
| `invite`, `دعوة` | Their referral link (when Referrals is on) |

**Coupons** (tab **Coupons → New coupon**): a code of 3–32 letters or digits, percent or fixed discount, minimum order, total uses, uses per customer, start and end dates. Shops check codes with the API and record their use with each order. Personal codes created by rewards and campaigns aren't listed there and don't count toward `max_coupons`. Resuming a paused code counts like creating one.

## 4. Referral programme

In **CRM → Referrals → Program settings**, turn the programme on and choose:

- Reward the customer when the friend **joins** (first WhatsApp message with the code, or an API sign-up) or **makes a first purchase** (with an optional minimum first order).
- **Points for the customer** and **Welcome points for the friend**.
- Whether to tell the customer on WhatsApp when they earn points.

Customers get their personal link by sending `invite` on WhatsApp, or you create it with **Invite a customer** (and can send it right away). The link `https://waabek.com/ref/…` shows your brand and a button that opens a WhatsApp chat with the code already typed. A referral is ignored if the friend is the customer themself, was already referred, or has already bought. The **Leaderboard** shows visits, friends who joined, rewarded referrals and points per customer; search it by name, phone or code. Points go into the same balance as **Loyalty & coupons**.

## 5. Google review requests

In **CRM → Google reviews → Request settings**:

1. Paste your **Google review link** (from Google Business Profile → Ask for reviews). `https://` is added when it's missing; an address that can't work is refused.
2. Set **Send to Google from** (default 4 stars), **Wait before asking** (default 2 hours), and when to ask: **After a purchase** and/or **After a conversation is marked resolved**.
3. Set **Ask the same customer at most once every** (default 90 days) and edit the request message.
4. Turn on **Send review requests automatically**.

The customer gets a link to a short page that asks for a 1–5 rating. At or above your threshold they go straight to Google; below it they write private feedback first (shown under **Private feedback**) and can still continue to Google. Everyone who rated is offered the link to Google. Requests that could not be sent are listed with the reason and don't count as sent. **Ask for a review** takes up to 1,000 numbers at a time, also local ones without the country code; numbers it can't use are counted for you: the first requests go out at once, the rest in the next minutes. Customers you asked within the time set in **Ask the same customer at most once every (days)** are left out, and WABEK tells you how many.

## 6. Auto campaigns

**CRM → Auto campaigns** has three ready-made campaigns. Click **Configure**, then switch each on:

| Campaign | Who gets it |
|---|---|
| **Birthday wishes** | Contacts whose date variable (default `birthday`, e.g. `1990-03-25` or `25/03`) is today — once a year |
| **Renewal reminders** | Contacts whose date variable (default `renewal_date`) is a set number of days away — up to three values, default 7 and 1 |
| **Win back inactive customers** | Customers with no order (loyalty purchases) or no WhatsApp message for a set number of days (default 60) — once per inactive period |

Each runs once a day at the **Send at** hour in your account's time zone. Birthday and win-back can include a one-time personal discount code (needs **Loyalty & coupons**). Opted-out and blocked contacts are skipped.

- **At most … messages per day** counts every message of the day, **Run now** included. Win-back starts with the customers who went quiet most recently and goes on with the next ones the following day.
- **When nothing can be sent** (no connected number, no approved template for a Cloud API number, message limit reached), nobody is marked as contacted. The card shows the reason, and we try again every 30 minutes until the evening, during the hours shown there.
- **Run now** sends the first messages while you wait and the rest in the background. **Latest messages** shows what was sent and why a message was not delivered. **Not confirmed** means that sending was cut off and the message may have arrived, so it is not sent again.

## 7. Abandoned-cart recovery

1. Connect your store: Wix carts arrive automatically from the WABEK app; for WooCommerce, turn on **Let WABEK send the reminders** in the WABEK WhatsApp plugin; other shops call `POST /api/v1/growth/carts` and `/api/v1/growth/purchases`.
2. In **CRM → Cart recovery**, set the **Reminder sequence**: up to three reminders, each later than the one before, at least 15 minutes and at most 14 days after the cart was abandoned and before **Stop after**, with its own message (placeholders for name, items, total and the cart link).
3. Set **Stop after** (default 7 days) and the **Stores** to use, then turn on **Send cart reminders**.

Reminders stop as soon as the customer orders. A cart that got at least one reminder and then ordered counts as **Recovered** (with the order amount); one that ordered before any reminder is just **Ordered**. One order counts once, even when the customer left several carts. You can **Stop reminders** for any cart. The page shows recovered revenue, recovery rate and results by store. Amounts in different currencies are shown separately.

- **A reminder that cannot be sent** (number disconnected, message limit reached, no approved template) is tried again every 20 minutes, up to six times; after that the next reminder has its turn. The list shows the reason under the cart's status.
- **While reminders are off**, or a store isn't ticked under **Stores**, its carts wait. They go on when you turn them back on, unless **Stop after** has passed by then.
- **After "Stop after (days)"** a cart that is still open is marked **Stopped**.

## Ads attribution and WhatsApp short links

Two related pages in the **CRM** menu use a separate permission group, `ads` (**Ads, WhatsApp links and ROI** in **Settings → Team**; the Marketing preset gets Edit):

- **WhatsApp links & QR** — one wa.me link and QR code per source (an ad, a post, a branch, a salesperson). Each opens WhatsApp with your message and a short tag, so the first message tells you where the customer came from. Plan feature `allow_wa_links`, limit `max_wa_links` (links you have created).
- **Ads & ROI** — which Click-to-WhatsApp ads, posts and tracked links bring leads, how many buy, and the return on what you spent. Add spend by hand or connect your Meta Ads account. A purchase is a confirmed or paid order (store or Commerce) or a won deal after the customer's first message from the source; a deal and its order count once. Amounts in different currencies are listed separately, and ROAS and ROI appear only when spend and sales are in the same currency. Plan feature `allow_ads_attribution`.

## Mobile app

Quotes, Loyalty & coupons, Referrals and Auto campaigns are also available in the WABEK mobile app.

## Related API

- [CRM growth API](/docs/api/crm) — purchases, carts, loyalty, coupons, referrals, review requests and quotes.
- [Lead source (attribution)](/docs/api/attribution) — where a contact came from.
