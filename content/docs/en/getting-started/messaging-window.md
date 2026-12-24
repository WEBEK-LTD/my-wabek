---
title: "24-hour window and approved templates"
description: "When you can send free text, when you need a Meta-approved template, and how WABEK handles each case."
section: getting-started
order: 4
slug: getting-started/messaging-window
---

# 24-hour window and approved templates

This rule applies to **Cloud API** numbers only, and it is the most important thing to understand before sending.

## The rule

- When a customer messages your number, a **customer-service window** of **24 hours** opens from the time of that message.
- **Inside the window:** you can send any free text or media.
- **Outside the window:** Meta only accepts an **approved template**. Meta rejects free text with error `131047`.
- Every new message from the customer restarts the clock.

```
Customer sends a message ──► [ 24 hours: free text allowed ] ──► after that: approved templates only
```

> **Note:** The window belongs to the sending number. If the customer messaged number A, that does not open a window on number B. WABEK computes the window from the customer's last inbound message to that same number.

**WhatsApp Web** numbers are not subject to this rule, but they carry a ban risk. See [Connect a WhatsApp number](/docs/getting-started/connect-number).

## How WABEK behaves in each place

| Where | Inside the window | Outside the window |
|---|---|---|
| Inbox | Your text is sent | Free text is refused. Send an approved template to restart the conversation |
| Campaigns with an approved template | The template is sent | The template is sent |
| Campaigns with your own text | Your text is sent | Sent inside your approved template for free text, if you have one; otherwise not sent. See [Campaigns](/docs/guides/campaigns) |
| `POST /api/v1/send` | Your text is sent | Tries to send a template (see below); if that fails, returns `422` |
| Automatic messages of delivery, appointments, events, queues, tickets, contracts, warranties, shop tablets, connected stores and Wix | Your text is sent | The approved template you chose for that message; without one nothing is sent: `outside_window` (see [below](#messages-outside-24-hours)) |
| `/api/gateway/whatsapp`, `/api/webhooks/trigger`, WHMCS webhook, automations without a template | Your text is sent | Nothing is sent: `outside_window` (Gateway sends a code it finds in the text through your Authentication template) |
| Verification codes (OTP) | Through an Authentication template | Through an Authentication template |

> **Warning:** WABEK never sends a generic template in place of your text. On `/api/gateway/whatsapp`, `/api/webhooks/trigger`, the WHMCS webhook and automations without a template, a customer outside the window does not receive the message and the request reports `outside_window`. For important messages outside the window, use `POST /api/v1/send` with the `template` field.

## Messages outside 24 hours

WABEK sends many messages on its own: an order is on the way, an appointment was cancelled, it is the customer's turn. The customer has often not written for days, so an official number can only deliver them as an approved template. Choose that template once per message.

The card **Messages outside 24 hours** is in the settings of deliveries, appointments, events, queues, tickets, contracts, warranties, shop tablets, connected stores and Wix. It is shown when your account has an official (Cloud API) number. **WhatsApp Web** numbers need no template.

1. Open a message in the card. *Only reaches people who wrote to you in the last 24 hours* means that no template is chosen yet.
2. Choose one of your approved templates. Templates that do not fit are greyed out with the reason, for example because they have more variables than the message has values.
3. Check **What goes in** and the preview. The values are filled in in a fixed order, for example `{{1}}` the customer's name and `{{2}}` the order number.
4. Press **Save**.

If no template fits yet, the card suggests a text. Create a template with it in the template assistant or in WhatsApp Manager. WhatsApp usually approves it within minutes, sometimes after up to 24 hours; then come back and choose it.

- Inside the 24 hours your own text is still sent. The template is only used after that, and Meta charges for it like for any other template message.
- The **delivery code** needs a template of the category **Authentication** with the **Copy code** button. Create it in WhatsApp Manager; WhatsApp writes its text itself.
- A template belongs to one WhatsApp Business Account. If your numbers are in several, create it in each of them. The card says so when only some of your numbers have the chosen template.
- WhatsApp allows no line breaks, tabs or long gaps inside a variable. WABEK joins the lines, for example with " - ", and sends "-" for an empty value. This applies to every template WABEK sends.

## Sending a template through the API

With `POST /api/v1/send`, if the recipient is outside the window:

1. If you send `template` (the template name) and `template_params` (an object of named parameters, or an array for `{{1}}`, `{{2}}` …), WABEK sends that template with your parameters.
2. If you do not send `template`, WABEK tries to carry your whole `message` (up to 1,024 characters) inside the platform's default marketing template, in the `offer_details` parameter, with the customer name in `customer_name`. If your account does not have that template, nothing is sent and you get `422` `outside_window`.
3. If a short `message` (up to 300 characters) without `type` and `template` contains a word like *code* or *OTP* and a number of 4 to 8 digits, it is treated as a verification code and sent through an Authentication template.

The language in `template_language` is tried first, then `ar`, `en` and `en_US`. See [Send a message](/docs/api/send-message).

## Templates: what you need to know

- **Meta** approves every template. Create it with the [template assistant](/docs/guides/number-health) or directly in **WhatsApp Manager**.
- Each template has a **category**: Marketing, Utility or Authentication. Pick the right one; a wrong category is a common rejection reason.
- Variables are written as `{{1}}` (positional) or `{{customer_name}}` (named).
- WABEK only lists approved templates (`APPROVED`) when you create a campaign.

### The verification-code template

To send OTP codes through the Cloud API you need an approved **Authentication** template on your account. WABEK looks for the template configured on the platform, then for the common names `wabek_otp`, `digits`, `otp_verification` and `authentication`, in the languages `ar`, `en`, `en_US` and `en_GB`.

> **Note:** If you have no approved Authentication template under one of these names, verification codes will not reach customers outside the window. Contact support to find out the template name configured on the platform.

## Common errors

| Code | Meaning | Fix |
|---|---|---|
| `131047` | The customer is outside the 24-hour window | Send an approved template |
| `132001` | No template with that name or language | Check the name and language in Meta |
| `132000` | Parameter count does not match the template | Match the variables to the template body |

More in [Troubleshooting](/docs/faq/troubleshooting).
