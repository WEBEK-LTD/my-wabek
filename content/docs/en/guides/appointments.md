---
title: "Appointments, queue and events"
description: "Take bookings on WhatsApp and from your own booking page, send reminders, take deposits, run a QR queue and sell event tickets."
section: guides
order: 14
slug: guides/appointments
---

# Appointments, queue and events

The **CRM** menu groups three tools for businesses that receive customers:

- **Appointments** — services, staff, a calendar, a public booking page and booking inside WhatsApp, with confirmations, reminders, deposits, a waitlist and no-show protection.
- **Queue** — a turn system for clinics and salons: customers scan a QR code, get a number and follow their turn on WhatsApp.
- **Events** — an event page with registration (free or paid), a QR ticket sent on WhatsApp and check-in by scanning.

> **Note:** These tools are included in the **Pro** and **Business** plans. The number of staff members, queues and events per month depends on your plan. Free and Starter accounts see an upgrade screen.

Every customer who books, joins a queue or registers becomes a contact in your account (when your contact limit allows).

## 1. Settings

Open **CRM → Appointments → Settings** first.

| Setting | Description |
|---|---|
| Booking link | Your public page `https://waabek.com/book/<link>`. Letters, digits and dashes |
| Business name, logo, colour, intro, address | Shown on the booking, queue and event pages and in WhatsApp messages. The logo must be an `https://` address |
| Time zone and currency | All times are shown and computed in this time zone |
| Time step | Distance between offered start times (5–240 minutes, default 15) |
| Minimum notice | How soon customers can book (default 60 minutes) |
| Booking horizon | How far ahead customers can book (default 60 days) |
| WhatsApp number | The number that sends booking messages. Default: your first connected number |
| Message language | Language of customer messages (Arabic, English, French, Turkish). Default: your account language |

## 2. Services

Each service has a name, description, **duration**, price, optional **buffer** time before and after (the staff member stays busy), a colour and an optional deposit amount.

- **Staff:** choose who performs the service. With no one chosen, every active staff member can.
- **Bookable online (booking page and WhatsApp):** hidden services can still be booked from the dashboard, WhatsApp is limited to visible ones.
- Deleting a service that already has appointments archives it instead.

## 3. Staff, working hours and time off

Add each staff member with a colour (used in the calendar). **Working hours** are set per weekday, with up to six ranges per day (for example 09:00–13:00 and 16:00–21:00). Hours may run past midnight (18:00–02:00). New staff start with Monday–Friday, 09:00–17:00. If the person also signs in to WABEK, choose them under **Team member**: their appointments then count on their own **My day** and morning brief. Appointments of staff without a linked team member count for the account owner.

**Time off** blocks a staff member — or the whole business — for a period (holidays, training). Booked appointments are never double-booked: one staff member cannot have two active appointments at the same time.

### Google Calendar

Each staff member can connect their own Google Calendar (**Connect Google Calendar** on their card):

- New, moved and cancelled appointments are written to their calendar.
- Every 10 minutes WABEK reads the calendar: other busy events block those times for bookings (free / "transparent" events are ignored).
- Moving a WABEK appointment in Google moves it in WABEK and tells the customer; deleting it cancels the appointment.
- **Disconnect** removes the link and the blocked times that came from Google.

## 4. The calendar

**CRM → Appointments** shows the calendar by day, week or month, for everyone or one staff member. From an appointment you can confirm it, mark it completed or **no-show**, move it, cancel it (the customer is told on WhatsApp), add notes or resend the confirmation. Each appointment shows the customer's **no-show risk**.

You can also book from the dashboard. Staff may book outside working hours when needed, and can ask that customer for a deposit.

## 5. The booking page

Share `https://waabek.com/book/<link>` (in your WhatsApp profile, Instagram bio, website). Customers choose a service, a staff member (or anyone), a day and a time, then enter their name and WhatsApp number. They receive the confirmation on WhatsApp with a link to **view, move or cancel** their appointment.

A number typed without a country code (for example `050 123 4567`) gets the country of your account. When that is not possible, the page asks for the full number.

Customers can cancel or move only while **Customers can cancel or reschedule themselves** is on and the appointment is further away than the cancellation notice (default 2 hours).

## 6. Booking on WhatsApp

When a customer sends one of your **booking keywords** (default: `book`, `booking`, `appointment`, `حجز`, `موعد`, `rdv`, `réserver`, `randevu`) — the whole message, not a word inside a sentence — WABEK answers with a menu:

```
Service → Day → Time → Name (only if we don't know it yet)
```

- **Cloud API numbers** get interactive lists inside the 24-hour window.
- **WhatsApp Web numbers** get numbered text menus; the customer replies with the number.
- Replying `0` starts over. After two answers that don't fit the menu, the conversation goes back to your other bots.
- If no times are free, the customer can reply `WAIT` (`انتظار`) to join the waitlist.

These replies are handled before your automations, chatbot and AI assistant, so they don't answer at the same time.

## 7. Confirmations and reminders

Every booking gets a WhatsApp confirmation. Reminders go out before the appointment — by default **24 hours** and **2 hours** before (up to four, configurable). A reminder that was already due when the customer booked is skipped.

With **Ask customers to confirm** on, the reminder asks the customer to reply:

