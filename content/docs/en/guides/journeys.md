---
title: "Customer journeys"
description: "Design journeys on a visual canvas: start steps, waits, branches, messages on WhatsApp and other channels, CRM actions, goals, versions and live stats."
section: guides
order: 15
slug: guides/journeys
---

# Customer journeys

**CRM → Journeys** lets you draw what happens to a customer over days or weeks — a welcome series, a lead follow-up, a review request after a purchase, a birthday greeting or a win-back campaign — on a visual canvas.

> **Note:** Journeys are included in the **Business** plan (all active journeys; up to 50,000 enrolments a month). Other plans see an upgrade screen. Team members need the **Journeys, sandbox and landing pages** section (view or edit).

Journeys run on top of the same sending rules as your automation flows: plan message limits, opt-out (STOP), blocked contacts, and — on top of that — frequency caps, quiet hours and your monthly messaging budget.

## 1. Start from a template

Click **New journey** and pick a starting point:

| Template | What it does |
|---|---|
| Welcome series | Greets new subscribers (tag `new-subscriber`), asks for consent, follows up when they do not reply |
| Lead follow-up | A form lead gets a message, a deal and a task for your team, then a reminder in business hours |
| After purchase | Thanks buyers, asks for a 1–5 rating two days later and sends unhappy customers to a person |
| Birthday | A yearly greeting on the contact's `birthday` custom field |
| Win-back | An A/B test of two offers for a segment of inactive customers |
| Blank canvas | Only a start step |

Messages are written in your interface language; change everything before you publish.

If the journeys send from a WhatsApp Cloud API number, messages before the customer's first reply come as empty **WhatsApp template** steps: free text would not be delivered there. Each step's name says what it is for; choose one of your approved templates in it.

## 2. The canvas

- **Add a step:** drag it from the panel onto the canvas, or select a step and tap a step in the panel — it is added below and connected to the first free output. On phones and tablets use **Add step**.
- **Connect steps:** drag from the dot under a card to the next card. Each output leads to one step; a new connection replaces the old one.
- **Move around:** drag the background to pan; scroll, pinch or use the + / − buttons to zoom. The minimap shows where you are.
- **Keyboard:** arrows move the selected step, **Delete** removes it, **Ctrl/⌘ + D** duplicates, **Ctrl/⌘ + Z** undo, **Ctrl/⌘ + Shift + Z** redo, **Ctrl/⌘ + S** saves.

The draft saves itself a moment after each change. Steps that need fixing are outlined in red; a branch whose path is not connected shows a warning.

## 3. Steps

### Start (one per journey)

| Step | Starts when |
|---|---|
| Enters a segment | A contact matches one of your segments (Contacts → Segments). Contacts who already match when you publish do not enter, unless you turn on *Also enrol contacts who already match*. Whoever leaves the segment and comes back may enter again (see re-entry below) |
| Submits a form | Any form is sent, or only the landing page or lead form you choose. Form answers are available as `{{trigger.<field>}}` |
| Deal reaches a stage | A deal linked to a contact is created in, or moved to, a pipeline stage |
| Order paid | An order is paid: Commerce, cash on delivery or a connected store (optionally above a minimum total). The same store order counts once |
| Tag added | A contact gets a tag, whoever adds it: your team, a bot, the API or an import |
| Date (birthday…) | A date custom field (format `YYYY-MM-DD`) matches today, every year or once, with an offset in days |
| API event | Your system calls `POST /api/v1/journeys/events` with this event name — see [Journeys API](/docs/api/journeys) |
| Added by hand | You enrol contacts from the journey or through the API |

### Timing

| Step | Behaviour |
|---|---|
| Wait | A fixed time: minutes, hours or days (up to 365 days) |
| Wait for a time window | Until the next moment inside chosen days and hours, in the contact's time zone (from their phone number). In a loop, contacts go round once per opening; publishing asks for another wait inside the loop |
| Wait for an event | Until the contact replies, an order is paid, a deal is won, a tag is added, a form is sent or an API event arrives — or until the timeout. **Happened** and **Timed out** are two separate paths; an event in the last minute still counts as **Happened** |

### Branches

| Step | Paths |
|---|---|
| If contact field | Yes / No on name, phone, email, tags, lifecycle stage, lead score, a custom field or a trigger value |
| If in segment | Yes / No |
| If the reply… | Yes / No on the latest reply: contains, equals, has any keyword, is a number, anything (a photo or voice message counts too). Place it after **Wait for an event → reply** |
| A/B split | 2–4 variants with shares adding up to 100%. Each contact always gets the same variant. Removing a variant also removes its arrow |

