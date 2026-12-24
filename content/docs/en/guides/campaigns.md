---
title: "Campaigns"
description: "Create a bulk message campaign, choose the template and audience, schedule it, and track results."
seo_title: "WhatsApp campaigns guide"
seo_description: "Send a WhatsApp campaign step by step: choose the template and the audience, personalise it with variables, schedule it, and see what was sent, delivered or failed."
section: guides
order: 3
slug: guides/campaigns
---

# Campaigns

A campaign is one message sent to a group of contacts, immediately or at a set time.

> **Warning:** Only send campaigns to customers who agreed to receive your messages. Bulk sending without consent raises block and report rates and can get your number restricted. See [Consent and opt-out](/docs/security/consent-opt-out).

## Before you start

- A connected number (status **connected**).
- For **Cloud API** numbers: an approved template (`APPROVED`) in Meta Business Manager. Without one, only customers who wrote to you in the last 24 hours can be reached.
- Contacts organized by tags or a [segment](/docs/guides/contacts) if you want to target a specific group.

## Create a campaign

1. Open **Campaigns** and click **New Campaign**.
2. Enter a **campaign name** and choose the sending **number**.
3. Set the **audience**: all contacts, a **segment**, or one or more comma-separated tags. A campaign without a chosen audience cannot be created.
4. For Cloud API numbers, choose the **approved template** from the list (each entry shows its language) and fill in its variables.
5. For WhatsApp Web numbers, write the message, start from a ready-made sample, or use the AI message generator. Replace every blank such as `{{amount}}` or `{{link}}` with the real text.
6. Choose **Now**, or a later send time in your browser's local time.
7. Set the **delay between messages** in seconds (1 to 60, default 3).
8. Review the summary, then start the campaign, schedule it or save it as a draft.

> **Note:** Blocked and opted-out contacts are always excluded, whatever audience you choose. So are contacts whose phone number WhatsApp hides (**Hidden number**) and customers from other channels such as Instagram; the audience step shows how many contacts are left.

### Segments

When you pick a segment, the campaign targets the contacts matching the segment's rules (all rules, or any rule if the segment uses **OR**). The rules are copied into the campaign when it is created, so editing or deleting the segment later does not change who a scheduled campaign is sent to. The count is evaluated again when sending starts, so new contacts that match are included. A segment without rules cannot be used: it would reach every contact.

## Variables

### WhatsApp Web numbers

Your message is sent as text, with variables replaced:

| Variable | Value |
|---|---|
| `{{name}}` or `{name}` | The contact's name (or number if there is no name) |
| `{{phone}}` or `{phone}` | The contact's number |
| `{{any_key}}` or `{any_key}` | Any custom field in the contact's variables |

A `{{…}}` variable is removed from the text of a contact who has no value for it. If no contact at all has a value for it (for example `{{date}}` from a sample), it counts as a blank: the campaign does not start until you write the real text there or remove it. The same goes for a template variable left empty.

### Cloud API numbers

A campaign with an **approved template** reaches everyone, regardless of the 24-hour window. The customer receives the template's text with its variables filled in per contact.

**Template variables.** After choosing a template, one field appears per variable in its body — `{{1}}`, `{{2}}` … for positional templates, or the parameter names (for example `{{customer_name}}`) for named ones. Each field can contain fixed text and the per-contact placeholders `{name}`, `{phone}` or any contact variable such as `{city}`. The first field defaults to `{name}`. A contact without a name is addressed in the language of the template, for example "Customer" or "cher client".

**Template language.** The language shown next to the template (for example `ar` or `en_US`) is saved with the campaign and used exactly. Campaigns created without a saved language try `ar`, then `en`, then `en_US`.

**Free text.** WhatsApp delivers your own text only to customers who wrote to you in the last 24 hours. Everyone else gets it only if your account has an approved template that can carry it: by default `marketing_offer`, with your message in `{{offer_details}}` and, if you like, the name in `{{customer_name}}`. The builder tells you whether that template exists. Without it, the messages to everyone else count as failed with the reason "outside the 24-hour window".

## Running and stopping

| Action | Available when | Effect |
|---|---|---|
| **Start** | `draft`, `scheduled` or `paused` | Starts sending, or resumes where it stopped |
| **Pause** | `running` | Pauses sending and saves progress |
| **Edit the text** | The campaign has blanks | Fills them in |
| **Cancel** | Any status until it is finished | Stops the campaign for good (status becomes `failed`) |
| **Delete** | Any status except `running` | Deletes the campaign |

## Statuses

| Status | Meaning |
|---|---|
| `draft` | Created, not started |
| `scheduled` | Waiting for its send time |
| `running` | Sending |
| `paused` | Paused by you, or by WABEK for the reason shown on the campaign |
| `completed` | Finished |
| `failed` | Cancelled by you (shown as **Cancelled**), or stopped by an error |

If your account is suspended, its scheduled and running campaigns are paused. They do not continue by themselves when the account is active again: open the campaign and start it when you are ready.

## Large campaigns

Large campaigns are sent in consecutive batches. After each batch the campaign continues automatically within a minute, and progress is saved before and after every message, so no contact gets the message twice. You do not need to keep the page open.

If sending is cut off while one message is on its way, it is not certain whether that message arrived. The recipient is then listed as **Not confirmed** and the message is not sent to them again.

## When a campaign cannot send

WABEK never sends a campaign long after its time without asking you. It pauses the campaign, shows the reason on its page and notifies you:

| Reason | What happens |
|---|---|
| The number is disconnected, WhatsApp refuses every message or is down for a moment | Tried again every minute, for 30 minutes. Then the campaign is paused |
| The send time passed more than 2 hours ago | The campaign does not start by itself. **Resume sending** sends it now |
| No audience was chosen, or the text has blanks | The campaign is paused at its send time. Nobody gets a message |

Quiet hours, warm-up limits and best send times are different: the campaign continues by itself at the time shown.

## Tracking results

Open the campaign to see total recipients, sent, failed, and the list of messages with the failure reason for each, in pages of 50. **Delivered** includes the messages that were read. Search the recipients by name or number.

**Duplicate** makes a draft with the same message, audience and smart sending settings (send rules, best send time, A/B test). You get an in-dashboard notification when the campaign completes, and the `campaign_completed` [outgoing webhook](/docs/api/outgoing-webhooks) fires.

## Creating campaigns through the API

`POST /api/campaigns` (dashboard session) accepts `segment_id` (or `contact_filter: {"segment_id": "..."}` / `{"tags": [...]}`), `template_name`, `template_language`, `template_variables` (array of values) and, for named-parameter templates, `template_param_names` (array of names in the same order). To send to every contact, say so with `contact_filter: {"all": true}`; a request without an audience is refused (`audience_required`). `scheduled_at` is an ISO 8601 date-time with an offset (`2026-11-20T06:00:00.000Z`); a value without an offset (`2026-11-20T09:00`) is read in the time zone of your profile, or UTC. A time that has passed is refused (`scheduled_in_past`).

## Plan limits

- Each plan has a maximum number of campaigns per month.
- Every campaign message counts towards the monthly message limit.

See [Plans and limits](/docs/getting-started/plans-limits).
