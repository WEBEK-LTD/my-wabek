---
title: "Link tracking"
description: "Create short, trackable links to measure clicks in your messages and campaigns."
seo_description: "Create short links that count every click, use them in your WhatsApp messages and campaigns, and see which ones your customers open and when."
section: guides
order: 8
slug: guides/link-tracking
---

# Link tracking

**Link Tracker** creates a short link that redirects visitors to your original URL and records every click.

## Create a link

1. Open **Link Tracker** and click create.
2. Enter the **original URL**. It must start with `http://` or `https://`.
3. Enter a descriptive title (optional) and link it to a campaign (optional).
4. Save. The short link looks like:

```
https://waabek.com/l/Ab3xK9
```

5. Copy the short link and put it in your message or campaign.

## Send a message with a WhatsApp link

When a short link opens a WhatsApp chat (for example `https://wa.me/447000000000`), your website can add the message to it:

```
https://waabek.com/l/Ab3xK9?text=I%20want%20to%20order%202%20boxes
```

The customer lands in WhatsApp with that message already typed and only has to send it.

- Encode the message for a URL (`encodeURIComponent` in JavaScript, `rawurlencode` in PHP), up to 4,096 characters.
- The message replaces the text saved in the link. Without `?text=`, the saved text is used.

## Reading results

The page shows the click count for each link. Each click is recorded with its time, the visitor's browser and IP address.

In a campaign, each recipient gets the short link with an ending of their own (`/l/Ab3xK9/…`), so WABEK knows whose link was opened. The click then shows on the contact's timeline, counts towards the lead score and can decide an [A/B test](/docs/guides/number-health). This works for links in your own text and in the values you fill into a template, not for a link that is part of the template's text. If a customer forwards the message, clicks on it count for that customer.

## Rules

- An invalid or deleted link shows visitors a page saying that the link is not active.
- Only `http` and `https` URLs are accepted.
- How many links you can create depends on your plan.

> **Note:** IP addresses and browser details are personal data under some laws. Mention click tracking in your business's privacy policy.