### Messages

| Step | Notes |
|---|---|
| WhatsApp message | Free text with placeholders. On the WhatsApp Cloud API, free text is only delivered inside the 24-hour window |
| WhatsApp template | An approved template with body variables — use it for messages outside the 24-hour window. A number linked by QR code sends the template's text, if your account also has a WhatsApp Cloud API number to read it from; otherwise the step fails, and the publish dialog warns you |
| Send products | Up to 10 products from your catalog (Commerce → Products), in the order you chose them, with image, price and link |
| Email, SMS, Instagram | Run once those channels are connected to your account. Until then the step is skipped and logged. Instagram accepts automatic messages only within 24 hours of the customer's last message; after that the step fails and the journey continues |

Contacts without a phone number (from Instagram, Messenger, Telegram or email) can be in a journey too. WhatsApp and SMS steps are skipped for them, with the reason in the trace.

Placeholders: `{{name}}`, `{{phone}}`, `{{email}}`, any custom field such as `{{city}}`, trigger values such as `{{trigger.order_total}}`, and `{{last_reply}}`.

### CRM and integrations

Create task · Create deal · Update field · Add / remove tag · Set lifecycle stage · Hand over to a person (opens the conversation for your team) or to the AI sales agent · Call webhook · Enroll in a sequence (choose it by name; a paused one is marked) · Run an existing automation flow.

**Call webhook** sends a `POST` with JSON (`event: "journey.step"`, the contact and the trigger data) to an `https://` URL, signed with `X-Wabek-Signature = HMAC-SHA256(secret, timestamp + "." + body)` and `X-Wabek-Timestamp`. The secret is in **Journeys → Settings → All journeys**.

### Goals and exit

A **Goal** (order paid, deal won, contact replied, has a tag, lifecycle stage, field value) is checked on every step — it needs no arrow. As soon as a contact reaches it, they move to the goal, count as **converted** and leave the journey (or continue from the goal if you turn off *Leave the journey*). **Exit** ends the journey on that path.

## 4. Publish and versions

Click **Publish**. Publishing is blocked while a step needs fixing; the dialog lists each problem and jumps to the step. Every publish creates a new **version**:

- New contacts enter the latest version.
- Publishing never messages old contacts by surprise. Choosing another segment, tag or date field makes the start step begin anew; contacts who already match enter only if you ask for them.
- Contacts already in the journey finish on the version they started — editing never breaks a running enrolment.
- **Pause** keeps contacts where they are (replies are not claimed while paused); **Resume** continues with the time that was left. A wait that ended during the pause goes on right away, but messages keep to the journey's time window. Contacts who enter the segment during a pause do not start later. **Archive** stops everyone for good and keeps the history. It first tells you how many contacts are inside and offers **Pause** instead.

## 5. Limits, re-entry and sending rules

**Settings → This journey**: whether a contact can go through the journey again (never, after finishing, or even while still in it), days before re-entry, a maximum number of contacts in total and at the same time, a per-journey daily message cap, and whether to skip opted-out contacts. Contacts who find no room because of a maximum enter as soon as there is room.

**Settings → All journeys**: messages per contact per day and per week across all journeys, quiet hours and Ramadan windows (your **Send rules** in the contact's time zone), the monthly messaging budget (paid template messages are skipped once it is reached), and the number to send from. A message that would break a cap or quiet hours waits until it is allowed.

If the number to send from is not connected, WhatsApp steps wait for it for up to 24 hours; then the step fails and the journey continues. Another number is never used in its place.

If your plan ends and no longer includes journeys, live journeys are paused and you get a notification. You can still look at them, pause or archive them and stop contacts. After you upgrade, open each journey and press **Resume**.

## 6. Live stats and contacts

Turn on **Live stats** to see on each step how many contacts **entered**, are **waiting** there now and later **converted**, for any version. **More → Contacts in this journey** lists enrolments, newest first, with a search by name or number, their current step, the step-by-step trace of each, a button to stop one, and a box to enrol a contact by hand.

## 7. Replies and other bots

When a journey is waiting for a contact's reply, that reply goes to the journey only — your automation flows, chatbot and AI assistant do not also answer it. Other replies follow the usual order (STOP/START, scheduling, support, orders, then bots).

## Test before you publish

Use **Test** in the builder (or **CRM → Test sandbox**) to run the draft against a simulated contact. See [Test sandbox](/docs/guides/sandbox).
