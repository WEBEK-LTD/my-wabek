---
title: "Deals, pipelines and tasks"
description: "Track sales on a deal board, design your pipeline stages, follow up with tasks and reminders, and see everything about a customer on one profile."
section: guides
order: 3
slug: guides/crm-sales
---

# Deals, pipelines and tasks

The **CRM** menu holds the sales side of WABEK:

- **Deals** — every sales opportunity on a board (or a list), moving through the stages of a pipeline until it is won or lost.
- **Pipelines** — the stages your deals go through, with a colour and a win probability for each.
- **Customers** — a profile for every contact with lifecycle stage, owner, lead score, custom fields, tasks, deals and a full activity timeline.
- **My tasks** — follow-ups and reminders for you and your team.
- **Duplicates** and **Fields & scoring** — keep customer data clean and shaped to your business.

## Plan availability

| Feature | Plan feature | Limit |
|---|---|---|
| CRM workspace (Deals, Pipelines) | `allow_crm` | — |
| Sales pipelines | `allow_crm` | `max_pipelines` — pipelines in the account |
| Open deals | `allow_crm` | `max_open_deals` — deals with status *Open* at the same time |
| CRM API & webhooks | `allow_crm_api` | — |
| Customer profiles (Customers, My tasks, notes) | `allow_crm_customers` | — |
| Custom fields | `allow_crm_customers` | `max_crm_custom_fields` — field definitions in the account |
| Saved views | `allow_crm_customers` | `max_crm_saved_views` — saved views in the account (shared by the team) |
| Duplicate detection & merge | `allow_crm_dedupe` | — |
| Lead scoring | `allow_lead_scoring` | — |
| Contact import | `allow_contact_import` | — |
| Customer file library | `allow_contact_files` | `max_file_storage_mb` |

For every limit, `-1` means unlimited and `0` means not included. The values for each plan are on the **Pricing** page; see also [Plans and limits](/docs/getting-started/plans-limits). Customer features also need `allow_crm`: if the CRM itself is off, they are off too. Without a feature, its page shows an upgrade screen.

## Who on the team can use it

In **Settings → Team**, the section **CRM: deals, customers, tasks and notes** (permission group `crm`) can be hidden, view-only or editable for each member. It covers Deals, Pipelines, Customers, My tasks, Duplicates and Fields & scoring.

- **View** — open the pages and read deals, customers, tasks and notes. Pages show *View only* and editing controls are hidden. A view-only member can still complete, reopen or snooze tasks assigned to them.
- **Edit** — create and move deals, change pipelines, create tasks, write notes, merge duplicates and change fields and scoring rules.

The **Support** preset includes edit access; the **Marketing** preset includes view access. A note's text can be edited or deleted only by its author, the account owner or a team admin. See [Team and roles](/docs/guides/team-roles).

## 1. Set up your pipeline

Your first pipeline (*Sales pipeline*, in your account language) is created the first time you open **CRM → Deals**, with five stages: New lead (10%), Qualified (25%), Proposal sent (50%), Negotiation (75%) and Closing (90%).

1. Open **CRM → Pipelines** (or **Pipelines** on the Deals page).
2. Select a pipeline, or click **New pipeline** — a new one also starts with five ready-made stages.
3. Rename stages, choose a colour, set the **Win %** (0–100), drag the handle or use the arrows to reorder, and **Add stage** (up to 20 stages per pipeline).
4. Choose the **Default currency** used for new deals.
5. Click **Save changes**. Use **Make default** for the pipeline that opens first on the Deals page.

When you remove a stage that has deals, you choose a stage to **Move its deals to**; the move happens when you save. If you then remove that stage too, you choose again for all of these deals.

> **Warning:** **Delete pipeline** deletes its stages and every deal in it, including deals of other team members. On the Business plan the deals go to the [recycle bin](/docs/guides/governance) and can be restored; on other plans they are gone for good. A team member who cannot see all of its deals cannot delete the pipeline. Your account always keeps at least one pipeline.

## 2. Work your deals

Open **CRM → Deals**. Switch between **Board** and **List**, pick a pipeline, and filter by owner (*My deals*, *Unassigned*, a member), status (Open, Won, Lost), expected close (*Overdue*, *Closing this month*, …) and creation date.

