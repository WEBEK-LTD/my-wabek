---
title: "FAQ"
description: "Short answers to the most common questions about WABEK."
seo_title: "Frequently asked questions"
seo_description: "Answers about WABEK: Cloud API or WhatsApp Web, why a message did not arrive, sending images through the API, Arabic templates and message limits."
section: faq
order: 2
slug: faq/faq
---

# FAQ

## Should I use the Cloud API or WhatsApp Web?

Use the **Cloud API** for any serious business use, especially campaigns and automated notifications. Use **WhatsApp Web** only for one-to-one chats if you cannot use the Cloud API, knowing the ban risk. See [Connect a WhatsApp number](/docs/getting-started/connect-number).

## Can I use the same number on my phone and on the Cloud API?

A number registered on the Cloud API usually cannot be used in the regular WhatsApp app on a phone at the same time. Check Meta's current options before moving a number that is in use. WhatsApp Web, on the other hand, works alongside your phone as a linked device.

## Why didn't my message arrive even though the request succeeded?

A `200` response means the message was accepted for sending, not that it was delivered. Meta may reject it later (for example, a number that is not on WhatsApp). Follow the message status in the inbox. See [Troubleshooting](/docs/faq/troubleshooting).

## Can I send images or files through the API?

[`POST /api/v1/send`](/docs/api/send-message) sends WhatsApp text and templates only. For Instagram, Messenger, Telegram and email, [`POST /api/v1/channels/messages`](/docs/api/channels) also takes a file link where the channel supports it. Attachments (media up to 16 MB, documents up to 50 MB) can be sent from the inbox.

## Are Arabic templates supported?

Yes. Campaigns save the language of the template you pick (for example `ar`) and send it with that code. `POST /api/v1/send` uses `template_language` when you give it. Wherever no language is known, WABEK tries `ar`, then `en`, then `en_US` (verification codes also `en_GB`), skipping languages in which the template does not exist.

## How many messages can I send?

It depends on your plan (a monthly message limit) and on Meta's limits for your Cloud API number. See [Plans and limits](/docs/getting-started/plans-limits) and [Rate limits](/docs/api/rate-limits).

## What happens to my data if my subscription ends?

Nothing is deleted. The Free plan's limits apply until you renew.

## Can team members see the API key?

No. Only the account owner can manage and view keys.

## How do I stop the AI assistant for one customer?

On the contact's page, turn off the **AI auto-reply** switch. The assistant also stops automatically if the customer types one of the escalation keywords. See [AI assistant](/docs/guides/ai-assistant).

## Does WABEK sign webhook notifications?

Yes. Every request has the headers `X-WABEK-Signature` (HMAC-SHA256 with the webhook's own secret) and `X-WABEK-Timestamp`. Check them before you trust a request. See [Verifying the signature](/docs/api/outgoing-webhooks#verifying-the-signature).

## Can I get announcements when the dashboard is closed?

Yes, in the browser. Open **Settings → Account → Notifications** and click **Enable notifications**; your browser asks once for permission. Do this in every browser you use, and turn it off in the same place. The card is not shown while the platform has browser notifications switched off. Alerts about new messages, numbers and campaigns reach the bell in the dashboard and the mobile app.

## Where do I find the Instance ID?

On the **WhatsApp** page, on each number's card, with a copy button.
