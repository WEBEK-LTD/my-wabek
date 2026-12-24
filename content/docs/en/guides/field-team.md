---
title: "Field team: shop tablets, warranty labels, business cards, map and challenges"
description: "Put a tablet on your counter, print QR serial labels for your boxes, give every rep a digital business card, plan visit routes on a map and motivate the team with challenges."
seo_title: "Field team and in-store tools"
seo_description: "Tools for teams that meet customers in person: shop tablets, QR warranty labels, digital business cards, a map to plan visits and team challenges."
section: guides
order: 15
slug: guides/field-team
---

# Field team

The **CRM** menu has five tools for teams that meet customers in person:

| Tool | What it does | Plans |
|---|---|---|
| **Customer map & visits** | Customers on a map, visit planning with the shortest route, GPS check-in / check-out, notes and photos, offline mobile app | Pro, Business |
| **Business cards** | A public card per rep with vCard, QR and a WhatsApp button that credits the lead to the rep | Starter, Pro, Business |
| **Shop tablets** | A locked full-screen tablet page: check in / queue, join rewards, rate the visit, browse the catalog | Pro, Business |
| **Warranty labels** | Printable QR serial labels for product boxes, refusal of copied or fake serials, scan analytics | Pro, Business |
| **Team challenges** | Contests on real results with a live leaderboard, badges and prizes approved by a manager | Pro, Business |

Plan limits (cards, tablets, label serials per month, address look-ups per month, running challenges) are shown on each screen. Team members need the **Field team** section in their permissions (Settings → Team).

## Customer map and visits

Customers appear on the map when:

- they **share a location** on WhatsApp (it becomes their pin automatically),
- a **commerce order** has a delivery point or address,
- a contact **address field** is filled (choose the field key in **Map settings**; default `address`),
- a rep **checks in** at a customer without a pin, or you **place them** by hand.

Addresses are looked up in the background with **OpenStreetMap Nominatim** (free, no key, about one look-up per second), or with your own **LocationIQ** or **OpenCage** key (Map settings). A pin set by hand is never replaced by an automatic one. When a customer's address changes, the old pin stays until the new address has been found. A key belongs to one service: changing the service clears the saved key.

**Filters:** lifecycle stage, tag, owner and last visit (never visited, not in 30 / 60 / 90 days). Select customers on the map, choose a day and a rep, and press **Plan visits**.

**Visits & route:** pick the day, then **Optimize route** (the visits still to be made; finished, skipped and cancelled ones are listed below) — the order is computed in your browser (nearest neighbour, improved with 2-opt) from your start point (Map settings), your current location or the first visit. **Save order** keeps it for the rep; **Open in Google Maps** opens turn-by-turn directions (long routes are split into legs of up to 10 stops).

Each visit shows the check-in / check-out times, the distance from the customer's pin (a warning appears above the radius you set), the outcome, notes and photos. Owners and admins can open a finished visit again: choose **Planned** or **In progress**, and the earlier times are kept in the notes.

### Mobile app (offline)

In the WABEK app, **Visits** shows today's route. Reps can check in and out with GPS, write notes and take photos. The day's visits and customer cards (contact details, last notes, open deals) are kept on the phone, so everything works without signal; changes are sent when the phone is online again.

If the office changed the same visit meanwhile, the changes are merged: the further status wins (done before skipped before in progress), notes from both sides are kept, photos are combined, the earlier check-in and the later check-out are kept.

## Business cards

Create a card for each rep (owners and admins create any card; a rep can create and edit their own). A card has a photo, title, branch, phone, email, website, address, social profiles and a colour, and lives at `https://waabek.com/card/<address>`.

- **Chat on WhatsApp** opens your **business number** through a tracked link for that rep, so the first message is tagged and the new lead is credited to the rep.
- **Save contact** downloads a vCard.
- **QR & link** shows a QR code to print on flyers or packaging (downloadable as SVG).