1. Click **New deal**, or **+** at the top of a stage. Enter the **Deal name**, **Value** and **Currency**, the stage, an optional **Win probability** (empty = the stage's %), **Expected close date**, **Owner**, **Contact**, **Source** and a **Description**.
2. Drag cards between stages (keyboard: Space to pick up, arrows to move, Space to drop).
3. Drop a card on **Won** or **Lost**, or use **Mark as won** / **Mark as lost** in the deal. A lost deal asks for a reason (Price too high, Chose a competitor, No budget, …). **Reopen deal** puts it back to open.
4. Click a card to open the deal panel: edit details (changes you typed are saved together with a stage move or **Mark as won** / **Mark as lost**), **Open chat** with the contact, add notes for your team and read the **Activity** history (stage moves, value changes, owner changes, won/lost).

The summary shows **Open deals**, **Pipeline value**, the **Weighted forecast** (each deal's value × its win probability) and how many open deals your plan allows. The amounts count every deal that matches the filters, with one amount per currency. The board shows the first 500 deals; use the filters or the list, which has pages and sorts by any column, to see the others.

You can also create a deal from a conversation: the customer panel in **Conversations** has a **Deals** section with **New deal** (source *Inbox*).

To move deals automatically (when a stage is reached, a deal is won, it stays too long in a stage…), see [Automation](/docs/guides/automation).

## 3. Tasks and reminders

**CRM → My tasks** lists open tasks grouped as **Overdue**, **Today**, **Upcoming** and **No due date**. Switch between **Mine** and **Everyone**, or show **Completed** tasks.

1. Click **New task** (here or on a customer profile).
2. Give a **Title**, optional **Details**, a **Priority** (Low, Normal, High, Urgent), a **Due date** and time, and a **Reminder**: at the due time, 15 minutes, 1 hour or 1 day before, at a set time, or no reminder.
3. Choose the **Assignee**; when someone else assigns them a task, they get a bell notification and a push on their phone.

**Remind me** (in a chat, on a customer profile and on a contact page) creates a reminder in one click: in 1 hour, tomorrow at 9:00, in 3 days, or a date you pick.

When a reminder is due, the assignee gets a bell notification in the dashboard, a push notification on their phone and an email. Reminders are checked every minute. Overdue tasks can also trigger [automation rules](/docs/guides/automation).

## 4. The customer profile

**CRM → Customers** lists your contacts with lifecycle stage, lead score, source, owner, tags and date added. Search, filter (stage, source, owner, score range, messaging status, tags, a custom field), sort, then **Save view** to keep a filter for the whole team. Select customers to **Set stage**, **Assign owner**, **Set field**, **Add tag** or **Remove tag** in bulk — on a page or on all matching customers.

Click a customer to open their profile:

| Part | What it shows |
|---|---|
| Header | Phone, email, source, tags, date added and last activity, messages received and sent, and the **Lifecycle stage** (Lead, Qualified, Customer, Repeat customer, VIP, At risk) and **Owner**, which you can change |
| Lead score | 0–100 with the breakdown of the rules that produced it (Cold, Warm, Hot) |
| Custom fields | The values of your custom fields, editable in place |
| Stage history | Every lifecycle change: when, by whom, and how (by hand, bulk edit, API, merge, automatic) |
| Open tasks | Tasks linked to this customer, with **New task** |
| Deals | This customer's deals and their stage or result |
| Activity | Notes and a timeline you can filter: Messages, Campaigns, Store, Notes, Tasks, Stage, Links, Deals |

Actions at the top: **Open chat**, **Remind me** and **New task**. **Messaging settings** opens the contact's page in **Contacts**.

### Notes and @mentions

In **Activity**, write an internal note (only your team sees notes). Type `@` to mention a teammate: they get a bell notification and a push on their phone, with a link back to the note. Notes can be pinned to the top, edited and deleted.

## 5. Custom fields, lead scoring and duplicates

**CRM → Fields & scoring**:

- **Custom fields** — add typed fields: Text, Number, Date, Dropdown (up to 50 options), Amount (with a currency) or File link. The **Variable key** (letters, numbers, `_ . -`) can't be changed later; it is used as `{key}` in messages and as `var_key` columns in CSV import/export. Removing a field keeps its saved values on customers.
- **Lead score rules** — the points and caps that add up to each customer's 0–100 score. Scores update automatically as customers are active. For scoring in depth, see [Insights and B2B](/docs/guides/b2b-insights).

**CRM → Duplicates** finds customers that look like the same person: same phone (last 9 digits), same email or same full name, among your newest 20,000 customers. Choose the profile to **Keep this one** (the oldest one with a phone number is suggested), then **Merge**. Everything the other profiles have moves to the kept one: messages, conversations, deals, orders, tickets, appointments, files, warranties, tasks, notes, loyalty points and history. The kept profile's own details win and its empty ones (name, email, company, branch, owner…) are filled from the others; tags and custom fields are combined; unsubscribed or blocked stays that way. If only another profile has a number WhatsApp can reach, the kept profile gets it. A second number or email address is saved in the custom field `phone_2` or `email_2`. When both were in the same running sequence or journey, only the one that got further goes on. In a group of three or more, untick **Include in the merge** for anyone who is a different person. **Not duplicates** hides the whole group for good.

> **Warning:** Merged profiles are deleted. A merge can't be undone.

To bring customers in from a file or another tool, use **CRM → Import contacts** (see [Contacts](/docs/guides/contacts)). Files attached to customers are managed with the support desk — see [Support desk](/docs/guides/support-desk).

## Limits

- **Pipelines** — every pipeline in the account counts toward `max_pipelines`. At the limit, **New pipeline** is disabled.
- **Open deals** — only deals with status *Open* count toward `max_open_deals`; won and lost deals don't. At the limit you can't create a deal or reopen a closed one until you close others.
- **Stages** — at most 20 per pipeline (fixed).
- **Custom fields** and **saved views** — every definition / view in the account counts, whoever created it.
- **Duplicates** — the scan covers the newest 20,000 customers.

## API

- [CRM: deals and pipelines](/docs/api/crm-deals) — list, create, move, win or lose deals; `deal.*` webhooks (needs `allow_crm_api`).
- [CRM: customers, tasks and notes](/docs/api/crm-customers) — lifecycle stage, lead score, custom fields, tasks and notes.
- [CRM growth](/docs/api/crm) — purchases, carts, loyalty, referrals, reviews and quotes.
