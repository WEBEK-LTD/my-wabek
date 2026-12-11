---
title: "Message logs"
description: "See what was sent through the API and by the system, what was delivered, what failed and why."
section: guides
order: 15
slug: guides/message-logs
---

# Message logs

Open **Reports → Message logs** in the dashboard. The page answers three questions for any date range: what was sent, what reached the customer, and what failed and why.

> **Note:** The page is part of every plan when the feature is first installed; the platform admin can turn it off per plan. Team members need **Message logs: View** (Team → member → permissions). Developer and Marketing templates include it; Support does not.

## The three tabs

| Tab | What it lists |
|---|---|
| **API** | Messages sent with your API keys: `POST /api/v1/send`, the WhatsApp gateway (`/api/gateway/whatsapp`), the Zapier / Make trigger (`/api/webhooks/trigger`), `POST /api/v1/channels/messages` and the WhatsApp Flows send API. It also lists **requests rejected before sending** (see below). |
| **System** | Everything WABEK sent for you: campaigns, auto campaigns, automations, sequences, journeys, chatbot, AI assistant, notifications, inbox replies by your team, WhatsApp Flows, orders, appointments and more. |
| **Webhooks** | Outgoing webhook deliveries (Integrations → Webhooks) **whose first attempt failed**, with the retries, the last HTTP status and the last error. Deliveries that succeeded on the first try are not stored, so they are not listed. |

## Summary cards

For the selected range and filters:

- **Total** – every message, plus the requests rejected before sending.
- **Delivered / read** – WhatsApp (or the channel) confirmed delivery or the customer read it.
- **Sent (pending)** – accepted by the provider, no delivery receipt yet.
- **Failed** – failed messages plus rejected requests (the card says how many were rejected).
- **Success rate** – delivered or read, out of the total.

## Filters

Date range (today, 7, 30 or 90 days, or custom up to 92 days), status (delivered / read, sent, failed), channel, number, source (System tab), API key (API tab) and a search by phone number. **Export CSV** downloads the filtered view (up to 5,000 rows, newest first); the file has a reason key and the raw error code and message for each failed row.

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
| opted_out / blocked | The contact opted out or is blocked | — |
| outside_window | Outside the 24-hour window | Use a template. |
| no_instance | No connected number | Connect a number. |

## Details

Click a row to open its details: the reason, the raw error, source, channel and number, the API key, the WhatsApp message ID, the message text, **status times** (sent, delivered, read, failed — recorded for messages from this update on), links to the contact, the conversation and the campaign, and the full record as JSON.

## In the app

The mobile app has a **Message logs** card on the CRM screen: the success rate and totals for API or System sends (today, 7 or 30 days) and the list of failed messages with their reasons. Filters, details and export are on the web dashboard.
