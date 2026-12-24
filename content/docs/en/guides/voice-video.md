---
title: "AI phone bot and personalised videos"
description: "Let an AI assistant answer your business phone, and send each customer a short video with their name on WhatsApp."
section: guides
order: 15
slug: guides/voice-video
---

# AI phone bot and personalised videos

Two **Business** plan tools in the **CRM** menu. Both use **your own provider accounts** (you connect your keys, the provider bills you), so they are **off until you switch them on** after reviewing a cost estimate, and both have a **monthly cap** that stops them when it is reached.

## AI phone bot

An AI assistant answers calls on your own phone number — in **Arabic (Egyptian, Gulf or Saudi)**, **Turkish**, **English** or **French**. It can:

- answer questions from your published **knowledge base** articles,
- **book appointments** in your scheduling calendar (the caller then gets the usual WhatsApp confirmation),
- **take orders** from your product catalog,
- **save leads** as CRM deals (or as a task for your team when no deal can be made),
- **hand off to your team**: forward the call to a person during business hours, or create a **callback task** outside them (or take a voicemail).

After every call you get the **transcript**, an AI **summary** and the **recording** (if recording is on) in **CRM → AI phone bot → Calls**, a note on the **customer's timeline**, and the caller receives a **WhatsApp follow-up** listing what was agreed.

### Callers who hide their number

When a caller's number is hidden, no customer is created. Before booking, ordering or arranging a call back, the assistant asks for a number and repeats it. The call page then shows **Number given on the call**.

### Turning the hand-off off

With **Hand off when the caller asks for a person** off, the assistant neither connects callers to your team nor promises a call back. Only when the AI itself cannot answer because of a technical problem is the caller still passed on.

### Telling callers they talk to an AI

Every call starts with a disclosure: *"You are speaking with an AI assistant"* — plus *"this call is recorded"* when recording is on. You can reword it, but WABEK refuses a wording that does not say it is an AI (and that the call is recorded, when it is). Check the rules of your country for call recording and AI disclosure.

### Set it up

1. **Settings & costs** → connect your **Twilio** (Account SID + Auth token) or **Vonage** (Application ID, private key, signature secret) account.
2. Review the **cost estimate** and switch the bot on. Set your own **monthly cap** if you want less than your plan's minutes.
3. **Numbers → Connect a number**: enter a number from that account, its language and voice, greeting, business hours, forward number and what the bot may do. Hours may run past midnight (18:00–02:00).
4. **Twilio**: press **Connect automatically** (WABEK sets the number's Voice URL). **Vonage**: paste the Answer and Event URLs shown in the number's settings into your Vonage application and link the number to it.
5. Switch **Answer calls on this number** on and call it.

If you later change the phone number in these settings, connect the new number at your provider again: calls do not reach WABEK until then.

### Call handling modes

| Mode | How it works | Needs |
|---|---|---|
| **Webhook** (default) | Your phone provider's speech recognition and voices; one exchange at a time | Twilio or Vonage |
| **Real-time** | Streams audio for faster, more natural answers that the caller can interrupt | the real-time service on the server, plus your **Deepgram** and **ElevenLabs** keys |

For more natural voices in webhook mode, choose **ElevenLabs** as voice provider and enter a voice ID from your ElevenLabs library.

### WhatsApp follow-up

Sent from your first connected number (or the one you choose). On a Cloud API number the message can only be free text inside the 24-hour window; outside it, set an **approved template** whose body has `{{1}}` = customer name and `{{2}}` = what was agreed.

## Personalised AI videos

Send each customer a short video with their name, on WhatsApp, and see who watched it.

| Template type | What it is | Needs |
|---|---|---|
| **Your video + name** | A short video you recorded (MP4, up to 100 MB). The customer's name and your offer are written on it. | the render service on the server |
| **AI avatar** | A HeyGen, D-ID or Synthesia avatar says your script with the customer's name. Always labelled **"AI-generated"**. | your HeyGen, D-ID or Synthesia key |

Use `{{name}}`, `{{first_name}}` and `{{offer}}` in the overlay text, script and caption, and `{{link}}` in the caption.

1. **Settings & costs** → connect your avatar provider (if you use avatars), review the estimate and switch videos on.
2. **Templates → New template**, then upload the video or set up the avatar. Make a **test video** for yourself.
3. **Campaigns → New campaign**: pick the template and the audience (all contacts, tags or a segment), check the audience, quota and cost, then start.

Videos are made one by one in the background, stored privately, and sent on WhatsApp as a video message (or as a link) with a link to the **video page**. Opens, plays and button clicks on that page are counted per video. Videos over the month's quota are skipped (shown on the campaign).

On a Cloud API number outside the 24-hour window, set an approved template with a **VIDEO header** and body `{{1}}` = name, `{{2}}` = link.

### Contacts without a name

The preview says how many contacts have no name. By default they get the same video with no name in it; turn on **Skip contacts without a name** to leave them out. When the audience is larger than the videos left this month, contacts who have not had a video of this template come first. A campaign takes at most 20,000 contacts.

### Text on the video

Long texts are broken into lines, and get smaller when a word is too wide. The preview in the template is close to the result; make a **test video** to see it exactly.

### When the WhatsApp number is offline

Finished videos wait and are tried again, first every few minutes, then every hour. After **24 hours** the campaign is paused and you get a notification. Reconnect the number, then press **Resume**: videos of a paused campaign cannot be sent before that. A video whose sending was cut off is marked as not confirmed and is not sent again by itself.

## Quotas and costs

| | Business plan |
|---|---|
| Phone numbers | 2 |
| Bot minutes per month | 500 |
| Videos per month | 300 |

Your own cap can be lower. You get a notification at 80 % (change it in settings); at 100 % the bot stops answering (callers hear that it is unavailable and are forwarded if you set a forward number) and new videos are skipped, until the 1st of the next month. The cost shown in WABEK is an **estimate** from typical list prices — you can enter your own prices; the real amounts are on your provider invoices.

## Team access

Team members need the **AI phone bot, call logs and AI videos** section (view or edit). Only the account owner or a team admin can switch the features on or off, change caps and connect provider keys.
