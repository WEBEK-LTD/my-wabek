---
title: "Instagram, Messenger, Telegram, SMS and email in the inbox"
description: "Connect more channels to the shared inbox: one conversation list, one contact per customer across channels, channel badges and filters."
seo_title: "Channels: Instagram, SMS and email"
section: guides
order: 16
slug: guides/channels
---

# Instagram, Messenger, Telegram, SMS and email in the inbox

**CRM → Channels** connects more channels to the same inbox you use for WhatsApp. Each conversation shows its channel badge, the list can be filtered by channel, and a customer who writes on several channels stays **one contact** with all their identities.

> **Note:** More channels are available on the **Pro** and **Business** plans. Pro connects up to 5 channel accounts; Business has no limit.

## Instagram and Messenger

1. Open **CRM → Channels** and click **Connect with Facebook**.
2. Log in with the Facebook account that manages your Page and accept the permissions.
3. Pick the Pages (Messenger) and their linked Instagram professional accounts, then **Connect selected**.

Rules from Meta that WABEK applies for you:

- You can reply for **24 hours** after the customer's last message.
- Between 24 hours and **7 days**, your reply is sent with the **human agent** tag. The inbox shows how long is left.
- After 7 days, no reply is possible until the customer writes again.
- Text is limited to 2,000 characters on Messenger and 1,000 **bytes** on Instagram: about 1,000 English or 500 Arabic letters. The composer counts for you.
- A photo or file has no caption on these two channels: its text is sent as a separate message right after it.

When an account shows **Needs attention** (for example after a password change on Facebook), click **Reconnect**, log in again and keep the marked Pages selected.

## Telegram

1. In Telegram, open **@BotFather**, send `/newbot` and follow the steps (or `/token` for an existing bot).
2. In **CRM → Channels → Telegram**, paste the token and click **Connect**. WABEK registers the webhook itself.

Customers start the chat with your bot (for example from `t.me/yourbot`). If they share their contact card, the chat is linked to the contact that has that phone number.

Files can be up to **20 MB** in both directions. A text of more than 1,024 characters under a file is sent as a separate message.

## SMS (Twilio or Infobip)

**Twilio:** paste your Account SID, Auth Token and sender number (or a Messaging Service SID). Then, in the Twilio Console, open your number → **Messaging** → *A message comes in* → **Webhook**, method **HTTP POST**, and paste the webhook URL shown under the account in WABEK. Every request is checked with Twilio's signature.

**Infobip** (strong coverage in the Middle East, North Africa and Türkiye): paste your personal base URL (`xxxxx.api.infobip.com`), API key and sender, then set your number's **Forward to URL** to the webhook URL shown in WABEK.

SMS is text only (up to 1,600 characters; the composer counts the SMS parts). Contacts who opted out are not messaged.

**Opt-out (STOP):** when a customer texts only an opt-out word — `STOP`, `STOPALL`, `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT`, `إلغاء`, `الغاء`, `توقف`, `إيقاف`, `ARRÊT` or `İPTAL` — the contact is marked as opted out (logged in the consent record) and gets one short confirmation SMS in their language. `START`, `UNSTOP`, `YES` or `اشتراك` subscribes them again. The message still appears in the inbox, and no automated reply follows it. On Twilio US and Canadian (+1) numbers, Twilio's Advanced Opt-Out sends the confirmation, so WABEK does not send a second one.

**Opt-out line:** SMS sent by journeys and other automated marketing end with a short line such as *Reply STOP to opt out* (Arabic: *للإلغاء أرسل STOP*; also French and Turkish), in the contact's language, else your account language. It is not added when the text already mentions STOP, nor to your one-to-one replies from the inbox.

## Email

Connect your support mailbox:

- **Receiving:** your email provider posts each incoming email to the webhook URL shown in WABEK — Mailgun (*Routes → forward()*; add the webhook signing key so WABEK checks every post), SendGrid (*Inbound Parse*) or Postmark (*Inbound webhook*).
- **Files:** up to 10 MB in replies. Incoming emails can carry about 4 MB of files in total; larger ones are refused and your provider tells the sender or keeps the email.
- **Sending:** replies go out from the same address through your own SMTP server, SendGrid, Mailgun or Amazon SES. They stay in the customer's email thread (same subject, `In-Reply-To` / `References`).

A new email to a customer who has not written yet asks for a **subject**. After that the thread keeps its subject.

Quoted text of earlier emails is removed from incoming replies.

## Bots and AI

Click **Bots & AI** on a channel account to choose what works on it: chatbot flows, AI auto-reply, the AI sales agent, CRM automation (assignment, sequences, journeys that wait for a reply) and AI insights. Everything is off until you turn it on.

- Only flows set to **All numbers** run on channels. Their buttons are sent as numbered options.
- The AI options use the configuration of the WhatsApp number you choose.
- On Instagram and Messenger, bots only reply within 24 hours of the customer's last message.

## Change or reconnect an account

- **Edit** changes the name, tokens, keys and sending settings. A secret left empty stays as it is. The bot, number or address itself cannot be changed: connect the new one as a new channel.
- After you remove an account, its conversations stay in the inbox to read. Connect the same bot, number, mailbox or Page again and you can reply in them again.
- A Page or a Telegram bot can be connected in one WABEK account at a time.

## One contact across channels

- An SMS sender is matched to the contact with that phone number; an email sender to the contact with that email address.
- Instagram, Messenger and Telegram users get a contact of their own (without a phone number) until you merge it with an existing contact in **CRM → Duplicates**. Merging keeps every channel's conversation separate and moves all identities to the kept contact.
- The customer panel in the inbox lists the contact's channels and lets you start an SMS or email conversation with them.

## Good to know

- When a customer sends several photos or files in one message, the inbox shows all of them. A large file can arrive a little after its message; one that could not be downloaded is mentioned on the message.
- Closing a conversation from another channel does not send a WhatsApp survey or review request.
- Team members limited to some WhatsApp numbers do not see channel conversations.
- Tokens and keys are encrypted and never shown again; pausing an account stops new messages without deleting history.

See also: [Channels API](/docs/api/channels).
