---
title: "CRM growth: purchases, carts, loyalty, referrals, reviews"
description: "REST endpoints of the CRM growth features — purchases, abandoned carts, loyalty points, coupons, referrals, review requests and quotes."
seo_title: "CRM growth features API"
section: api
order: 14
slug: api/crm
---

# CRM growth: purchases, carts, loyalty, referrals, reviews

These endpoints connect your shop or app to the CRM growth features of your dashboard (CRM menu). They use the same authentication as the rest of the API ([Authentication](/docs/api/authentication)) and the same rate limit of 100 requests per minute per key ([Rate limits](/docs/api/rate-limits)).

| Endpoint | Key permission | Plan feature |
|---|---|---|
| `POST /api/v1/growth/purchases` | `contacts:write` | Loyalty, referrals, Google reviews or cart recovery |
| `POST /api/v1/growth/carts` | `contacts:write` | Cart recovery |
| `GET /api/v1/growth/loyalty` | `contacts:read` | Loyalty & coupons |
| `POST /api/v1/growth/loyalty` | `contacts:write` | Loyalty & coupons |
| `POST /api/v1/growth/coupons/validate` | `contacts:read` | Loyalty & coupons |
| `GET /api/v1/growth/referrals` | `contacts:read` | Referral program |
| `POST /api/v1/growth/referrals` | `contacts:write` | Referral program |
| `POST /api/v1/growth/reviews` | `send` | Google review requests |
| `GET /api/v1/growth/quotes` | `contacts:read` | Quotes |

When your plan does not include the feature, the answer is `403` with `"code": "plan_feature"`. Phone numbers are digits with the country code (for example `966500000000`).

> **Note:** The WABEK WhatsApp plugin for WooCommerce (version 1.2.0 or later) calls `/api/v1/growth/carts` and `/api/v1/growth/purchases` for you when you turn on “Let WABEK send the reminders” and “Send paid orders to WABEK CRM”. Wix stores are connected automatically through the WABEK app.

## Record a purchase

```
POST /api/v1/growth/purchases
```

Call it when an order is paid. Depending on your plan and CRM settings, WABEK then records the coupon use, adds loyalty points (and sends the customer their new balance), rewards the friend’s referrer on a first purchase, closes the customer’s abandoned carts (when a reminder had been sent, one of them counts as recovered revenue, so `carts_recovered` is `0` or `1`) and schedules a Google review request. Every step runs once per `order_id`, so retries are safe.

| Field | Type | Required | Description |
|---|---|---|---|
| `order_id` | string | Yes | Your order number |
| `phone` | string | Yes | Customer phone |
| `amount` | number | Yes | Order total |
| `currency` | string | No | ISO code, for example `SAR` |
| `name` | string | No | Customer name |
| `coupon_code` | string | No | Code used on the order |
| `cart_id` | string | No | The cart this order completes (as sent to `/api/v1/growth/carts`) |
| `status` | string | No | `paid` (default) or `placed`: ordered but not paid yet — only stops the cart reminders |
| `review_request` | boolean | No | `false` = do not ask this customer for a review for this order |

```json
{
  "ok": true,
  "points_earned": 360,
  "points_balance": 1240,
  "coupon_discount": 72,
  "coupon_error": null,
  "carts_recovered": 1,
  "review_scheduled": true
}
```

## Send an abandoned cart

```
POST /api/v1/growth/carts
```

Send a cart when a shopper leaves a phone number at checkout and does not order. WABEK sends the reminder sequence set in CRM → Cart recovery (up to three messages) until an order arrives for the same phone or `cart_id`, or until the number of days in **Stop after** has passed. Sending the same `cart_id` again updates the cart.

| Field | Type | Required | Description |
|---|---|---|---|
| `cart_id` | string | Yes | Your cart id |
| `phone` | string | Yes | Shopper phone |
| `name` | string | No | First name |
| `email` | string | No | Email |
| `total` | number | No | Cart total |
| `currency` | string | No | ISO code |
| `items` | array | No | `[{ "name", "qty", "price" }]` |
| `cart_url` | string | No | Link that restores the cart (used in the messages) |
| `language` | string | No | `ar`, `en`, `fr` or `tr` |
| `abandoned_at` | string | No | ISO date; default now |
| `source` | string | No | `woocommerce` or `api` (default) |
| `status` | string | No | `cancelled` stops the reminders of this cart, for example when the shopper takes back their consent. Only `cart_id` and `source` are needed then; an unknown cart is not an error |

