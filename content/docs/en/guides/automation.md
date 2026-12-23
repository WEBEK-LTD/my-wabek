---
title: "Automation, assignment and team chat"
description: "Automate the follow-up of deals, assign new leads to the right person, get alerted when a customer waits, run follow-up sequences, plan shifts and chat with your team."
section: guides
order: 15
slug: guides/automation
---

# Automation, assignment and team chat

Everything here lives in **CRM** in the dashboard menu (team chat is under **Conversations**).

## Plan availability

Each part has its own plan feature, so a plan can include some of them and not others. The live values for every plan are on the **Pricing** page; see [Plans and limits](/docs/getting-started/plans-limits).

| Feature | Plan feature | Limit |
|---|---|---|
| Automation rules | `allow_deal_automation` | `max_automation_rules` — active and paused rules together |
| Lead assignment | `allow_lead_assignment` | — |
| No-reply alerts | `allow_noreply_alerts` | — |
| Routing rules (VIP, value, keyword, ad, tag) and inbox priority | `allow_routing_rules` | — |
| Follow-up sequences | `allow_sequences` | `max_sequences` |
| Shift schedules | `allow_shifts` | — |
| Team chat | `allow_team_chat` | — |

Country, language and source routing comes with lead assignment; the other routing conditions need routing rules. When a plan loses a feature, its runs stop but your settings stay saved, and they start again when the feature comes back.

## Who on the team can use it

The pages need the **CRM automation** section in the member's permissions (**Settings → Team**): *View* to see rules, sequences, logs and assignments, *Edit* to change them. The built-in templates give *Marketing* edit rights and *Support* view rights. Team chat and a person's own availability are open to everyone in the team; setting someone *else* away needs edit rights on CRM automation.

## Automation rules

**CRM → Automations.** A rule is *when* something happens, *only if* some conditions hold, *then* do one or more actions in order.

**When** — a deal is created, enters or leaves a stage, is won or lost, or stays too long in a stage (N days); a contact's lifecycle stage changes or a tag is added; a task becomes overdue; or the customer has not replied for N days to a quote or to your last message. Deal triggers can be limited to one pipeline and stage. *Your last message* means one your team wrote or your API sent: chatbots, campaigns, sequences and other automatic messages do not count, and the rule runs once until the customer writes again.

A new rule for deals that stay too long in a stage starts with the deals that reach that time from now on. When some are stuck already, the editor shows how many and lets you include them.

**Only if** — the deal's value, pipeline, stage, source or owner; the contact's source, lifecycle stage, tags, lead score or any custom field. All conditions must hold. Conditions and actions about a deal are offered only for triggers that have one.

**Then** — send a WhatsApp message, create a task, add or remove a tag, change the owner (a person, the next person in turn, or the least busy), move the deal to a stage, set the lifecycle stage, notify someone (bell, mobile push, email), call a webhook (signed with `X-WABEK-Signature` when you set a secret), or start a follow-up sequence. Messages can use `{name}`, `{first_name}`, `{deal_title}`, `{deal_value}`, `{stage}`, `{owner_name}` and your custom fields.

> **Note:** Outside the customer's 24-hour window a WhatsApp Cloud API number can only send an approved template. Give the action a template name (one body variable: your message is sent as `{{1}}`); without one the action is logged as "24-hour window closed and no template".

Rules run within about a minute, whatever changed the deal or contact: the dashboard, the API, a bot, an import or a store connector. Every run is in the rule's **Execution log** with the result of each action. To stop loops (for example "tag added → add a tag"), one rule runs at most 5 times a day for the same deal or contact. Start from a recipe to see how a rule is built.

## Lead assignment

**CRM → Assignment & alerts → Lead assignment.** New WhatsApp conversations without an owner, and deals created without one, go to the next person:

- **Round-robin** — everyone in turn, or **by load** — the person with the fewest open conversations and deals.
- Choose who takes new leads (nobody selected = the whole team).
- Only people who can do the work are chosen: a conversation goes to someone who may reply in the inbox and use its WhatsApp number, a new deal to someone who may edit the CRM. When nobody qualifies, it stays unassigned; a new deal is offered again for three days, so someone gets it when they are back.
- People set to **Away** are skipped; with shift schedules, only people on shift right now.
- When someone leaves the team or is suspended, their open conversations and deals are handed to the next person.

