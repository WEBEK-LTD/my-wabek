---
title: "Own delivery"
description: "Deliver your orders with your own couriers: routes, live ETA on WhatsApp, proof of delivery and cash reconciliation."
section: guides
order: 15
slug: guides/delivery
---

# Own delivery

Deliver Commerce orders and confirmed COD orders with your own couriers. Available on **Pro** (up to 10 active couriers) and **Business** (unlimited).

## 1. Add couriers

**CRM → Couriers & routes → Couriers → Add courier.** Enter the name and WhatsApp number, the language of their messages and the delivery zones they cover (zones come from Commerce → Delivery zones).

- **External drivers** need no account: tap **Route link → Send on WhatsApp**. The link opens their route for the day on any phone. Creating a new link stops the old one.
- **Team members** can be linked to a courier. They see their route under **My deliveries** in the WABEK app and get a push notification for new stops.

## 2. Assign orders

On **Today**, the right column lists confirmed and paid orders without a delivery, and shipped ones whose delivery failed or was cancelled (search finds every shipped order). The oldest come first and the total is shown; **Show more** loads the next ones. Select them, choose a courier — or **Automatic by delivery zone** (the least busy courier serving the order's zone) — and tap **Assign**. **Best order** sorts a courier's stops by distance from your store (set the store location in Commerce → Settings).

The delivery follows its order until it is handed over: a new address, a payment or another total reaches the courier's page, and a cancelled order takes the stop off the route. The courier is told each time.

## 3. On the road

For each stop the courier can navigate (Google Maps, no key needed), call or WhatsApp the customer and update the status:

1. **Picked up** — the Commerce order becomes *shipped* (no message).
2. **Start driving** — the customer gets a WhatsApp message with the arrival time and a live tracking page. When the courier shares their location, the time follows their real position.
3. **Delivered** — with the proof you require (photo, signature, a 4-digit code sent to the customer on WhatsApp) and the cash received. The order becomes *delivered* and the cash is recorded as a payment. A stop left over from an earlier day counts on the day it is delivered.
4. **Could not deliver** — with a reason; the customer is told on WhatsApp and you get a notification to reassign it. It stays under **Needs attention** until it is planned again. The new try starts without the photo, signature, code and cash of the one before; those stay in the timeline.

If the customer's code cannot be sent, the courier calls the office: open the delivery, tap **Delivered** and write how you know it arrived. Your name and note stay in the timeline.

## 4. Close the day

**Cash** shows, per courier, the cash to collect, what was collected, what is missing and what is still to hand over. Tap **Record handover**, enter the amount received and WABEK keeps the difference. Each currency has its own amounts and its own handover.

If the courier typed a wrong amount, open the delivery and correct **Collected** under Cash: the payment on the order changes with it, a second one is never added. Cash that was already handed over can only be corrected by the account owner or a team admin, with a reason; the handover then shows the new expected amount.

## Settings

Proof required at the door, the customer messages (with your own text per language), the number they are sent from, minutes per stop and average speed for arrival times, the time zone (first taken from your account, or from the browser that opens the page), automatic assignment and order status updates. With an official (Cloud API) number, also choose the approved templates under [Messages outside 24 hours](/docs/getting-started/messaging-window#messages-outside-24-hours); the code needs a template of the category Authentication.

The map uses OpenStreetMap — no map key is needed. Developers: [Delivery API](/docs/api/delivery).
