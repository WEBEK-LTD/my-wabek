---
title: "Marketplace apps (partners)"
description: "How a partner app receives an installation: signed webhook events, the one-time install token and POST /api/v1/marketplace/token, GET /api/v1/marketplace/installation."
section: api
order: 31
slug: api/marketplace
---

# Marketplace apps (partners)

```
POST /api/v1/marketplace/token
GET  /api/v1/marketplace/installation
```

Approved WABEK partners publish apps in the **Apps marketplace** (Dashboard → Integrations → Apps marketplace → Publish an app). After the WABEK team reviews and approves an app, accounts can install it. This page describes what your server receives when an account installs or removes your app, and how it gets the account's API key.

> **Note:** an app never sees the account owner's password or their other API keys. Each installation gets **its own API key limited to the permissions in your manifest**, and that key, with every webhook registered with it, stops working as soon as the account uninstalls the app.

## Manifest

The manifest describes your app. You edit it with the form or as JSON on the publish page.

```json
{
  "name": "Shop Sync",
  "slug": "shop-sync",
  "version": "1.0.0",
  "kind": "integration",
  "category": "ecommerce",
  "tagline": { "en": "Order updates on WhatsApp", "ar": "تحديثات الطلبات على واتساب" },
  "description": { "en": "Sends order confirmations and shipping updates." },
  "pricing": { "model": "free" },
  "scopes": ["send", "contacts:write"],
  "install_webhook_url": "https://example.com/wabek/events",
  "support_email": "support@example.com",
  "privacy_url": "https://example.com/privacy"
}
```

| Field | Notes |
|---|---|
| `kind` | `integration`, `automation` (both need `install_webhook_url` and at least one scope) or `template` (a pack of quick replies in `template.quick_replies`) |
| `category` | `ecommerce`, `crm`, `marketing`, `support`, `productivity`, `analytics`, `payments`, `other` |
| `tagline`, `description` | Per language (`en`, `ar`, `fr`, `tr`); English is required, other languages fall back to English |
| `pricing` | `{ "model": "free" }` or `{ "model": "one_time", "amount": 19, "currency": "USD" }` — the account pays WABEK at install; your share is paid out manually |
| `scopes` | Subset of `send`, `contacts:read`, `contacts:write`, `otp`, `crm:read`, `crm:write`, `hooks` (the same permissions as API keys). Ask only for what you use |
| `install_webhook_url` | HTTPS only, public host |
| `privacy_url` | HTTPS; required when the app asks for any scope |

Changing an approved app sends it back to review; it is hidden from the marketplace until it is approved again.

## Webhook events

WABEK sends `POST` requests with a JSON body to `install_webhook_url`:

| Event | When | `data` |
|---|---|---|
| `app.ping` | An admin tests your webhook during review (`sandbox: true`, no account data) | `{ "sandbox": true, "message": "…" }` |
| `app.installed` | An account installed the app | `install_id`, `account_id`, `scopes`, `install_token`, `token_expires_in`, `exchange_url` |
| `app.uninstalled` | The account removed the app (its key is already off) | `install_id`, `account_id` |

```json
{
  "id": "evt_6f1c0c2e5a8b4d6c9e7f1a2b3c4d5e6f",
  "event": "app.installed",
  "created": 1765450800,
  "app": { "id": "0d6e…", "slug": "shop-sync" },
  "data": {
    "install_id": "3b8f…",
    "account_id": "9a41…",
    "scopes": ["send", "contacts:write"],
    "install_token": "mkt_it_…",
    "token_expires_in": 600,
    "exchange_url": "https://waabek.com/api/v1/marketplace/token"
  }
}
```

**Answer `app.installed` with a `2xx` status within 8 seconds.** Otherwise the installation of a free app is cancelled and the account sees an error. Redirects are not followed.

A paid app is kept, because the account has already paid. As long as your server has not exchanged a token, WABEK sends `app.installed` again: after about 1, 2, 4 … hours (at most once a day, 10 times), and when the account clicks **Reconnect**. The repeated event has **the same `install_id` and a new `install_token`**; older tokens stop working. Treat it as the same installation.

### Verify the signature

Every request carries `X-WABEK-Event` and `X-WABEK-Signature: t=<unix seconds>,v1=<hex>`. `v1` is the HMAC-SHA256 of `<t>.<raw request body>` with your app's **signing secret** (shown once when you create the app or rotate the secret). Reject requests whose signature does not match or whose `t` is more than 5 minutes old.

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify(secret, header, rawBody) {
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')))
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest()
  const got = Buffer.from(parts.v1 || '', 'hex')
  return got.length === expected.length && timingSafeEqual(got, expected)
}
```

## Exchange the install token

```
POST /api/v1/marketplace/token
```

No API key — the one-time `install_token` from `app.installed` is the credential. It works **once** and expires after **10 minutes**.

```json
{ "install_token": "mkt_it_…" }
```

`200 OK`

```json
{
  "api_key": "wbk_…",
  "install_id": "3b8f…",
  "account_id": "9a41…",
  "scopes": ["send", "contacts:write"],
  "app": { "id": "0d6e…", "slug": "shop-sync" }
}
```

Store `api_key` securely and use it like any WABEK API key (`X-API-Key` header) — it can only call endpoints allowed by its scopes, for example [Send a message](/docs/api/send-message) with `send`.

| Status | `code` | Meaning |
|---|---|---|
| `400` | `invalid_token` | Unknown token, already used, or the app was uninstalled |
| `400` | `token_expired` | More than 10 minutes passed. Wait for the next `app.installed` with a new token, or ask the account to click **Reconnect** |
| `403` | `app_suspended` | Your app is suspended |
| `429` | — | Too many requests (30 per minute per IP) |

## Suspension

When the WABEK team suspends an app, its API keys are refused (`401`) on every account and the webhooks it registered wait. Nothing is deleted: the same keys work again when the app is approved. Events of webhooks that wait longer than 3 days are dropped.

## Read the installation

```
GET /api/v1/marketplace/installation
```

Call it with the installation's API key to check that the installation is still active.

`200 OK`

```json
{
  "install_id": "3b8f…",
  "account_id": "9a41…",
  "status": "active",
  "scopes": ["send", "contacts:write"],
  "installed_at": "2026-12-11T10:20:00.000Z",
  "app": { "id": "0d6e…", "slug": "shop-sync", "name": "Shop Sync" }
}
```

`404` `install_not_found` means the account uninstalled your app; `403` `not_marketplace_key` means the key is not an installation key. Other errors follow [Errors](/docs/api/errors).
