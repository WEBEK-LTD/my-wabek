---
title: "WhatsApp Flows"
description: "Interactive forms inside WhatsApp: customers book an appointment with live free times or request a quote that becomes a deal."
section: guides
order: 16
slug: guides/whatsapp-flows
---

# WhatsApp Flows

WhatsApp Flows are interactive forms that open inside the chat. Instead of typing back and forth, the customer taps a button, fills a short form in WhatsApp and submits it. WABEK builds the form from your own data, publishes it on your number and turns every answer into real work:

- **Booking flow** — the customer picks a service and a day, sees the **free times live from your calendar**, chooses one and leaves their name. The appointment is booked with the same rules as your booking page.
- **Quote request** — the customer says what they need (product or service, quantity, budget, deadline, details). A **deal** is created in the pipeline you choose, with the answers as a note.

> **Note:** WhatsApp Flows are available on the **Pro** (10 flows) and **Business** (unlimited) plans, and only on numbers connected through Meta (**WhatsApp Cloud API**). WhatsApp Web numbers cannot show flows.

## Before you start

| You need | Where |
|---|---|
| A WhatsApp Cloud API number | **Numbers** → connect with Meta |
| For booking flows: Appointments on your plan and at least one active service | **CRM → Appointments → Services** |
| For quote requests: a CRM pipeline (the default one works) | **CRM → Pipelines** |

## Create a flow

1. Open **CRM → WhatsApp Flows** and click **New flow**.
2. Choose **Booking flow** or **Quote request**.
3. Give it a name (only you see it), pick the **number** and the **flow language** (English, Arabic, French or Turkish). Screens, buttons and the replies to the customer use this language.
4. Write the **message**: a header, the text and the button label the customer sees.
5. Set up the form:
   - **Booking** — the services to offer (none selected = every public service), how many days ahead customers can book, and whether to ask for notes.
   - **Quote request** — the pipeline and stage for new deals, the currency, and for each field (product or service, quantity, budget, needed by, details) whether it is off, optional or required. Add the product choices from your products or type your own.
6. **Contact details** — the name is always asked. Choose whether to ask for the email and add up to five **CRM custom fields**. Answers fill the contact when the field is still empty.
7. Check the **preview**: the message, every screen as the customer sees it, and the Flow JSON.
8. Click **Save and publish**.

Publishing uploads the flow to Meta. If Meta finds a problem, the flow shows **Needs attention** with Meta's explanation; fix it and publish again. A published flow cannot be edited on Meta: when you change it, **Publish changes** creates a new version and retires the old one. If Meta refuses the new version, the old one stays live for your customers and the reasons are shown on the flow.

Settings that are not part of the screens apply as soon as you save. If the number of a flow was removed, open the flow, choose another number and publish it again. A retired flow that you publish again counts against your plan's number of flows.

## Send a flow

Click **Send** on a published flow and pick a contact or type a WhatsApp number.

WhatsApp only allows interactive messages inside the **24-hour customer service window**: the customer must have written to this number in the last 24 hours. Outside the window WABEK refuses the send and tells you why. Contacts who opted out, blocked contacts and sample contacts are never messaged.

You can also send flows from your own system with the [WhatsApp Flows API](/docs/api/whatsapp-flows).

## What happens with the answers

| Flow | When the customer submits |
|---|---|
| Booking | The appointment is booked for the chosen service, time and staff member, and the usual WhatsApp confirmation is sent. If the time was taken in the meantime, the customer gets the next free times that day and can open the form again. |
| Quote request | A deal is created in your pipeline (source `whatsapp_flow`), the answers are saved as a note on the contact and the deal, and the customer gets a thank-you message. |

Every send and answer appears under **Sends and answers**, with a link to the appointment or the deal.

## Live free times

Free times are not written into the form. When the customer picks a day, WhatsApp asks WABEK (encrypted) for the free times of that service on that day, computed from staff working hours, time off, buffers and existing bookings. They are checked once more when the booking arrives, so two customers can never get the same slot.

## Team access

Flows belong to the **Lead capture** section of team roles: view-only members see flows and answers, members with edit access can create, publish and send.