The chat button appears by itself as soon as a WhatsApp number is connected, also on cards you made earlier.

Per rep you see views, saved contacts, WhatsApp taps and leads.

> Apple Wallet and Google Wallet passes need your own Apple developer certificate / Google issuer account, so they are not generated. Customers save the vCard or add the card to their home screen.

## Shop tablets (kiosk mode)

1. **Add tablet**, choose its modes, the queue line (for check-in), the WhatsApp number for messages and the look.
2. On the tablet open `https://waabek.com/kiosk` and type the **6-digit code** (valid 15 minutes, once).
3. Add the page to the home screen and lock the tablet: **Guided Access** on iPad, **screen pinning** on Android.

Modes:

| Mode | Customer sees | Result |
|---|---|---|
| Check-in & queue | Name and WhatsApp number | A queue number (sent on WhatsApp); today's appointment is recognised |
| Join rewards | Name, number, consent | Loyalty member (+ optional welcome points), welcome message on WhatsApp |
| Rate the visit | Five faces and a comment | A CSAT answer in **CRM → CSAT** |
| Browse catalog | Products by category | The product card sent to their WhatsApp |

The consent text shown with the WhatsApp box is saved with each sign-up. The tablet resets to the start screen after the idle time you set, and goes back to its own language when a customer picked another one. Set the **Country calling code** so customers can type their local number (`050 123 4567` or `50 123 4567`): the tablet shows the full number it will use. Someone who is already a member sees the balance and gets no second welcome message. Without internet the tablet keeps working: submissions are stored on the tablet and sent later (no WhatsApp message is sent for items older than 6 hours). Staff open the staff menu by **holding the logo for 3 seconds** (and the exit PIN, if set: type it and tap **OK**). **Remove PIN** in the tablet's settings turns it off. A big catalog loads **Show more** products from the internet; the first 300 also work offline.

When a message cannot be sent, the tablet shows a **QR code** the customer scans to write to your shop, and you get a notification. With an official (Cloud API) number, customers who have not written to you in the last 24 hours can only be reached with an approved template: choose one for the welcome and product messages under **Shop tablets** (see [Messages outside 24 hours](/docs/getting-started/messaging-window#messages-outside-24-hours)).

## Warranty labels

Registration pages stay in **CRM → Warranties → QR pages**. In **Warranty labels**:

1. **New batch**: choose the registration page, quantity (up to 5,000), an optional prefix and the label sheet.
2. **Print** the PDF (A4 24 / 14 / 40 labels or Letter 30, optional cut lines; large batches come in files of 480 labels) or download a **CSV** for a print shop.
3. Each QR opens `/warranty/<page>?s=<serial>`: the serial is filled in and counted as a scan.

Turn on **Only accept printed serials** for a page to refuse serials that are not in your batches. A serial can be registered once on every page: a copied label is refused and shown as **copied labels refused**. **Void unused serials** cancels the rest of a batch (for example a lost roll of labels). When you delete a warranty that was registered with a label, the label can be registered again.

Labels already on boxes keep working: when you change the link of a registration page, the old link still opens it, and a page that has printed labels can be turned off but not deleted. New batches can only be made for pages that are turned on.

## Team challenges

Owners and admins create a challenge with:

- **What counts:** deals won, revenue won (one currency), reply speed (minutes to the first human reply, lower wins, 5 replies minimum), CSAT (3 answers minimum), visits done (also when the office marks the visit as done), tasks done.
- **Who competes:** chosen members (or everyone), or teams.
- **Period**, an optional **target** (progress bar and a badge) and **prizes** for ranks 1–3.

The leaderboard is live and computed from your real data. Members are notified when a challenge starts, when the lead changes and when it ends. Stopping a challenge by hand keeps the table as it is at that moment, without prizes or badges. At the end the results are frozen, badges are given (champion, podium, target hit, winning team) and prizes wait in **Rewards** for a manager to approve or reject.

## API

See [Field team API](/docs/api/field-team).
