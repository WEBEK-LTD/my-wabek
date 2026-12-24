---
title: "Selling on WhatsApp"
description: "Catalog, orders from the chat, payment links, delivery zones, recurring orders and stock alerts."
seo_description: "Sell on WhatsApp with WABEK: set up your store, add products, take orders in the chat, send payment links, set delivery zones and run recurring orders."
section: guides
order: 14
slug: guides/commerce
---

# Selling on WhatsApp

**CRM → Orders, Products, Recurring orders, Delivery zones, Price lists, Store reports and Store settings** turn your WhatsApp number into a store. Commerce is included in the Pro and Business plans; price lists and discount approval in Business.

## 1. Set up the store

Open **Store settings**:

- **Store & tax** — store name (used in messages), base currency, default customer language, VAT rate and whether prices include VAT, store location (centre of distance-based delivery zones), low-stock threshold and payment reminders.
- **Currencies** — exchange rates against your base currency, typed by hand or fetched with **Fetch today's rates**. Each order keeps the rate of the day it was placed, so reports stay correct. When you change the base currency, the rates are converted to it; if the new one had no rate, they are cleared and you enter them again.
- **Payments** — connect your own merchant accounts: Stripe (cards, Apple Pay), Paymob (Egypt, KSA, UAE, Oman), iyzico (Turkey), Fawry reference codes (Egypt), Moyasar (mada, STC Pay), Tabby and Tamara (buy now, pay later). Copy each provider's **webhook URL** into its dashboard so payments are confirmed automatically. Turn on manual methods — InstaPay, Vodafone Cash, bank transfer, cash on delivery — with your instructions.
- **Messages** — the WhatsApp message the customer gets for each status (confirmed, paid, shipped, delivered, cancelled, returned), payment links and reminders, in Arabic, English, French and Turkish. Leave a text empty to use the default.
- **Connections** — WooCommerce REST keys, your Meta catalog ID (Cloud API numbers).

> **Note:** Cloud API numbers can only message a customer who has not written in 24 hours with an approved template. For each message you can name an approved template; its variables are filled in a fixed order, shown next to each message (for an order status: `{{1}}` customer name, `{{2}}` order number, `{{3}}` total). A template may have fewer variables than that. See [the 24-hour window](/docs/getting-started/messaging-window).

## 2. Add products

In **Products** add products by hand, or **Sync store** to import from WooCommerce or the Wix site linked to WABEK. Turn on **Track stock** to reserve stock with each order and get a notification at the low-stock threshold. Other systems can push products with the [Commerce API](/docs/api/commerce).

To send products in a chat, open the conversation and use **Send products** in the customer panel. With a Cloud API number and a Meta catalog (each product has its **Meta catalog retailer ID**), WhatsApp shows a native product message and the customer can add to cart and order. Otherwise WABEK sends a card with the image, price, description and link.

## 3. Orders

Orders come from:

- **The WhatsApp cart** — the customer orders from your catalog; WABEK creates the order, sends the summary and asks for their location.
- **The inbox** — **New order** in the customer panel: pick products, quantities, discount, address.
- **The dashboard** — **Orders → New order**.
- **Your stores and other systems** — the [Commerce API](/docs/api/commerce). The customer gets no message about these orders unless the store asks for it.

**New order** shows the total the customer will be asked for: their price list, the exchange rate, VAT and the delivery fee are already in it.

When the customer shares a location in WhatsApp, it becomes the delivery address of their latest order and the matching **delivery zone** sets the fee. Zones are a distance from the store, a drawn area (polygon), or a list of cities; the first matching zone wins and can be free above an amount. When a zone's fee is in a currency without an exchange rate, WABEK does not guess: it asks you to type the fee.

Move an order through **new → confirmed → paid → shipped → delivered** (or cancelled / returned) from the order page; the customer gets the message for each status. Cancelling or returning puts reserved stock back.

## 4. Getting paid

On the order page, **Request payment** sends a payment link, a Fawry code or transfer instructions on WhatsApp. Each order has a **payment reference** (like `WB1048K7`) the customer writes in manual transfers, so receipts can be matched to the order. Provider webhooks mark the order paid automatically; manual payments are confirmed with **Mark as received**. After paying, the customer sees a page that says the payment arrived only once the provider has confirmed it. When an order is paid in full, cancelled or returned, its other open payment requests are closed. Should money still arrive, it is recorded and you get a notification to check whether to pay it back. Money you already have, in cash or by transfer, is added with **Record payment**; the method does not have to be turned on in Store settings for that.

With the AI receipt reader on (**CRM → Payment receipts**), a picture of a transfer sent on WhatsApp is matched with your open store orders as well as your cash-on-delivery orders. A clear match is recorded as a payment of the order; anything else waits for your team. If a match was wrong, open the receipt, choose the right order (or **Reject**): the first order goes back to unpaid.

**Installments** split what is left to pay into dates; the customer is reminded before each date and when one is late (with a fresh payment link when a card provider is connected). Money that comes in outside the plan covers the earliest installments, and once the order is paid in full the reminders stop.

## 5. Recurring orders and alerts

**Recurring orders** repeat a delivery every few days, weeks or months. The customer gets a reminder before each delivery and the order is created on the day. They can reply **PAUSE** to put the whole recurring order on hold until they reply **RESUME** (in Arabic: تأجيل / استئناف). If the delivery date passed in the meantime, the order goes on the next day. The words إيقاف and إلغاء also pause the order while a reminder is waiting for an answer; at any other time they [unsubscribe the customer](/docs/security/consent-opt-out).

Customers can reply **NOTIFY &lt;code&gt;** when a product is out of stock, or **PRICE &lt;code&gt;** to hear about a price drop; they get a WhatsApp message when it happens. Waiting customers are listed in **Products → Customer alerts**.

## 6. Price lists (Business)

**Price lists** give wholesale, retail or VIP customers a percentage off or fixed prices per product, from a minimum quantity. Customers on a list get its prices on every order. In **Store settings** you can require a manager's approval for discounts above a percentage; owners and team admins approve on the order page. Until they decide, the order cannot be confirmed or paid and nothing is sent to the customer. If they reject it, the discount is taken off the total and the team continues at the full price or cancels the order.

## Team access

Team members need the **Commerce** section in their permissions (Team → member). Only the owner or a team admin can change store settings and payment keys.
