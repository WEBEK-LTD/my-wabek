---
title: "Support desk: tickets, knowledge base and contracts"
description: "Track customer requests as tickets with SLA targets and escalation, answer from a knowledge base, measure CSAT/NPS, get contracts signed on WhatsApp and manage warranties, maintenance and customer files."
seo_title: "Support desk and knowledge base"
seo_description: "Turn customer requests into tickets with SLA targets, answer from a knowledge base, measure CSAT and NPS, sign contracts on WhatsApp and manage warranties."
section: guides
order: 4
slug: guides/support-desk
---

# Support desk: tickets, knowledge base and contracts

The support desk tools live in the **CRM** menu, and each customer's contact page has a **Support & documents** card that gathers their files, tickets, warranties and contracts.

| Page | What it does |
|---|---|
| **CRM → Tickets** | Customer requests with priorities, SLA targets, automatic escalation and optional WhatsApp status updates |
| **CRM → Satisfaction (CSAT)** | A CSAT or NPS survey on WhatsApp after a ticket is resolved or a conversation is closed, with results per agent |
| **CRM → Knowledge base** | Articles your chatbot and AI assistant answer from, agents insert in the inbox, and customers read on a public help page |
| **CRM → Contracts** | Contract templates, signing links on WhatsApp, a one-time code, and a signed PDF with an audit trail |
| **CRM → Warranties** | Product warranties, maintenance plans and QR registration pages, with WhatsApp reminders |
| Contact page → **Files** | A private file library per customer |

## Plan availability

Each tool is switched on by its own plan feature. When your plan does not include one, its menu item is hidden and the page shows an upgrade screen. The live values per plan are on the **Pricing** page; see [Plans and limits](/docs/getting-started/plans-limits).

| Feature | Plan feature | Limit |
|---|---|---|
| Helpdesk tickets & SLAs | `allow_helpdesk` | — |
| CSAT & NPS surveys | `allow_csat` | — |
| Knowledge base articles | `allow_knowledge_base` | `max_kb_articles` |
| Contracts & e-signature | `allow_esign` | — |
| Customer file library | `allow_contact_files` | `max_file_storage_mb` |
| Warranties & maintenance | `allow_warranties` | — |

## Who on the team can use it

All six tools belong to the team permission group **Support desk: tickets, surveys, knowledge base, contracts, files and warranties** (`support`). In **Settings → Team** you set it per member:

- **View** — open the pages and read tickets, articles, results, contracts, files and warranties.
- **Edit** — everything that changes data: create, reply, assign, delete, upload, send contracts, change settings.

The account owner and team admins always have full access. The **Support** preset gives edit access. None of these pages are owner-only. See [Team and roles](/docs/guides/team-roles).

## Tickets

### Statuses and priorities

| Status | Meaning |
|---|---|
| **Open** | New request |
| **Waiting on customer** | You need something from the customer |
| **On hold** | Paused |
| **Resolved** | Solved — sends the satisfaction survey if it is on |
| **Closed** | Finished |

Priorities are **Low**, **Normal** (default), **High** and **Urgent**. Tickets show as a **List** or a **Board** (drag a card to change its status), with filters for status, priority, assignee (**Assigned to me**), category and **SLA breached**.

### Creating tickets

- **CRM → Tickets → New ticket**: subject, description, priority, category, assignee and customer.
- From a conversation: **Create ticket** in the customer panel of the inbox. The contact and WhatsApp number are filled in.
- Through the [Tickets API](/docs/api/tickets), from customers in the [customer portal](/docs/guides/customer-portal), and automatically for low-rated reviews when [Google reviews](/docs/guides/google-reviews) auto-tickets are on.

In a ticket, **Reply** adds a public reply (tick **Also send to the customer on WhatsApp** to send it), and **Internal note** is seen by your team only. Customers who only write on Instagram, Messenger, Telegram or email have no WhatsApp number: a reply in the ticket is saved there only, and **Answer in the inbox** opens their conversation. Choosing an assignee (the owner or an active team member) sends them a notification. The **Activity** timeline records every change, and shows the reason when a reply was not sent.