```json
{ "ok": true, "id": "3f6c…", "status": "open", "reminders": true }
```

## Loyalty points

```
GET /api/v1/growth/loyalty?phone=966500000000
POST /api/v1/growth/loyalty
```

`GET` returns the balance and the rewards the customer can redeem. `POST` adds or removes points: `{ "phone", "points", "note" }` (`points` is a non-zero integer, negative to remove). Removing more points than the balance returns `400` with `"code": "insufficient"`.

```json
{
  "phone": "966500000000",
  "points": 1240,
  "lifetime_points": 3100,
  "orders": 7,
  "rewards": [
    { "id": "…", "name": "10% off", "points_cost": 500, "discount_type": "percent", "discount_value": 10, "available": true }
  ]
}
```

## Check a coupon

```
POST /api/v1/growth/coupons/validate
```

Body: `{ "code", "amount", "phone" }`. Checks the code at checkout without using it; report the use with `coupon_code` on `POST /api/v1/growth/purchases`.

```json
{ "valid": true, "code": "SUMMER20", "discount": 72, "discount_type": "percent", "discount_value": 20, "expires_at": "2026-12-31T23:59:00.000Z" }
```

When the code cannot be used: `{ "valid": false, "reason": "expired" }`. Reasons: `not_found`, `inactive`, `not_started`, `expired`, `used_up`, `customer_limit`, `min_order`, `not_yours`.

## Referrals

```
GET /api/v1/growth/referrals?phone=966500000000&name=Sara
POST /api/v1/growth/referrals
```

`GET` returns the customer’s personal referral code and link (created on the first call), with their visits, sign-ups and rewards. `POST` records a friend who signed up on your site with a code: `{ "code", "phone", "name" }`. It answers `422` with a `reason` when the referral is not accepted: `disabled`, `unknown_code`, `self_referral`, `existing_customer`, `already_referred`, `invalid_phone`.

## Ask for a Google review

```
POST /api/v1/growth/reviews
```

Body: `{ "phone", "name", "order_id", "delay_hours" }`. Schedules a review request (default delay and message from CRM → Google reviews). A customer is asked at most once per cooldown period; otherwise the answer is `422` with `"reason": "cooldown"`.

## List quotes

```
GET /api/v1/growth/quotes?status=accepted&phone=966500000000&limit=50&page=1
```

Returns quotes with their status (`draft`, `sent`, `viewed`, `accepted`, `declined`, `expired`), line items, customer link and tracking: `sent_at`, `first_viewed_at`, `last_viewed_at`, `views`, `seconds_viewed`. `total` counts all quotes that match; `limit` is 1–200.

## Examples

```bash
curl -X POST https://waabek.com/api/v1/growth/purchases \
  -H "X-API-Key: wbk_your_key" \
  -H "Content-Type: application/json" \
  -d '{"order_id":"10234","phone":"966500000000","name":"Sara Ali","amount":360,"currency":"SAR","coupon_code":"SUMMER20"}'
```

```javascript
await fetch('https://waabek.com/api/v1/growth/carts', {
  method: 'POST',
  headers: { 'X-API-Key': 'wbk_your_key', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    cart_id: 'cart-8812',
    phone: '966500000000',
    name: 'Sara',
    total: 489,
    currency: 'SAR',
    items: [{ name: 'Leather wallet', qty: 1, price: 289 }],
    cart_url: 'https://shop.example.com/cart?restore=8812'
  })
})
```

```php
$ch = curl_init('https://waabek.com/api/v1/growth/coupons/validate');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: wbk_your_key', 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['code' => 'SUMMER20', 'amount' => 360, 'phone' => '966500000000']),
]);
$result = json_decode(curl_exec($ch), true);
```

```python
import requests

r = requests.get(
    "https://waabek.com/api/v1/growth/loyalty",
    params={"phone": "966500000000"},
    headers={"X-API-Key": "wbk_your_key"},
)
print(r.json()["points"])
```
