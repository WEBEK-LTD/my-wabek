---
title: "Trigger (for automation tools)"
description: "POST /api/webhooks/trigger — send a message from Zapier, Make or any automation tool, and fire the message_sent webhook."
section: api
order: 11
slug: api/trigger
---

# Trigger (for automation tools)

```
POST /api/webhooks/trigger
```

A send endpoint for automation tools such as Zapier and Make. After a successful send, the [outgoing webhooks](/docs/api/outgoing-webhooks) registered for `message_sent` are fired.

## Headers

| Header | Value |
|---|---|
| `X-API-Key` | Your key. **This endpoint does not accept** `Authorization: Bearer` or the key in the URL. |
| `Content-Type` | `application/json` |

## Request body

| Field | Type | Required | Description |
|---|---|---|---|
| `to` | string | Yes | Recipient number in international format |
| `message` | string | Yes | Message text, at most **4096** characters. May contain placeholders (below) |
| `instance_id` | string | No | ID of the sending number. Default: your **default** number, otherwise your oldest connected number |
| `variables` | object | No | Extra values for the placeholders, e.g. `{"order": "1042"}`. Up to 50 keys (letters, digits, `_ . -`, at most 60 characters); values are strings or numbers (at most 1000 characters). They override the contact's saved values |

## Placeholders

`{{name}}`, `{{phone}}` and any other `{{key}}` in `message` are filled in before sending, as in campaigns:

- `{{name}}`: `variables.name`, else the name of the saved contact with that number, else the number itself;
- `{{phone}}`: the recipient number;
- `{{key}}`: `variables.key`, else the contact's saved custom field `key`.

Keys are case-insensitive. An unknown `{{key}}` is replaced with nothing (`{key}` with single braces is left as is). If the message is empty after filling in the placeholders, nothing is sent (`400`).

```json
{
  "to": "966500000000",
  "message": "Hi {{name}}, your order {{order}} has shipped.",
  "variables": { "order": "1042" }
}
```

> **Warning:** On Cloud API numbers, if the recipient is outside the 24-hour window, nothing is sent and the request returns `422` with code `outside_window` (WABEK never sends a different template in place of your text). Use [Send a message](/docs/api/send-message) with `template` for those recipients. See [24-hour window](/docs/getting-started/messaging-window).

The key needs the `send` permission (otherwise `403` `permission_denied`).

## Response

`200 OK`

```json
{
  "success": true,
  "message_id": "wamid.HBgMOTY2NTAwMDAwMDAwFQIAERgSQzE2...",
  "instance_id": "3f1c2a7e-0000-4000-8000-000000000000"
}
```

`instance_id` is the number the message was sent from.

## Errors

| Status | `error` | Cause |
|---|---|---|
| `400` | `to and message required` | Missing field |
| `400` | `message is too long (max 4096 characters)` | `message` is longer than 4096 characters |
| `400` | `message is empty after filling in the placeholders` | Nothing left to send |
| `401` | `API key required` | Missing `X-API-Key` header |
| `401` | `Invalid API key` | Invalid key |
| `403` | The blocking reason | Plan limit, opt-out or block; also `plan_no_api` / `permission_denied` |
| `404` | `No connected WhatsApp instance` | No connected number |
| `405` | `Method not allowed` | Method is not POST |
| `422` | `Recipient is outside the 24-hour messaging window; …` (code `outside_window`) | Cloud API number, recipient outside the window |
| `429` | `Too many requests` + `Retry-After` | Request limit exceeded |
| `502` | The failure reason | The WhatsApp provider rejected the message |

## Examples

```bash
curl -X POST https://waabek.com/api/webhooks/trigger \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "to": "966500000000", "message": "Thanks for filling in our form!" }'
```

```javascript
const res = await fetch("https://waabek.com/api/webhooks/trigger", {
  method: "POST",
  headers: {
    "X-API-Key": process.env.WABEK_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    to: "966500000000",
    message: "Thanks for filling in our form!",
  }),
});
console.log(res.status, await res.json());
```

```php
<?php
$ch = curl_init('https://waabek.com/api/webhooks/trigger');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => [
        'X-API-Key: ' . getenv('WABEK_API_KEY'),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS     => json_encode([
        'to'      => '966500000000',
        'message' => 'Thanks for filling in our form!',
    ]),
]);
echo curl_exec($ch);
curl_close($ch);
```

```python
import os
import requests

resp = requests.post(
    "https://waabek.com/api/webhooks/trigger",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"to": "966500000000", "message": "Thanks for filling in our form!"},
    timeout=30,
)
print(resp.status_code, resp.json())
```
