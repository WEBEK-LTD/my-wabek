---
title: "Email marketing"
description: "Send email campaigns to your customers from your own email provider, with segments, RFM groups, unsubscribe, bounce handling and open and click tracking."
section: guides
order: 15
slug: guides/email-marketing
---

# Email marketing

**CRM → Email marketing** sends email campaigns to your customers — newsletters, offers, product launches — next to your WhatsApp campaigns. Emails go out through **your own email provider**, so they come from your domain and your sending reputation. WABEK never sends your campaigns from its own address.

> **Note:** Email marketing is available on the **Pro** and **Business** plans. Each plan has a monthly number of marketing emails (Pro: 10,000, Business: 100,000). When the cap is reached, a campaign pauses and continues automatically the next month.

Deleting a campaign that was already sent only removes it from the list: the unsubscribe link and the other links in its emails keep working.

## 1. Connect your email provider

Open **Settings** in Email marketing and choose one of:

| Provider | What you need |
|---|---|
| **SMTP** | Host, port, username and password of your mailbox or mail server (for example Google Workspace, Microsoft 365, Zoho, your hosting). |
| **SendGrid** | An API key with *Mail Send* permission. |
| **Mailgun** | An API key, your sending domain and its region (US / EU). |
| **Amazon SES** | An access key ID and secret of an IAM user that may call `ses:SendEmail`, and the AWS region. |

The **From email** must be an address or domain you verified at the provider. Keys and passwords are stored encrypted and are never shown again after saving.

Then fill in the **sender identity**: your company name and postal address. They appear at the bottom of every email — anti-spam laws require them, and campaigns cannot be sent without them.

Use **Send a test** to check that everything works before your first campaign.

The provider and the sender identity are saved separately, so you can correct your address without typing the key again. When you change the provider, the webhook signing key of the old one is removed: paste the key of the new one (see [Bounces and complaints](#bounces-and-complaints)).

## 2. Write a campaign

Press **New campaign**. The editor has three parts:

- **Message** — subject, preview text (shown after the subject in most inboxes), an optional from name and the email language. Arabic emails are laid out right-to-left.
- **Content** — build the email from blocks: heading, text, image, button, divider and space. Move blocks up and down; the preview on the side updates as you type. Check it at desktop and phone width, in light and dark mode. `https://` is added to links when it's missing. A link that can't work and a button without a label stay as you typed them and are marked at the block; the campaign can't be sent until they are corrected.
- **Recipients** — see below.

Personalize the subject and text with `{{first_name}}`, `{{name}}` or `{{email}}`. Add a fallback for contacts without a name: `{{first_name|there}}`.

## 3. Choose who receives it

| Audience | Who |
|---|---|
| All contacts | Everyone with an email address |
| Segment | A saved segment from **Contacts → Segments** |
| Tags | Contacts with any (or all) of the tags you pick |
| Lifecycle stage | Lead, qualified, customer, repeat customer, VIP, at risk |
| RFM group | Customers grouped by their paid orders (see below) |

Whatever you choose, a contact only receives the campaign when they have a valid email address, did not opt out, are not blocked and are not on the suppression list. The editor shows the exact number of recipients before you send.

### RFM groups

RFM sorts your customers by **R**ecency (how long since their last order), **F**requency (how many orders) and **M**onetary value (how much they spent), using paid, shipped and delivered orders:

| Group | Meaning |
|---|---|
| Champions | Ordered recently, often, and spend the most |
| Loyal | Order regularly |
| Potential loyalists | Recent customers with a few orders |
| New customers | First order, recently |
| At risk | Used to order often, not lately — a good win-back target |
| Hibernating | Few orders, a while ago |
| Lost | Longest since their last order |

The **Audiences** tab shows how many customers are in each group.

## 4. Send or schedule

The checklist on the side tells you what is missing. Press **Review & send**, then send right away or pick a date and time. Sending starts within five minutes and runs in batches: about 400 emails a minute through SendGrid, Mailgun or Amazon SES, about 100 through a mailbox (SMTP). The audience is fixed when sending starts: contacts added later do not receive the campaign.

A scheduled campaign can be moved back to draft until it starts. A campaign that is sending can be stopped: emails already sent stay sent.

### When sending stops

- **Your provider is busy, has reached its limit or doesn't answer** — the campaign waits and tries again every 15 minutes. The page says why. After five days without success it stops.
- **Your provider refuses the login, or your domain isn't verified there** — the campaign stops at once, so no recipient is used up. Correct the settings, open the campaign and press **Resume sending**: only those who have not received it yet get it.
- **Nobody could be reached** — the campaign ends as **Failed**, with the reason next to each recipient.

Whoever unsubscribes or opts out while a campaign is being sent gets nothing more from it.

## 5. Results

Open a sent campaign to see recipients, sent, opens, clicks, bounces and unsubscribes, and the list of recipients with their activity.

- **Opens** are counted with a tiny image. Some mail apps block images or open emails automatically, so treat the open rate as an estimate.
- **Clicks** go through a tracking link that only ever redirects to the links of that campaign.

## Unsubscribe and the suppression list

Every email has an **Unsubscribe** link in the footer and the `List-Unsubscribe` header, so Gmail, Outlook and Apple Mail show their own one-click unsubscribe button. People who unsubscribe are added to the **suppression list** and never receive another campaign. WhatsApp and order messages are not affected.

The suppression list also collects **hard bounces** and **spam complaints** reported by your provider (see below). You can add addresses yourself — paste up to 5,000 at once — and remove an address if the person asked to be subscribed again.

Who unsubscribed by mistake can press **Subscribe again** on the same page. That isn't possible for addresses that bounced, reported spam or were added by you: the page then asks them to contact you.

## Bounces and complaints

So that addresses that bounce or report spam are suppressed automatically, add the webhook URL from **Settings → Bounces & complaints** to your provider:

- **SendGrid** — Settings → Mail Settings → Event Webhook. Select *Bounced*, *Dropped*, *Spam reports* and *Unsubscribes*. If you turn on the *Signed Event Webhook*, paste its verification key in WABEK.
- **Mailgun** — Sending → Webhooks. Add the URL for *Permanent failure*, *Temporary failure*, *Spam complaints* and *Unsubscribes*, and paste the *HTTP webhook signing key* in WABEK (required).
- **Amazon SES** — publish bounce and complaint notifications to an SNS topic and add an HTTPS subscription with the URL. WABEK verifies the SNS signature and confirms the subscription automatically.
- **SMTP** — bounces return to your mailbox; add those addresses to the suppression list.

Temporary bounces (a full mailbox, a server that is down) are retried; permanent bounces are suppressed.

## Team access

Team members need the **Email marketing** permission (Team → member → permissions). *View* lets them see campaigns and results; *Edit* lets them write, send, change settings and the suppression list.
