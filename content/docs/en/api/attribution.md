---
title: "Lead source (attribution)"
description: "GET /api/v1/attribution — the Click-to-WhatsApp ad, post or tracked WhatsApp link a contact came from."
section: api
order: 15
slug: api/attribution
---

# Lead source (attribution)

```
GET /api/v1/attribution?phone=201001234567
```

Returns where a contact came from: the Click-to-WhatsApp ad or post of their first message (WhatsApp Cloud API numbers), or the tracked WhatsApp link they opened (`/w/CODE`), plus every later touch. Use it to send the source to your CRM or ads tool.

Requires a plan with API access; keys with restricted permissions need `contacts:read`.

## Query

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | yes | International format |

## Response `200`

```json
{
  "contact": { "id": "8d0c…", "name": "Ahmed Ali", "phone": "201001234567" },
  "first_touch": {
    "type": "ctwa_ad",
    "ad_id": "120210000000000",
    "source_url": "https://fb.me/2abcDEF",
    "headline": "Winter sale",
    "ctwa_clid": "ARAkL…",
    "link": null,
    "channel": "ad",
    "source_label": "Winter sale",
    "at": "2026-12-09T14:30:00.000Z"
  },
  "touches": []
}
```

`type` is `ctwa_ad`, `ctwa_post` or `wa_link`. For a tracked link, `link` holds `{ "id", "name", "code" }` and `channel` is `ad`, `post`, `branch`, `salesperson`, `print` or `other`.

## Errors

| Status | Reason |
|---|---|
| `400` | `phone` missing or not international |
| `404` | No contact with this number |

## Examples

```bash
curl "https://waabek.com/api/v1/attribution?phone=201001234567" -H "X-API-Key: YOUR_API_KEY"
```

```javascript
const res = await fetch('https://waabek.com/api/v1/attribution?phone=201001234567', { headers: { 'X-API-Key': 'YOUR_API_KEY' } })
const { first_touch } = await res.json()
```

```php
$ch = curl_init('https://waabek.com/api/v1/attribution?phone=201001234567');
curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['X-API-Key: YOUR_API_KEY']]);
$data = json_decode(curl_exec($ch), true);
```

```python
import requests

r = requests.get("https://waabek.com/api/v1/attribution", params={"phone": "201001234567"}, headers={"X-API-Key": "YOUR_API_KEY"})
print(r.json()["first_touch"])
```