In the list, search by subject or ticket number. The **Board** shows each open status as a column with its total; **Load more** brings older tickets. On a customer's page, **View all** opens the list with that customer's tickets only.

### SLA targets and escalation

Open **CRM → Tickets → SLA & settings**:

1. **Business hours** — your time zone and opening hours for each day. Hours can run past midnight: from 18:00 to 02:00 the day ends the next morning.
2. **SLA targets** — a **First response** and a **Resolution** target per priority, whether the clock counts **Business hours** only, and an optional person to **Escalate to**. Defaults:

| Priority | First response | Resolution | Clock |
|---|---|---|---|
| Urgent | 30 min | 4 h | 24/7 |
| High | 1 h | 8 h | Business hours |
| Normal | 4 h | 24 h | Business hours |
| Low | 8 h | 72 h | Business hours |

3. **Escalation** — the default manager for tickets that miss a target.
4. **Customer updates** — send a WhatsApp message when a ticket changes status. Each status has a built-in text you can replace; use `{{number}}` and `{{subject}}`. Only tickets with **Send status updates to the customer on WhatsApp** ticked get them.
5. **Categories** — for example Billing, Delivery, Technical.

A public reply, or an agent moving the ticket out of **Open**, counts as the first response. A reply that was meant for WhatsApp but was not sent does not count. Changing the priority recalculates the due times from when the ticket was opened, and removes the breached mark if the new times are not over. Reopening a ticket starts a new resolution time. Every 5 minutes WABEK checks for missed targets: the ticket is marked breached, reassigned to the escalation manager (if one is set), and the owner, the manager and the previous assignee are notified.

## Satisfaction surveys (CSAT / NPS)

In **CRM → Satisfaction (CSAT)**, under **Survey settings**:

1. Turn on **Send the survey automatically**.
2. Choose the **Survey type**: **CSAT — rating from 1 to 5** or **NPS — 0 to 10, would you recommend us?**
3. Choose **Send after**: **A ticket is resolved**, **A conversation is closed**, or **Both**.
4. Optionally replace the **Question** and **Thank-you message**.

Cloud API numbers get an interactive list (one tap). WhatsApp Web numbers get a numbered message and the customer replies with the number (a comment after the number is saved). In an NPS survey the list has room for 10 to 1, so the question also says to reply with 0. A message that only happens to start with a number, such as “2 large pizzas”, is not taken as an answer. A customer gets at most one survey a day, and unanswered surveys expire after 3 days. Survey answers never trigger the chatbot or AI. Closed WhatsApp conversations only: other channels get no survey.

The page shows **CSAT** (share of 4 and 5 ratings), **NPS** (promoters minus detractors), average rating, response rate, a trend (by day, week or month, depending on the period), results **By agent** and the latest feedback. CSAT and NPS answers are never mixed: if you changed the survey type, you can switch between the two results. This page is also available in the WABEK mobile app.

## Knowledge base

1. In **CRM → Knowledge base → Categories**, add topics (for example Shipping).
2. **New article**: title, the answer (bold, lists, links), language, category and **Keywords** (other words customers use).
3. Turn on **Published** (drafts are never shown or used), **Show on the help page** (off = internal) and **Use for automatic answers**.
4. Use **Test a question** to see which articles a customer message would match, and under **What the AI reads** the exact text the AI gets. From a long article it gets the parts that fit the question, not the whole text.

**Settings** has two switches:

- **Answer customers from the knowledge base** (on by default) — the [AI assistant](/docs/guides/ai-assistant) reads matching articles before replying and cites them. When AI is off, the bot sends one article that clearly answers the question.
- **Publish a help page for your customers** — choose an **Address** (3–40 lowercase letters, numbers or dashes) and a **Page title**. Your page is `https://waabek.com/help/<address>`, with search and categories; bot answers then include a link to the article.

In the [inbox](/docs/guides/inbox), **From your knowledge base** suggests articles you can **Insert** into a reply.

**Limit:** `max_kb_articles` counts every article in the account, drafts included. Deleting an article frees a place.

## Contracts and e-signature