A person you assign by hand is never replaced. Every automatic assignment is listed in **Recent assignments**.

## Routing rules

**CRM → Assignment & alerts → Routing rules.** For each customer message on an unassigned conversation, the rules are checked in order and the first match decides who gets it: **country** (from the phone number), **language** (detected from the message or the contact field `language`), **contact source**; and with routing rules in your plan also **VIP** customers, **high value** (open deals worth at least an amount), **keywords**, **came from an ad** and **contact tag**. A rule can send to one person or share between several, and raise the conversation's **inbox priority** to High or Urgent — priority is raised even when someone is already assigned. If nobody it sends to can take the conversation (away, no access to the inbox or to that number, no longer in the team), the next rule is tried, then the automatic assignment.

## No-reply alerts

**CRM → Assignment & alerts → No-reply alerts.** When a customer's message stays unanswered for X minutes, the assignee (or the account owner when nobody is assigned) gets a bell and push alert; after a further Y minutes it is escalated to the manager you choose, also by email. When the assignee or the manager cannot open that conversation, the account owner is alerted instead. With **business hours** on, only time inside your opening hours counts. Only an answer from a person or resolving the conversation ends the wait — chatbots, campaigns and sequences do not. A message that WABEK itself completes, such as *STOP*, a survey score or the answer to an order confirmation, starts no alert.

To follow up customers who go quiet after a quote, create an automation rule *The customer does not reply* → *Create a task*.

## Follow-up sequences

**CRM → Follow-up sequences.** A sequence is a list of steps: *wait* some time, then send a **text**, an **approved template**, an **image, video or file**, or create a **task** for the team. Per step you see how many were sent, failed and how many customers replied after it.

Enroll contacts by hand (**Enroll contacts**), from an automation rule (action *Start a follow-up sequence*), from a [journey](/docs/guides/journeys) step, or through the [API](/docs/api/automation). An enrollment stops by itself when the customer replies, books an appointment, pays an order or the deal is won or lost — each can be switched off. An optional **send window** keeps messages inside your working hours. Pausing a sequence pauses its enrollments; they continue when you resume. When you change the steps while people are inside, everyone goes on after the last step they received.

## Shifts and availability

**CRM → Shifts & availability.** Everyone can set themselves **Available** or **Away** (with a note and a return time). With shift schedules in your plan, give each person a weekly **shift** in their own time zone: lead assignment and routing then only pick people on shift. A shift can run past midnight: from 22:00 to 06:00 it ends the next day, and an end of 00:00 is midnight. The same goes for the business hours of no-reply alerts and the send window of sequences.

## Team chat

**Conversations → Team chat**. Channels for the whole team (a *general* channel is created for you) and direct messages. Type `@` to mention someone — they get a bell and push notification. Choose the person with the arrow keys and Enter, or keep typing the full name. Edited and deleted messages change for everyone within a few seconds. Use the link button to attach a customer conversation or a deal so everyone opens the same thing. Direct messages with someone who has left the team stay readable, but take no new messages.

## Limits

- Event-based rules run within about a minute, not instantly. Time-based triggers (idle in a stage, overdue task, no reply) are checked every minute.
- One rule runs at most 5 times a day for the same deal or contact.
- The *Send WhatsApp message* action fills a template with one body variable; sequence template steps accept several.
- Language routing recognises Arabic, Turkish, French and English from the message text, or uses the contact field `language`.
- Team chat refreshes every few seconds; it has no file attachments.

## In the mobile app

The WABEK app has screens for automation rules, assignment, sequences, team chat and your own availability, shown when your plan and permissions include them.

## Related pages

- [Follow-up sequences API](/docs/api/automation) — list sequences, enroll a contact, read or stop an enrollment; also documents the rule webhook payload and signature.
- [Deals, pipelines and tasks](/docs/guides/crm-sales) — the deals and tasks the rules act on.
- [Customer journeys](/docs/guides/journeys) — multi-channel flows that can enroll contacts in sequences.
