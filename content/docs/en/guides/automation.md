---
title: "Automation, assignment and team chat"
description: "Automate the follow-up of deals, assign new leads to the right person, get alerted when a customer waits, run follow-up sequences, plan shifts and chat with your team."
section: guides
order: 15
slug: guides/automation
---

# Automation, assignment and team chat

Everything here lives in **CRM** in the dashboard menu (team chat is under **Conversations**). Team members need the **CRM automation** section in their permissions (Settings → Team) to open these pages; team chat and their own availability are open to everyone in the team.

| Feature | Plans |
|---|---|
| Automation rules, lead assignment, no-reply alerts | Starter, Pro, Business |
| Follow-up sequences, routing rules (VIP, value, keyword, ad, tag) and inbox priority | Pro, Business |
| Shift schedules and team chat | Business |

## Automation rules

**CRM → Automations.** A rule is *when* something happens, *only if* some conditions hold, *then* do one or more actions in order.

**When** — a deal is created, enters or leaves a stage, is won or lost, or stays too long in a stage (N days); a contact's lifecycle stage changes or a tag is added; a task becomes overdue; or the customer has not replied for N days to a quote or to your last message. Deal triggers can be limited to one pipeline and stage.

**Only if** — the deal's value, pipeline, stage, source or owner; the contact's source, lifecycle stage, tags, lead score or any custom field. All conditions must hold.

**Then** — send a WhatsApp message, create a task, add or remove a tag, change the owner (a person, the next person in turn, or the least busy), move the deal to a stage, set the lifecycle stage, notify someone (bell, mobile push, email), call a webhook, or start a follow-up sequence. Messages can use `{name}`, `{first_name}`, `{deal_title}`, `{deal_value}`, `{stage}`, `{owner_name}` and your custom fields.

> **Note:** Outside the customer's 24-hour window a WhatsApp Cloud API number can only send an approved template. Give the action a template name (one body variable: your message is sent as `{{1}}`); without one the action is logged as "24-hour window closed and no template".

Rules run within about a minute, whatever changed the deal or contact: the dashboard, the API, a bot, an import or a store connector. Every run is in the rule's **Execution log** with the result of each action. To stop loops (for example "tag added → add a tag"), one rule runs at most 5 times a day for the same deal or contact. Start from a recipe to see how a rule is built.

## Lead assignment

**CRM → Assignment & alerts → Lead assignment.** New WhatsApp conversations without an owner, and deals created without one, go to the next person:

- **Round-robin** — everyone in turn, or **by load** — the person with the fewest open conversations and deals.
- Choose who takes new leads (nobody selected = the whole team).
- People set to **Away** are skipped; with shift schedules (Business), only people on shift right now.
- When someone leaves the team, their open conversations and deals are handed to the next person.

A person you assign by hand is never replaced. Every automatic assignment is listed in **Recent assignments**.

## Routing rules

**CRM → Assignment & alerts → Routing rules.** For each customer message on an unassigned conversation, the rules are checked in order and the first match decides who gets it: **country** (from the phone number), **language** (detected from the message or the contact field `language`), **contact source**; and on Pro and Business also **VIP** customers, **high value** (open deals worth at least an amount), **keywords**, **came from an ad** and **contact tag**. A rule can send to one person or share between several, and raise the conversation's **inbox priority** to High or Urgent — priority is raised even when someone is already assigned.

## No-reply alerts

**CRM → Assignment & alerts → No-reply alerts.** When a customer's message stays unanswered for X minutes, the assignee (or the account owner when nobody is assigned) gets a bell and push alert; after a further Y minutes it is escalated to the manager you choose, also by email. With **business hours** on, only time inside your opening hours counts. Only an answer from a person ends the wait — bots, campaigns and sequences do not.

To follow up customers who go quiet after a quote, create an automation rule *The customer does not reply* → *Create a task*.

## Follow-up sequences

**CRM → Follow-up sequences.** A sequence is a list of steps: *wait* some time, then send a **text**, an **approved template**, an **image, video or file**, or create a **task** for the team. Per step you see how many were sent, failed and how many customers replied after it.

Enroll contacts by hand (**Enroll contacts**), from an automation rule (action *Start a follow-up sequence*) or through the [API](/docs/api/automation). An enrollment stops by itself when the customer replies, books an appointment, pays an order or the deal is won or lost — each can be switched off. An optional **send window** keeps messages inside your working hours. Pausing a sequence pauses its enrollments; they continue when you resume.

## Shifts and availability

**CRM → Shifts & availability.** Everyone can set themselves **Available** or **Away** (with a note and a return time). On Business, give each person a weekly **shift** in their own time zone: lead assignment and routing then only pick people on shift.

## Team chat

**Conversations → Team chat** (Business). Channels for the whole team (a *general* channel is created for you) and direct messages. Type `@` to mention someone — they get a bell and push notification. Use the link button to attach a customer conversation or a deal so everyone opens the same thing.
