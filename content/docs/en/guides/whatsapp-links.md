---
title: "WhatsApp links & QR codes"
description: "Tracked wa.me links and QR codes per source, with a share card (title, description, image) for link previews."
section: guides
order: 21
slug: guides/whatsapp-links
---

# WhatsApp links & QR codes

**Dashboard → CRM → WhatsApp links & QR codes** makes one short link (`/w/CODE`) and QR code per source — an ad, a post, a branch, a salesperson. A customer who opens it lands in WhatsApp with your message ready to send, plus a short tag `(ref CODE)`, so the first message tells you where the customer came from.

Your plan must include WhatsApp links, and your team role needs edit access to **Ads** to create or change links.

## Create a link

1. Click **New link**.
2. Give it a **Name** and pick the **Source type** (ad, post, branch…). **Source detail** is optional.
3. Choose the **WhatsApp number** the link opens. Every connected number with a phone is listed — WhatsApp Web and Cloud API numbers alike. Connected numbers come first; a number that is not connected right now is marked *not connected*.
4. Write the **Message the customer sends** (optional). The `(ref CODE)` tag is added for you.
5. Optionally fill in the **Share card** (below), then **Create link**.

Use the row menu to copy the link, show the QR code (download as PNG), see statistics, edit, pause or delete it.

### Change the number later

Open **Edit** and pick another number. The link and its QR code stay the same, so printed QR codes keep working. When a connected number itself changes (you link it to another phone number), its links open the new number by themselves.

### Paused and deleted links

A paused or deleted link opens a small page that says the link is not active, with your business name. The customer is not sent anywhere else.

## Share card

When the short link is pasted in WhatsApp, Facebook, Messenger, Telegram, X, LinkedIn, Slack or Discord, the app shows a preview card. Set it under **Share card** in the link form:

| Field | Limit | If empty |
|---|---|---|
| Card title | 100 characters (about 60 show in full) | Your business name (white-label brand name, else the WhatsApp number's name), else the link name |
| Card description | 200 characters | "Chat with us on WhatsApp" (in Arabic when the link's texts are Arabic) |
| Card image | JPG, PNG or WebP | Your white-label logo, else the WABEK logo |

**Image tips.** The best size is **1200 × 630** pixels. The dashboard crops the image to that shape in your browser and saves it as a JPEG under **600 KB** — WhatsApp skips larger preview images. Use **Remove** to go back to the default.

The form shows a live preview of the card inside a WhatsApp chat; switch between LTR and RTL to check both directions.

> Apps keep a copy of the card for a while. After a change, a link that was already shared may keep the old card until the app refreshes it.

### How it works

`/w/CODE` looks at who is asking:

- **Link-preview crawlers** (WhatsApp, facebookexternalhit, Facebot, Twitterbot, TelegramBot, Slackbot, LinkedInBot, Discordbot, SkypeUriPreview, Googlebot, Applebot, Pinterest, vkShare, redditbot) get a small page with the Open Graph tags (`og:title`, `og:description`, `og:image` with type and size, `og:url`, `twitter:card`, canonical). These visits are **not counted** as clicks.
- **People** are sent straight to `wa.me/NUMBER?text=…`, which opens the chat on phones and offers WhatsApp Desktop / WhatsApp Web on computers. Their click is counted.

## From the mobile app

The **WhatsApp links** screen lists your links and creates new ones, including the share card title and description. Add or change the card image from the web dashboard.

## Troubleshooting

- **"Connect a WhatsApp number first" although a number is connected.** The number needs a phone number with its country code. A WhatsApp Web number that is still pairing shows up once it is connected.
- **The preview shows no image.** Check the image is JPG/PNG/WebP and under 600 KB (uploads from the form always are), and that the link is active — paused links do not show a card.
