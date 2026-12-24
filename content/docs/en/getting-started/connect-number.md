---
title: "Connect a WhatsApp number"
description: "Choose the right connection: the official Meta Cloud API or WhatsApp Web via QR code, with the trade-offs of each."
section: getting-started
order: 3
slug: getting-started/connect-number
---

# Connect a WhatsApp number

WABEK supports two ways to connect a number. Choose before you start, because the choice decides how messages are sent and which rules apply.

## Comparison

| | Official Cloud API (Meta) | WhatsApp Web (QR) |
|---|---|---|
| **Operated by** | Meta's official business API | A WhatsApp Web session linked to your phone |
| **Requirements** | A Meta Business account and a WhatsApp Business Account (WABA) | A phone with WhatsApp or WhatsApp Business |
| **24-hour window** | Applies: outside it an approved template is required | Template rules do not apply |
| **Campaigns** | An approved template reaches everyone; your own text only customers who wrote to you in the last 24 hours | Sent as plain text |
| **Verification codes (OTP)** | Through an Authentication-category template | Plain text |
| **Ban risk** | Low, as long as you follow Meta's policies | **High** for bulk sending or messaging unsaved numbers |
| **Stability** | Does not depend on your phone | The session must stay connected; it can drop and need a rescan |
| **Meta charges** | Meta charges its own fees for some message categories | No Meta fees |

> **Warning:** WhatsApp Web is not an official business channel. Bulk or repetitive sending through it breaks WhatsApp's terms and can get the number **permanently banned**. Use it for one-to-one chats with customers who know you, and use the Cloud API for campaigns and notifications.

## Option 1: Cloud API through Meta (recommended)

### Automatic connection (Embedded Signup)

1. In the dashboard, open **WhatsApp**, then the **Cloud API** tab.
2. Click **Connect with Meta**.
3. Sign in to Facebook, then pick (or create) a Meta Business account and a WhatsApp Business Account.
4. Pick the phone number, or add a new one and confirm it by SMS or voice call.
5. Finish the dialog. On success you see **WhatsApp connected** and the number appears in the list with status **connected**.

### Manual setup (advanced)

Use this if you already have a Meta app and the number's details.

1. Click **Manual Setup**.
2. Fill in the fields:

| Field | Where to find it |
|---|---|
| Phone Number (E.164) | Your number in international format, for example `+9665XXXXXXXX` |
| Phone Number ID | Meta Developer Portal → WhatsApp → API Setup |
| WABA ID | Your WhatsApp Business Account ID |
| Access Token | A permanent **System User** token with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions |

3. Click **Connect**.

> **Warning:** Do not use the Temporary Token from the Meta Developer Portal. It expires within hours, after which incoming and outgoing messages stop.

Once connected, each number shows its **Instance ID**, **Phone Number ID** and **Webhook URL**. Copy the **Instance ID** if you need to target the number in API requests.

### If a number is saved but does not work yet

WABEK checks the number with Meta when you connect it, and regularly afterwards. The number's card shows what is missing:

| On the card | What it means | What to do |
|---|---|---|
| **Finish registration** | Meta has not activated the number for WABEK: it can neither send nor receive | Click **Activate the number**. If the number already has a two-step verification PIN, enter it |
| **Waiting for Meta** | The number is registered and Meta is confirming it | Wait a few minutes, then click **Check again** |
| **Cannot receive messages** | The number can send, but customers' messages do not reach WABEK | Follow the steps on the card. Usually the WhatsApp Business Account ID is wrong, or the token has no `whatsapp_business_management` permission |

When WABEK registers a number, it sets a two-step verification PIN. The account owner can see it in the number's menu under **Show two-step PIN**. Meta asks for it if you move the number to another provider.

### Before sending through the Cloud API

- Create your templates in Meta Business Manager or, on plans with the Template assistant, inside WABEK, and wait for approval (status `APPROVED`).
- Approved templates appear automatically when you create a campaign.
- Read [24-hour window and templates](/docs/getting-started/messaging-window).

## Option 2: WhatsApp Web via QR code

1. Open **WhatsApp**, then the **WhatsApp Web** tab.
2. Click **Connect with a QR code**. A QR code appears within seconds.
3. On your phone open WhatsApp → **Linked devices** → **Link a device**, and scan the code.
4. The page refreshes automatically. On success the status changes to **connected** and your number appears.

> **Note:** The QR code is valid for a short time. If it expires, click **Show QR Code** or **Reconnect** to generate a new one.

A phone can be linked once. If the code is scanned by a phone that is already connected, the dialog says so and nothing changes: to add another number, scan with the phone of that number. If the same number is in your account but offline, the new link takes its place, with its conversations and settings.

### Keeping the session alive

- Keep the phone online and do not log out of linked devices.
- **Reconnecting** means the connection dropped for a moment and is coming back by itself. You do not have to do anything.
- If the number stays offline for more than 5 minutes, or was logged out on the phone, you get one notice. Open it, or click **Reconnect**, and scan the code again.
- Messages that customers send while the connection is interrupted are added when it is back (up to 48 hours old), with the time they were sent. Bots and AI do not answer a message that is more than 5 minutes old.

## Number of numbers

How many numbers you can connect depends on your plan. When you reach the limit you see a message asking you to upgrade; numbers already connected are not affected. A QR code that nobody has scanned does not count. See [Plans and limits](/docs/getting-started/plans-limits).

## Remove a number

Open the number's menu and choose to delete it. Before you confirm, the dialog shows what stops and what stays.

- **What stops:** sending and receiving through this number. Running and scheduled campaigns are paused, and its automations, chatbots and AI replies are switched off.
- **What stays:** all messages, conversations and reports, and your campaigns and automations. You can move those to another number.
- **If you connect the same phone again,** everything belongs to it again. Campaigns, automations and AI replies stay off until you start them.

You do not need to delete a number to change its access token: use **Reconnect** in its menu.