```
1 — Confirm
2 — Reschedule
3 — Cancel
```

**Reschedule** and **Cancel** are offered only while the customer can still change the appointment. The question ends when the appointment starts.

Words work too (`yes`, `نعم`, `confirm`, `تأكيد`, `cancel`, `إلغاء`, …). Choosing **Reschedule** sends a menu of new days and times.

> **Warning:** On a **Cloud API** number, a message to a customer who has not written to you in the last 24 hours can only be an approved template. The card **Messages outside 24 hours** on the settings page (and on the Queue and Events pages) lists every message of this section, with a ready text to create each template and a place to choose it. Without a template, messages outside the window are not delivered. WhatsApp Web numbers are not affected. See [The 24-hour window](/docs/getting-started/messaging-window).

## 8. Deposits

Ask for a deposit to confirm a booking, paid with **your own Stripe account**:

1. In Settings → **Deposits**, paste your Stripe secret key (`sk_…` or a restricted `rk_…` key). WABEK checks it with Stripe before saving.
2. In Stripe → Developers → Webhooks, add the **webhook URL** shown in Settings (`https://waabek.com/api/appointments/stripe-webhook/…`) with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`, then paste its signing secret (`whsec_…`).
3. Turn on **Require a deposit for online bookings**: a fixed amount or a percentage of the service price. A service can have its own amount.

The booking is then **Awaiting deposit** and the time is held (default 30 minutes; Stripe payment links last at least 30 minutes). The customer receives the payment link on WhatsApp. When the payment arrives the appointment is confirmed; if it is not paid in time, WABEK checks the payment once more, then releases the time, tells the customer and offers the time to the waitlist.

Keys are stored encrypted and are never shown again. Refunds are made in your Stripe dashboard. When you cancel a booking or a ticket that was already paid, it shows **Refund needed**: send the money back in Stripe, then press **Mark as refunded**.

## 9. Waitlist

Customers join the waitlist from WhatsApp, the booking page, or you add them from the dashboard (service, optional staff member and preferred day).

When a time frees up (a cancellation, a move, an unpaid hold), it is offered on WhatsApp to the **first person waiting** for that service — and that staff member or day, if they chose one. They reply `YES` within the offer time (default 30 minutes) to book it. If they say no or don't answer, the next person gets it. Nobody is offered the same time twice.

## 10. No-show risk and protection

Each booking gets a no-show risk from **0 to 100**, based on the customer's history with you: past no-shows, late cancellations (less than 24 hours before), reminders left unanswered, being a new customer and booking far ahead raise it; completed visits, confirming and paying a deposit lower it. Below 35 is low, from 60 high.

With **No-show protection** on, a booking from the booking page, WhatsApp or the API whose risk reaches your threshold (default 60) is either:

- **asked to confirm** — it stays *Awaiting confirmation* until the customer replies `YES`, or
- **asked for a deposit** — when Stripe is set up.

Marking appointments **No-show** in the calendar keeps the score accurate.

## 11. Queue with QR

In **CRM → Queue**, create a line (for example "Reception") with a ticket prefix, an average service time and when to warn customers (default: 3 people ahead). Print or show its **QR code**; it opens `https://waabek.com/queue/…`.

1. The customer scans, enters a name and WhatsApp number and gets a number such as `A-007`, plus a WhatsApp message with their place and a live page.
2. They receive "3 ahead of you", "you're next" and "it's your turn" as the line moves.
3. On the staff screen, **Call next** finishes the current ticket and calls the next one. You can also add walk-ins, skip or cancel tickets, and open or close the line.

Numbers restart every day (in your time zone). A customer who scans again the same day keeps the same ticket: the phone that took it can open it again, and the link goes to that number on WhatsApp. A number of an earlier day is no longer valid; the page says so and asks for a new one.

## 12. Events and QR tickets

In **CRM → Events**, create an event with its date, venue, cover image, capacity and price (free, or paid with your Stripe keys), then publish it. Share its page `https://waabek.com/e/<link>`. Dates and times are entered and shown in your business time zone, whatever the clock of your computer says.

- **Free:** after registering, the attendee receives the ticket QR code on WhatsApp (an image plus a link to the ticket page).
- **Paid:** the attendee receives a payment link; the ticket is sent when the payment arrives. Unpaid seats are released after the hold time.
- Registering again with the same number resends the same ticket on WhatsApp; the page itself does not show it, so nobody can open the ticket of someone else.
- Without a connected number, the ticket opens on the page and can be saved there. For guests you add yourself, WABEK shows a link to copy.

At the door, open **Check-in** on a phone and scan tickets with the camera. Each scan shows **Checked in**, **Already checked in**, **Another event**, **Cancelled**, **Not paid** or **Not found**. The event page shows the **attendance report**: registered, checked in, attendance rate, awaiting payment and cancelled. You can also add guests (after a question also beyond the capacity), resend a ticket, cancel a registration or undo a check-in.

## Team access

In **Settings → Team**, the section **Appointments, queue and events** can be hidden, view-only or editable for each member. The **Support** preset includes edit access. See [Team and roles](/docs/guides/team-roles).

## API

Book and manage appointments from your own systems: [Appointments API](/docs/api/appointments).
