---
title: "Number health and safe sending"
description: "Watch the quality rating and messaging limit of every WhatsApp number, warm up new numbers, set quiet hours and Ramadan windows, track Meta costs against a monthly budget and write templates Meta will approve."
seo_description: "Protect your WhatsApp numbers: watch quality and messaging limits, warm up new numbers, set quiet hours, track Meta costs and write templates Meta approves."
section: guides
order: 6
slug: guides/number-health
---

# Number health and safe sending

Sending too much, too fast or to people who did not ask is the most common reason WhatsApp limits or bans a number. Four pages in the **CRM** menu help you avoid that:

- **Number health** — quality rating, messaging limit and status of each number, warm-up plans for new numbers, and alerts.
- **Send rules** — quiet hours in each recipient's local time, Ramadan send windows and a seasonal calendar.
- **Messaging costs** — what Meta charges for your template messages, with a monthly budget.
- **Template assistant** — write or improve a template with AI and check it before Meta reviews it.

On each campaign, the **Smart sending** card adds send rules, best send time per contact, an A/B test and a cost estimate.

## Plan availability

| Feature | Plan feature | Limit |
|---|---|---|
| Number health monitor (health cards, alerts) | `allow_number_health` | — |
| Number warm-up | `allow_warmup` | `max_warmup_numbers` — numbers with an *active* warm-up plan at the same time |
| Safe sending rules (quiet hours, Ramadan mode) | `allow_send_rules` | — |
| Template assistant | `allow_template_assistant` | `max_template_assists_month` — AI drafts (*Write* and *Improve*) per calendar month |
| Messaging cost tracking and monthly budget | `allow_messaging_cost` | — |
| Best send time | `allow_best_send_time` | — |
| A/B tests | `allow_ab_tests` | — |

For limits, `-1` means unlimited and `0` means not included. Paused, skipped or finished warm-up plans do not count; submitting a template to Meta does not use an AI draft. The month follows your account time zone. A sub-account uses its owner's plan. Without a feature, its page or tab shows an upgrade card. See [Plans and limits](/docs/getting-started/plans-limits) and the **Pricing** page for what each plan includes.

## Who on the team can use it

All four pages belong to the **Number health, sending rules and messaging costs** section of a member's permissions (**Settings → Team**). The owner always has access. See [Team and roles](/docs/guides/team-roles).

- **View** — see every page, run **Check now** on a number, mark alerts as read and estimate a campaign's cost. The page shows a "view only" note.
- **Edit** — also change alert settings, warm-up plans, send rules and the budget, and write and submit templates.

The **Smart sending** card on a campaign follows the **Campaigns** permission instead.

## Cloud API and WhatsApp Web numbers

| | Cloud API | WhatsApp Web (QR) |
|---|---|---|
| Health shown | Meta's quality rating (High, Medium, Low, Not rated yet), daily limit and Meta status | Send-rate health score 0–100 from your own data |
| Updated | Every hour, on **Check now**, and right away when Meta sends a quality or account webhook | Every hour and on **Check now** |
| Messaging cost and budget | Yes | No Meta cost, never blocked by the budget |
| Submit templates | Yes | No (connect a Cloud API number) |

WhatsApp gives no quality rating for linked devices, so the WhatsApp Web score looks at the last 7 days: failed sends, recipients who block you or opt out, how few people reply, and whether a young number sends more per day than its age supports. Each problem is listed with a tip under the score.

## Set up number health

1. Open **CRM → Number health**. Each number has a card with its rating, the **Customers you messaged first in the last 24 hours** against its daily limit, a 7-day chart and its history. Cards are marked *Healthy*, *Needs attention* or *At risk*. A number that is not connected is *At risk* and shows a **Reconnect** link. When Meta does not report a limit, the card says *Not reported by Meta* and there is no limit alert.
2. Click **Alert settings** and choose how alerts reach you:
   - **In-app notifications** — the bell, for you and team members with access to this section.
   - **Email** — to the account owner's email address.
   - **Mobile app** — push notification on phones signed in to the WABEK app.
3. Set **Warn when this share of the daily limit is used** (50–100 %, default 80 %) and **Warn when the WhatsApp Web score drops below** (default 60).
4. Use **Check now** on a card to refresh one number (once a minute per number).

### What raises an alert

| Alert | When | Email too? |
|---|---|---|
| Quality dropped | Rating goes down (High → Medium, Medium → Low, High → Low) | Yes |
| Flagged / flag lifted | Meta flags the number, or lifts the flag | Flagged only |
| Restricted | Number becomes restricted or banned | Yes |
| Limit lowered / raised | Meta changes the messaging limit tier | Lowered only |
| Near the daily limit | Different customers who got a template from you in 24 h reach your threshold. Replies in an open conversation do not count | Yes |
| Low WhatsApp Web score | Score below your threshold, with at least 20 messages sent in 7 days | Yes |
| Account update | Meta sends an account event | Yes |
| Budget near / reached | Monthly spend reaches your warning level, or the budget | Reached only |

The same alert is not repeated for a number for a few hours (a week for budget alerts, unless the budget was changed or a new month began). Every alert is kept in the **Alerts** tab; **Mark all as read** clears the counter.

## Warm up a new number

A warm-up plan caps how many **bulk messages** go out from a number each day, rising to a final cap over the days you choose.

1. In **CRM → Number health**, open the **Warm-up** tab and click **Start warm-up** on the number.
2. Set **Length (days)** (3–60), **Day 1 cap**, **Final daily cap** (at least the day 1 cap), **Growth** — *Gradual (recommended)* or *Even steps* — and the **Start date**. The default is 14 days from 50 to 1,000. The preview lists each day's cap.
3. Click **Save plan**.

