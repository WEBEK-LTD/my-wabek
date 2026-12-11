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

On **Today**, the right column lists confirmed and paid orders without a delivery. Select them, choose a courier — or **Automatic by delivery zone** (the least busy courier serving the order's zone) — and tap **Assign**. **Best order** sorts a courier's stops by distance from your store (set the store location in Commerce → Settings).

## 3. On the road

For each stop the courier can navigate (Google Maps, no key needed), call or WhatsApp the customer and update the status:

1. **Picked up** — the Commerce order becomes *shipped* (no message).
2. **Start driving** — the customer gets a WhatsApp message with the arrival time and a live tracking page. When the courier shares their location, the time follows their real position.
3. **Delivered** — with the proof you require (photo, signature, a 4-digit code sent to the customer on WhatsApp) and the cash received. The order becomes *delivered* and the cash is recorded as a payment.
4. **Could not deliver** — with a reason; the customer is told on WhatsApp and you get a notification to reassign it.

## 4. Close the day

**Cash** shows, per courier, the cash to collect, what was collected, what is missing and what is still to hand over. Tap **Record handover**, enter the amount received and WABEK keeps the difference.

## Settings

Proof required at the door, the customer messages (with your own text per language), the number they are sent from, minutes per stop and average speed for arrival times, automatic assignment and order status updates.

The map uses OpenStreetMap — no map key is needed. Developers: [Delivery API](/docs/api/delivery).