1. **CRM → Contracts → Templates → New template**: name, contract language (English, Arabic, French, Turkish) and text. Use `{{variable_name}}` for values that change; built-in: `{{contact_name}}`, `{{contact_phone}}`, `{{contact_email}}`, `{{company_name}}`, `{{date}}`.
2. **New contract**: choose the customer (or a WhatsApp number), the template, fill in the values (a missing customer name or email is asked for here and used for this contract only), choose how long the link is valid (3, 7, 14 or 30 days) and optionally edit the WhatsApp message (`{link}` places the link).
3. **Send on WhatsApp** — or **Save as draft** (the link validity and the message are kept for the later send). If WhatsApp does not accept the message, copy the link and share it another way.

The customer opens the link and goes through **Review → Verify → Sign**: a 6-digit code is sent to the **same WhatsApp number** (valid 10 minutes, 5 attempts), then they **Draw** or **Type** their signature and accept the consent text. They can also **Decline** with a reason.

Statuses: **Draft**, **Sent**, **Viewed**, **Signed**, **Declined**, **Expired**, **Voided**. After signing, a PDF with the contract text, the signature and the **audit trail** (times, IP address, device, SHA-256 document fingerprint) is created. **Download signed PDF** from the contract; it is also saved in the customer's **Files** (category Contract). **Resend link** makes the old link stop working; **Void** cancels a contract for good.

> **Note:** On a Cloud API number, a code to a signer outside the 24-hour window is sent with an approved authentication template: choose one for the **Signing code** under **Messages outside 24 hours** on the Contracts page. If the code cannot be delivered, the signer sees an error and should contact you. See [The 24-hour window](/docs/getting-started/messaging-window).

## Warranties and maintenance

**CRM → Warranties** has three tabs:

- **Warranties** — product, serial number, purchase date, coverage start and **Warranty length** (or a custom end date), and a **WhatsApp reminder** a chosen number of days before it ends, sent once with an offer to extend. The row shows whether it was delivered; if not, it says why. Statuses: **Active**, **Expiring soon** (30 days or less), **Expired**, **Void**.
- **Maintenance** — maintenance plans: a service, **Repeat every** N months, the next visit, an optional contract end date and linked warranty. A reminder is sent once before each visit (a changed date gets its own reminder); **Mark done** records the visit and sets the next one one interval later.
- **QR registration** — a page per product (`https://waabek.com/warranty/<link>`). Print its QR code on the box or invoice: buyers enter their name and number (and the serial, if **Ask for the serial number** is on), become a contact (within your contact limit) with a registered warranty, and can get a welcome message. While a page only accepts printed serials ([Warranty labels](/docs/guides/field-team#warranty-labels)), it always asks for the number.

Reminders go out between 9:00 and 20:00 in your account's time zone. When your number is offline, WABEK tries again for three days. In the menu of a row, **Send reminder now** (or **again**) sends it at once.

Printable QR serial labels with fake-serial checks are a separate tool: see [Field team](/docs/guides/field-team).

## Customer file library

On a contact's page, **Support & documents → Files** stores IDs, invoices, contracts and photos privately. Upload images, PDF, Word, Excel, PowerPoint, text or CSV files, up to 25 MB each, with categories Image, Document, ID, Contract, Invoice or Other. Files a customer sends you on WhatsApp are added automatically as links (voice notes and stickers are skipped). Downloads use short-lived private links. To show a file in the [customer portal](/docs/guides/customer-portal), use **Show in customer portal**.

**Limit:** `max_file_storage_mb` counts the size of files stored in WABEK — uploads and signed contract PDFs. Files linked from chat do not count. When the next upload would go over, it is refused ("Your file storage is full").

## Limits

| Limit | How it is counted |
|---|---|
| `max_kb_articles` | All articles in the account (published and drafts) |
| `max_file_storage_mb` | Megabytes of uploaded files and signed contract PDFs |

`-1` means unlimited and `0` means not included. Fixed limits: 25 MB per file, 20 tags per ticket, one survey per customer per day.

## Related API pages

- [Tickets](/docs/api/tickets)
- [Knowledge base articles](/docs/api/kb-articles) and [Knowledge base search](/docs/api/kb-search)
- [Create a contract](/docs/api/contracts-create) and [Get a contract](/docs/api/contracts-get)
- [Warranties](/docs/api/warranties)
- [Files](/docs/api/files)