Days follow your account time zone, and before the start date the day 1 cap applies. Campaigns, auto campaigns, group messages and personal videos of that day count toward the cap; replies to customers and other single messages do not. Only campaigns are held back: when the cap is reached, the campaign continues the next day. When its days are over the plan is *Completed* and no longer counts toward your plan's limit. Editing a paused or skipped plan does not start it: use **Resume**. You can **Pause**, **Resume**, **Skip warm-up** (asks for confirmation and is written to the audit log) or delete the plan.

## Send rules: quiet hours and Ramadan mode

Open **CRM → Send rules**. Each recipient's time zone comes from the country code of their phone number; **Time zone when the country is unknown** covers the rest.

- **Quiet hours** — no sends from **Quiet from** until **Until** (default 21:00–09:00), plus **Whole days off** such as Friday.
- **Ramadan mode** — *Off*, *Automatic during Ramadan* (Umm al-Qura calendar) or *Always on (testing)*. During Ramadan messages go out only inside the window after iftar (default 20:30–01:00), for **Recipients in Muslim-majority countries** or **All recipients**. It replaces quiet hours while it applies.
- **Apply to new campaigns by default** — turns the rules on for campaigns; each campaign can still turn them off.
- **Right now for your recipients** previews who would receive a message now and who waits until when.
- **Seasonal calendar** — upcoming religious, national and shopping occasions with a ready message to **Copy message** or **Make a template**. Hijri dates can move by a day.

Click **Save rules**. Messages are never dropped: recipients outside their window are queued and sent when it opens.

### Where the rules apply

| | Quiet hours / Ramadan | Frequency caps | Monthly budget |
|---|---|---|---|
| WhatsApp campaigns | Yes, when **Respect send rules** is on | — | Sends from Cloud API numbers |
| Journey steps on any channel (WhatsApp, SMS, email, Instagram) | Yes, with **Respect quiet hours and Ramadan windows** | Yes | WhatsApp steps on Cloud API numbers only |
| Automations and API sends | No | No | Cloud API template sends outside the 24-hour window |

Frequency caps (messages per contact per day and per week) are set in **CRM → Journeys → Rules for all journeys** and count sends from every journey and channel. Journeys use the send rules only while **Apply to new campaigns by default** is on. The WhatsApp budget counts WhatsApp conversation costs only, so it never stops SMS or email steps. See [Customer journeys](/docs/guides/journeys).

## Messaging costs and the monthly budget

**CRM → Messaging costs** records the cost of each delivered template message from Meta's delivery reports, priced with the rate card (USD per recipient market and category). It shows spend per day, by category, market and campaign, and top contacts. Service replies and free entry points count as free messages. Your Meta invoice is the final amount.

1. Click **Budget**, enter **Budget (USD)** for the calendar month (leave empty for none).
2. Keep **Stop template sends when the budget is reached** on to pause campaigns and refuse API template sends until next month or until you raise the budget; turn it off for alerts only.
3. Set **Warn me at** (default 80 %) and save.

## Smart sending on a campaign

Open a campaign in **Campaigns → Campaigns**. The **Smart sending** card can be changed while the campaign is a draft, scheduled or paused:

- **Respect send rules** — follows your quiet hours and Ramadan windows.
- **Best send time per contact** — each contact gets the message at the hour they usually write to you (from at least 3 past messages); contacts without history get it right away.
- **A/B test** — set a **Test group** (2–50 %, default 20 %), **Pick the winner after** (1–72 h, default 4 h) and **Winner by** *Reply rate* or *Link click rate*; give version B a message or an approved template. The test group alternates A and B, then the rest goes out with the winner (a tie keeps A). **Pick the winner now** ends the wait early. Settings lock once the test starts. *Link click rate* needs a short link from [Link tracking](/docs/guides/link-tracking) in both versions, in your own text or as a template value; a link that is part of a template's text cannot be counted per version. If nobody clicks, the reply rate decides.
- **Estimated Meta cost** — cost for the audience and budget left after this campaign.

**Recipients waiting** shows how many contacts are held by quiet hours, a day off, the Ramadan window or their best hour. See [Campaigns](/docs/guides/campaigns).

## Template assistant

1. Open **CRM → Template assistant**, pick the **Category** and **Template language**.
2. Describe the message and click **Write with AI**, or type your own and click **Improve with AI**.
3. Adjust the name, header, message, footer, buttons and **Sample values**. The **Approval check** flags what Meta would likely reject: variables out of order, at the start or end, or side by side, missing samples, names instead of numbers such as `{{customer_name}}` (**Turn them into numbers** fixes them), promotional words in a Utility template, link shorteners, length limits.
4. Choose the WhatsApp Business Account and click **Submit for review**. **Recent** lists your drafts and submissions.

**Authentication** templates (one-time codes) have a fixed text that Meta writes in the chosen language. You only decide whether it advises not to share the code and whether it says how long the code works (1 to 90 minutes). A button copies the code.

## Limits

- Health checks run every hour; a number checked in the last 50 minutes is skipped. **Check now** works once a minute per number.
- AI drafts: at most 6 requests a minute per person, on top of the monthly limit.
- Templates: message up to 1,024 characters; header and footer up to 60; up to 3 buttons in the editor.
- A queued recipient waits at most 8 days; rules that never allow sending retry after one day.

## In the mobile app

The WABEK app has a **Number health** screen, shown when your plan and permissions include it.

## Related pages

- [Number health API](/docs/api/number-health) and [Messaging costs API](/docs/api/messaging-costs).
- [Meta and WhatsApp policies](/docs/security/meta-policies) — how Meta rates numbers and charges for messages.
- [Campaigns](/docs/guides/campaigns) and [Customer journeys](/docs/guides/journeys).
