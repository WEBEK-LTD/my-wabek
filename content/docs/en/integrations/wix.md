---
title: "Wix"
description: "Connect a Wix store to WABEK through the Wix app or through Wix Automations to send order notifications."
section: integrations
order: 3
slug: integrations/wix
---

# Wix

There are two ways to connect Wix:

| Method | When to use it |
|---|---|
| **The WABEK app on the Wix App Market** | Recommended for Wix Stores; setup is automatic |
| **Wix Automations** (HTTP request) | For custom events such as forms and members, or if you do not use the app |

## Method 1: The Wix app

1. In WABEK, open **Wix**, then the **My stores** tab, and click **Install on Wix**.
2. In the Wix App Market, click **Add to Site** and choose your site.
3. In the Wix dashboard, open **Apps → WABEK WhatsApp**. Your account is created and connected automatically.
4. Click **Open Full Dashboard**, then connect a WhatsApp number on the **WhatsApp** page. See [Connect a WhatsApp number](/docs/getting-started/connect-number).
5. In the **Messages** tab, edit the text for each event and turn events on or off.
6. From **My stores → Test message**, send a test message.

### Events

| Event | Name in Wix Automations | Sent when |
|---|---|---|
| Order confirmation | `order_placed` | When the customer places a new order |
| Payment received | `order_paid` | When the payment is confirmed |
| Order shipped | `order_shipped` | When the order is fulfilled with a tracking number |
| Order delivered | `order_delivered` | When the order has reached the customer (through Wix Automations) |
| Order cancelled | `order_cancelled` | When the order is cancelled |
| Refund completed | `order_refunded` | When the refund has been completed |
| Abandoned cart | `abandoned_cart` | When the customer leaves without completing the purchase |
| Cart recovered | `cart_recovered` | When the customer completes an abandoned cart (through Wix Automations) |
| Back in stock | `back_in_stock` | When a product the customer asked for is available again (through Wix Automations) |
| Chargeback | `order_chargeback` | When a customer disputes a payment with their bank |
| Chargeback reversed | `order_chargeback_reversed` | When a chargeback is withdrawn or settled in your favour |
| Booking received | `booking_created` | When a booking is created and awaits confirmation |
| Booking confirmed | `booking_confirmed` | When the booking is confirmed |
| Booking cancelled | `booking_cancelled` | When the booking is cancelled |
| Booking rescheduled | `booking_updated` | Only when the date or time of the booking changes |
| Event registration | `event_registered` | When a guest registers for an event |
| Tickets purchased | `event_ticket_purchased` | When a ticket order is confirmed |
| Restaurant order accepted | `restaurant_order_accepted` | When the restaurant accepts the order |
| Restaurant order ready | `restaurant_order_fulfilled` | When the order is ready or out for delivery |
| Plan purchased | `site_plan_purchased` | When a customer buys one of your site plans |
| Plan cancelled | `site_plan_cancelled` | When a customer’s site plan is cancelled |
| New member | `new_member` | When someone joins your site (through Wix Automations) |
| Form submitted | `form_submitted` | When a visitor sends a form (through Wix Automations) |

Events marked “through Wix Automations” are not reported to the app by Wix; add them with method 2.

### Variables

| Variable | Value |
|---|---|
| `{{customer_name}}` | Customer’s first name |
| `{{order_id}}` | Order number (e.g. 1042) |
| `{{total}}` | Order total with currency |
| `{{tracking_number}}` | Tracking link or number |
| `{{checkout_url}}` | Checkout link (abandoned cart) |
| `{{amount}}` | Disputed amount (chargeback) |
| `{{service_name}}` | Booked service |
| `{{event_name}}` | Event name |
| `{{plan_name}}` | Plan name |
| `{{date}}` | Date |
| `{{time}}` | Time |
| `{{site_name}}` | Site name |

A variable without a value is left out of the message.

### Use a WABEK account you already have

1. In the Wix dashboard, open **Apps → WABEK WhatsApp**, signed in as the owner of the site.
2. Click **Link my existing account**. A new tab opens; the link works for 20 minutes.
3. Sign in to your WABEK account there and confirm.

The store then sends from that account and its number. The account Wix had created stays, without a store.

### Your email address

An account created by the Wix app has no email address. Add yours on the **Wix** page or in the app inside Wix, or WABEK cannot email you when your number disconnects.

## When your number is disconnected

Messages go out from your main number only. While it is disconnected, messages about orders, bookings and events wait up to 24 hours (or until the booking or event starts) and go out within about 10 minutes of reconnecting. If several messages about one order wait, only the latest is sent. Cart reminders and back-in-stock messages do not wait. WABEK tells you once per outage; the **Wix** page shows how many messages are waiting.

## Method 2: Wix Automations

Use the **Send HTTP request** action in Wix Automations to send event data to WABEK.

1. Create an API key on the **API Keys** page in WABEK.
2. In Wix, open **Automations**, create a new automation, and choose a trigger (for example a form submission).
3. Choose the **Send HTTP request** action and configure it:
   - **URL:** `https://waabek.com/api/webhooks/wix`
   - **Method:** `POST`
   - **Header:** `X-API-Key: <your key>`
4. Add key–value pairs to the request body:

| Key | Required | Description |
|---|---|---|
| `event` | Yes | Event name (see below) |
| `customer_phone` | Yes | Customer number (`phone`, `billing_phone` and `buyerPhone` are also accepted) |
| `customer_name` | No | Customer name |
| `order_id` | No | Order number |
| `total` | No | Total |
| `tracking_number` | No | Tracking number |
| `checkout_url` | No | Cart link (or `cart_url`) |
| `service_name`, `event_name`, `plan_name`, `amount`, `date`, `time` | No | Values for bookings, events, plans and disputes |
| `site_name` | No | Site name |

`event` is one of the names in the events table above. Your texts and switches under **Wix → Messages** apply here too.

> **Note:** If the Wix tool does not let you add headers, sending the key in the URL as `?api_key=` is still accepted for existing setups, but it is **deprecated** and may be disabled later. See [Authentication](/docs/api/authentication).

Request and response details are in the [Wix Automations reference](/docs/api/wix-automations).

## The 24-hour window

On **Cloud API** numbers, if the customer is outside the 24-hour window, WhatsApp accepts only an approved template. Choose the templates once under **Wix → Messages**; without one, the message is not sent and the message log says why. See [24-hour window](/docs/getting-started/messaging-window).

Custom texts saved under **Dashboard → Wix → Messages** apply to all your linked stores; texts saved earlier per store in the Wix panel are still used for events you did not customise in the dashboard.
