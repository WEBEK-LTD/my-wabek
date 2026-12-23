---
title: "Message logs"
description: "See what was sent through the API, by the system, by email marketing and to WhatsApp groups and Channels: what was delivered, what failed and why."
section: guides
order: 15
slug: guides/message-logs
---

# Message logs

Open **Reports → Message logs** in the dashboard. The page answers three questions for any date range: what was sent, what reached the customer, and what failed and why.

> **Note:** The page is part of every plan when the feature is first installed; the platform admin can turn it off per plan. Team members need **Message logs: View** (Team → member → permissions). Developer and Marketing templates include it; Support does not.

## The tabs

| Tab | What it lists |
|---|---|
| **API** | Messages sent with your API keys: `POST /api/v1/send`, the WhatsApp gateway (`/api/gateway/whatsapp`), the Zapier / Make trigger (`/api/webhooks/trigger`), `POST /api/v1/channels/messages` and the WhatsApp Flows send API. It also lists **requests rejected before sending** (see below). |
| **System** | Everything WABEK sent for you: campaigns, auto campaigns, automations, sequences, journeys, chatbot, AI assistant, notifications, inbox replies by your team, WhatsApp Flows, orders, appointments and more. |
| **Webhooks** | Outgoing webhook deliveries (Integrations → Webhooks) **whose first attempt failed**, with the retries, the last HTTP status and the last error. Deliveries that succeeded on the first try are not stored, so they are not listed. Members limited to some numbers do not see this tab, because a delivery can be about any number. |
| **Email** | Every marketing email: campaign recipients, emails sent with `POST /api/v1/email-marketing/send` and journey email steps — one row per recipient, with the subject, the campaign or source, the status and the reason when it did not go out. See [Email tab](#email-tab). |
| **Groups & Channels** | Every message posted to a WhatsApp group (replies from the group inbox, bulk sends to groups, `POST /api/v1/wa-groups/{id}/send`) and every WhatsApp Channel post — one row per group or Channel. See [Groups & Channels tab](#groups--channels-tab). |

## Summary cards

For the selected range and filters:

- **Total** – every message, plus the requests rejected before sending.
- **Delivered / read** – WhatsApp (or the channel) confirmed delivery or the customer read it.
- **Sent (pending)** – accepted by the provider, no delivery receipt yet.
- **Failed** – failed messages plus rejected requests (the card says how many were rejected).
- **Success rate** – delivered or read, out of the total.

## Filters

Date range (today, 7, 30 or 90 days, or custom up to 92 days), status (delivered / read, sent, failed), channel, number, source (System tab), API key (API tab) and a search by phone number. **Export CSV** downloads the filtered view (up to 5,000 rows, newest first); the file has a reason key and the raw error code and message for each failed row. Days run from midnight to midnight in your browser’s time zone, the same zone the times in the table use. A custom period longer than 92 days starts 92 days before its end; the page says so next to **From**.

## Sources

Every message saved from now on records where it came from. The System tab groups them as: Campaign, Auto campaign, Automation, Sequence, Journey, Chatbot, AI assistant, Inbox reply, Notification, WhatsApp Flow, Orders & store, Appointments and Other.

> **Older messages:** messages saved before message logs existed may have no source. They are shown as **Untagged** in the System tab, and those that belong to a campaign are counted as **Campaign**. Messages from the API were already tagged, so the API tab includes older API sends — but the **API key** filter only works for messages sent after this update.

## Rejected requests

Some sends fail before a message exists, so they never appear in the inbox: a missing `to` or `message`, no connected number, an API key without the *send* permission, a plan without API access, the monthly message limit, an opted-out or blocked contact, a recipient outside the 24-hour window without a template, or an error returned by WhatsApp on the send call. These are kept for **90 days** and shown with the status **Rejected**. For API requests the details show the endpoint and the HTTP status the API answered with.

Verification codes are never stored in the log: digits next to words like *code*, *OTP* or *رمز* are masked.

## Failure reasons

The table shows the reason in plain words; the details show the raw code and message. The most common ones:

| Code | Reason | What to do |
|---|---|---|
| 131026 | The number is not on WhatsApp or cannot receive messages | Check the number; the customer may use an old app version or not have WhatsApp. |
| 131047 / 470 | Outside the 24-hour window | Send an approved template, or wait for the customer to write. |
| 131048 | Spam limit | Too many of your messages were blocked or reported; slow down and improve targeting. |
| 131049 | WhatsApp held back a marketing message | Meta limits how many marketing messages one person receives; try later. |
| 131050 | The customer stopped marketing messages | Do not send marketing to this contact. |
| 131051 | Unsupported message type | Send a supported type. |
| 131052 / 131053 | Media could not be downloaded or uploaded | Check that the media URL is public and the file is valid. |
| 131056 | Too many messages to the same number | Space out messages to this contact. |
| 130429 / 80007 | Rate limit | Send more slowly. |
| 132000 / 132012 | Template variables do not match | Send the number and format of variables the template expects. |
| 132001 | Template not found | Use an approved template name in the right language. |
| 132015 / 132016 | Template paused / disabled | Edit or replace the template in Meta Business Manager. |
| 190 | WhatsApp connection expired | Reconnect the number. |
| 368 | Blocked for a policy violation | Review Meta's messaging policies. |
| Instance not connected | The WhatsApp number is disconnected | Reconnect the number (scan the QR code). |
| plan_limit | Monthly message limit reached | Upgrade, or wait for the next month. |
| account_suspended | Your account was suspended | Contact support. Once the account is active again, send again. |
| opted_out / blocked | The contact opted out or is blocked | — |
| outside_window | Outside the 24-hour window | Use a template. |
| no_instance | No connected number | Connect a number. |
| too_late | An automation, chatbot or AI step was more than 30 minutes late and was dropped | Answer the customer yourself if it still matters. |
| not_confirmed | Sending was cut off, so the message may or may not have arrived | Check the chat before you send it again. |

## Details

Click a row to open its details: the reason, the raw error, source, channel and number, the API key, the WhatsApp message ID, the message text, **status times** (sent, delivered, read, failed — recorded for messages from this update on), links to the contact, the conversation and the campaign, and the full record as JSON.

## Email tab

Needs **Email marketing** on your plan; otherwise the tab shows what to upgrade.

| Status | Meaning |
|---|---|
| Queued | Waiting to be sent (campaigns go out in batches; failed tries are retried after 5, 15 and 60 minutes). |
| Sent | Your email provider accepted it. |
| Delivered | The provider reported delivery. |
| Opened / Clicked | The recipient opened the email or clicked a link (opens need images to load; a click also counts as an open). |
| Bounced | The receiving server refused it permanently (the address is added to your suppression list). |
| Spam complaint | The recipient marked it as spam (added to the suppression list). |
| Unsubscribed | The recipient used the unsubscribe link. |
| Failed | It never went out — see the reason. |

> **Delivered, bounced and complaints** come from your provider's events. Add the event webhook shown in **Email marketing → Settings** to SendGrid, Mailgun or Amazon SES. SMTP accounts never report delivery, so their emails stay **Sent** (and count as a success).

Cards: total (and how many are still queued), sent / delivered, opened (and clicked), bounced / failed (and complaints / unsubscribes), and the success rate — emails that did not bounce or fail, out of everything handed to the provider.

Filters: date range, status, campaign or source (API emails, journey emails, other single emails) and a search by email address or subject. A campaign that stopped before it had any recipient (for example email sending was not set up) is shown as one row, **Whole campaign**.

Failures recorded with a reason (and a "how to fix it" hint in the details):

| Reason | Typical cause | What to do |
|---|---|---|
| Hard bounce | The address does not exist / mailbox closed | Correct the address, then remove it from the suppression list. |
| Soft bounce | Mailbox full, server busy | Nothing: the provider retries. |
| Invalid address / no address | Bad address, contact without email | Fix the contact or the API request. |
| Suppressed / unsubscribed / opted out | The person unsubscribed, bounced, complained or is blocked | Respect it; remove from **Suppressions** only if they ask. |
| Sender domain not verified | SPF / DKIM or sender identity missing at the provider | Verify the domain or sender in your provider. |
| SMTP / API key refused | Wrong password or key | Update **Email marketing → Settings** and send a test. |
| Provider rejected / unreachable / rate limit / quota | The provider refused, timed out or throttled | Check the raw error and your provider dashboard. |
| Not set up | Provider, company name or postal address missing | Complete **Email marketing → Settings**. |
| Plan / monthly allowance | Email marketing not on the plan, or `max_email_sends_month` used up | Upgrade or wait for next month. |

API requests that are refused (invalid address, contact not found, suppressed, plan, allowance …) are logged here too, with the API key.

## Groups & Channels tab

Needs **WhatsApp groups** or **WhatsApp Channels** on your plan (only the allowed kind is listed). Members limited to some numbers only see those numbers; members with a record scope do not see this tab's rows.

Each row is one group or Channel target: the post text (or media type), the number, the status (**Sent**, **Failed**) and the reason. A bulk send to 20 groups gives 20 rows; groups skipped up front (your number left, or only admins may write) and groups not tried because the number disconnected mid-send are listed as **Failed** too. A send held back by the number's daily group limit waits for the next day and is not a failure.

| Reason | What to do |
|---|---|
| Only admins can send | Ask a group admin to make your number an admin. |
| No longer in the group / group not found | Add the number back and sync the groups. |
| Number disconnected | Reconnect the WhatsApp Web number (QR code). |
| Media too large / media error | Use a smaller file or a public https link. |
| Rate limited / daily limit | Send less often; bulk sends continue the next day. |
| Not an admin of this Channel | Post from the number that owns the Channel. |

Failed group messages also show in the group inbox with a red **!**; they do not count toward the daily group limit.

## Export

**Export CSV** works on every tab. The Email export has the address, source, campaign, subject, status, reason, raw error, the sent / delivered / opened / clicked / bounced / complaint / unsubscribe times and the open and click counts. The Groups & Channels export has the target, its WhatsApp ID, the number, the text, the media type, the status, the reason and the bulk send ID.

## In the app

The mobile app has a **Message logs** card on the CRM screen: the success rate and totals for API, System, Email or Groups sends (today, 7 or 30 days) and the list of failed messages (bounced emails, failed posts) with their reasons. Filters, details and export are on the web dashboard.
