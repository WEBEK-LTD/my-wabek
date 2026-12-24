---
title: "Team and roles"
description: "Invite teammates, set their roles, and restrict them to specific numbers."
seo_description: "Invite teammates to your WABEK account, give each one a role, limit them to specific WhatsApp numbers, and suspend or remove access when someone leaves."
section: guides
order: 9
slug: guides/team-roles
---

# Team and roles

Team members work inside your own account: they see its data and use its numbers according to their role, and they do not need a separate plan.

## Invite a member

1. Open **Team** and click invite.
2. Enter the name and email, and choose a role.
3. Click send. The member receives an invitation email, and you also see the invite link to copy and send manually if needed.
4. The member opens the link and sets a password; their status becomes **active**.

If the email could not be sent, the page says so: copy the link and send it yourself. The invited person counts as a seat of your plan until the invitation is accepted, cancelled or expires.

**The person already has a WABEK account.** They sign in with it and open the link. If that account has its own numbers, contacts or paid plan, they are asked to confirm: from then on signing in opens your account, and their own can only be opened again after they leave the team. To use both, invite another email address.

**The person is on your team but suspended.** Reactivate them instead of inviting them again. This needs a free seat.

> **Note:** Invite links are valid for **7 days**. After that the member shows **Invitation expired** and no longer takes a seat; invite them again.

## Roles

| Role | Can do |
|---|---|
| **Admin** | Everything a member can do: all features, conversations and settings |
| **Agent** | View everything; reply in the inbox (text, media, assignments, notes), manage contacts and quick replies |
| **Viewer** | View only: conversations, contacts, campaigns and analytics. No changes |

You can change a member's role at any time from the menu next to their name.

## What is enforced

Roles are enforced by the server, not only hidden in the interface. A blocked change returns `403` with `code: "member_forbidden"`.

| Area | Admin | Agent | Viewer |
|---|---|---|---|
| Inbox: reply, send media, assign, notes | ✅ | ✅ | — |
| Contacts (create, edit, import, opt-out, block, delete) | ✅ | ✅ | — |
| Quick replies | ✅ | ✅ | — |
| Campaigns (create, start, pause, delete) | ✅ | — | — |
| Automations, chatbot flows, AI settings | ✅ | — | — |
| Segments, tracked links | ✅ | — | — |
| WhatsApp numbers (connect, edit, delete) | ✅ | — | — |
| White label, integrations, webhooks, Wix / WHMCS settings | ✅ | — | — |
| Viewing any of the above | ✅ | ✅ | ✅ |
| Own profile, password, devices, notifications | ✅ | ✅ | ✅ |

## Owner-only actions

These actions are available only to the account owner, whatever the member's role:

- Seeing, replacing or disabling the default API key.
- Setting up single sign-on: the identity provider, client ID, secret and domains.
- Billing and the team itself: inviting, changing and removing members.
- Managing sub-accounts and client workspaces.
- White label.
- Reseller program and payout settings.

Login security, backups and record access are open to the owner and team admins only.

Sections added to WABEK later follow the member's template (developer, marketing, support, viewer). Sections with money, keys, exports or private data stay closed until you open them. A member whose levels differ from the template shows **Custom**.

## Restricting access to numbers

A member can use **all** your numbers until you limit them. To limit a member:

1. In **Team**, find the member and look at **Inboxes** (when you invite someone, the same choice is in the invitation).
2. Click the numbers they may use.

A limited member sees and answers only the chats on those numbers. This applies everywhere: the inbox, a customer's page and files, voice-note transcripts, AI summaries, message logs and notifications. They can also start campaigns only from those numbers. The figures on **Home** and **Analytics** count only those numbers too, except the use of the plan’s message limit, which is the account’s.

- Chats on other channels (Instagram, SMS, email…) and chats of a number you deleted stay hidden from them.
- When the last of their numbers is deleted or deselected, the member shows **No numbers** and sees no chats until you choose another number.
- **All numbers** removes the limit again, also for numbers you add later.

## Performance

**Team → Performance** shows, for today, the last 7 days or the last 30 days: the conversations each member replied in, the messages they wrote, their response rate and their average response time. Days start at midnight in the account's time zone. Automatic texts (bots, campaigns, ticket status messages) are not counted. Members see only their own figures.

## AI reviews

**Team → AI reviews** scores the replies you and your team send: accuracy, professionalism, clarity, empathy, helpfulness and language, with strengths, points to improve and a better suggested reply.

- **What is reviewed:** replies a person sends from WABEK, on any channel. Automatic replies (chatbot, campaigns), group messages, and replies typed on the phone itself are not reviewed.
- **When:** automatically, once a chat has gone quiet (after two hours by default). To review new chats right away, click **Review new chats**. The page shows how many chats are waiting.
- **Follow-up reviews:** when you reply again in a reviewed chat, only the new replies are scored. The next review uses the earlier messages as context.
- **Who sees what:** the account owner sees every review and can add a note. Each member sees only the reviews of their own replies, including your note.

Reviews are written in the language you use WABEK in. The suggested reply is in the customer's language.

## Suspending or removing a member

**Suspend member** signs the member out immediately. Until you reactivate them they cannot sign in, their phone gets no notifications, and the API keys they created do not work. The confirmation tells you how many keys that is.

To remove a member, delete them from the list. They lose access to your account immediately, and the API keys they created are revoked. If something could not be removed, the page says so and the member stays in the list: remove them again.

- **Settings:** WABEK takes them out of lead assignment, routing rules, escalations, the AI agent's hand-off, branches and record-access teams.
- **Their work:** deals, tasks, tickets and customers stay in the former member's name until you give them to someone else. You can edit them at any time. With **Hand over open work when someone leaves the team** on (CRM → Assignment & alerts), open conversations and deals move to the next person by themselves.
- **Record access:** members who see only their teams' records no longer see what the former member owned until you hand it over. You and team admins still see everything.

A **suspended** member is skipped in the same places, and no longer listed there. If you save one of these settings while they are suspended, add them again after you reactivate them.
