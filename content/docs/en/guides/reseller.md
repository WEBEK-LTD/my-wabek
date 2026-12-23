---
title: "Reseller program"
description: "Resell WABEK plans at your own prices, create invite links, and track clients and earnings."
section: guides
order: 12
slug: guides/reseller
---

# Reseller program

The reseller program lets you resell WABEK plans to your clients at prices you set, and track clients and earnings from the **Reseller** page.

> **Note:** This feature requires a plan that includes **Reseller**, and your reseller account may need approval.

## 1. Create a custom plan

1. Open the **Plans & Pricing** tab and click **Create Custom Plan**.
2. Fill in the fields:

| Field | Description |
|---|---|
| Base Plan | The underlying plan you pay the platform for. You can have one custom plan per base plan |
| Plan Name | The name your clients see |
| Your Price / Month | Your monthly price |
| Your Price / Year | Your yearly price (optional) |

3. Save.

## 2. Create an invite link

1. Open the **Invite Links** tab and click **Create Invite Link**.
2. Fill in the fields:

| Field | Description |
|---|---|
| Label | Internal name for the link |
| Custom Code | A custom code (optional) |
| Plan | The custom plan attached to the invite |
| Free Trial Days | Free trial length. A trial opens one plan, so it needs a **Plan** on the link |
| Discount % | Discount on the client's first payment. It works only while clients pay on **your own Stripe account**; otherwise the field is off and the sign-up page shows no discount |
| Max Uses | Maximum uses (empty = unlimited) |

3. Copy and share the link. Clients who sign up through it are linked to you as their reseller. If you delete the link later, they stay your clients and keep the discount it promised.

## 3. Payment method

In the **Settings** tab, choose how your clients pay:

| Option | Description |
|---|---|
| Through WABEK platform | Clients pay the platform, and your earnings are paid out each payout cycle |
| My own Stripe account | Clients pay your Stripe account directly, after you connect it with OAuth |
| Both options | Both at once |

To connect Stripe, click the connect button and follow Stripe's steps. WABEK never sees your Stripe password or keys, and you can disconnect at any time.

## 4. Payouts

In **Settings → Payout Settings**, set the payout schedule, method (bank transfer or PayPal) and account details. Payment history is in the **Payouts** tab.

For each payment through the platform you earn **your price minus the platform price** of the plan. You can request a payout of up to your available balance, one request at a time.

When a client's payment is refunded or disputed, your earning on it is taken back in the same proportion and listed in the **Payouts** tab. A dispute that is won gives it back. If the earning was already paid out, your next earnings cover it first.

## Tracking

| Tab | Content |
|---|---|
| Overview | Summary of clients and earnings, and gift code redemption |
| Referrals | Clients who signed up through your links |
| Campaigns | Send a campaign to your clients. If your number goes offline, the campaign waits for it; after a day offline it stops and you can press **Resume** |

If your plan stops including **Reseller**, selling is paused, but the **Overview** and **Payouts** tabs stay open so that you can still request your balance.

> **Warning:** You are responsible to your clients for the prices and invoices you set, especially when using your own Stripe account.
