---
title: "Commerce API"
description: "Products, orders, payment links and payment matching — /api/v1/commerce."
seo_description: "Commerce API reference: push your catalog, create orders and move them through their statuses, request payment links and match manual transfers over REST."
section: api
order: 14
slug: api/commerce
---

# Commerce API

Read and write your WhatsApp store from other systems: push your catalog, create orders, move them through their statuses (the customer gets the WhatsApp message for each status), request payment links and match manual transfers.

Requires a plan with commerce and API access (see [plans and limits](/docs/getting-started/plans-limits)).

## Authentication

Same as the rest of the API — see [authentication](/docs/api/authentication):

| Header | Value |
|---|---|
| `X-API-Key` | Your key (or `Authorization: Bearer <key>`) |
| `Content-Type` | `application/json` |

Read endpoints need the key permission `contacts:read`, write endpoints `contacts:write` (orders carry customer data). Rate limit: 100 requests per minute per key.

## Products

### List products

```
GET /api/v1/commerce/products?q=&sku=&source=&page=1&limit=50
```

| Parameter | Description |
|---|---|
| `q` | Search in name and SKU |
| `sku` | Exact SKU |
| `source` | Where the product comes from: `manual`, `woocommerce`, `wix`, `api`, or your connector's name |
| `page`, `limit` | Pagination (`limit` up to 100) |

### Create or update products

```
POST /api/v1/commerce/products
```

| Field | Type | Required | Description |
|---|---|---|---|
| `source` | string | No | Your system's name (lowercase letters, digits, `-` or `_`). Default `api`. Products are keyed on `source` + `external_id`. |
| `products` | object[] | Yes | Up to 500 products |
| `products[].external_id` | string | Yes | Your id for the product |
| `products[].name` | string | Yes (new) | Name |
| `products[].price` | number | Yes (new) | Price |
| `products[].currency` | string | No | ISO code (`EGP`, `SAR`, `AED`, `TRY`, `USD` …). Default: your base currency |
| `products[].sku` | string | No | Customers type it to ask for alerts (`NOTIFY <sku>`) |
| `products[].description`, `category`, `image_url`, `product_url` | string | No | Shown on the product card sent in chats |
| `products[].compare_at_price` | number | No | Old price (shown struck through) |
| `products[].vat_rate` | number | No | VAT % for this product; empty = your store rate |
| `products[].track_inventory` | boolean | No | Track stock |
| `products[].stock_qty` | integer | No | Quantity in stock |
| `products[].is_active` | boolean | No | `false` hides the product |
| `products[].meta_retailer_id` | string | No | Content ID in your Meta catalog (native WhatsApp product messages) |

Sending an existing product again updates it. When a product comes back in stock or its price drops, customers who asked are notified on WhatsApp.

Response `200 OK`:

```json
{ "created": 2, "updated": 31, "skipped": [] }
```

New products above your plan's product limit are skipped and listed in `skipped`.

## Orders

### List orders

```
GET /api/v1/commerce/orders?status=&phone=&from=2026-12-01&to=2026-12-31&page=1&limit=50
```

`status`: `new`, `confirmed`, `paid`, `shipped`, `delivered`, `cancelled`, `returned`. `from` and `to` are days (`YYYY-MM-DD`) in your account's time zone.

### Create an order

```
POST /api/v1/commerce/orders
```

| Field | Type | Required | Description |
|---|---|---|---|
| `customer_phone` | string | Yes | WhatsApp number with country code, digits only |
| `customer_name` | string | No | Name |
| `items` | object[] | Yes | `{ product_id \| sku \| external_id, quantity }` for catalog products, or `{ name, unit_price, quantity }` for a custom line |
| `currency` | string | No | Default: the first product's currency |
| `discount_pct` | number | No | Discount on the goods, in % |
| `address` | object | No | `{ text, city, lat, lng }`. The delivery fee comes from the matching delivery zone |
| `delivery_fee` | number | No | Set the fee yourself instead of the zone's |
| `notes` | string | No | Internal notes |
| `send_summary` | boolean | No | `true` sends the order summary to the customer on WhatsApp |
| `ask_location` | boolean | No | `true` waits for the customer to share their location (the fee is added then) |

Catalog prices, the customer's price list, VAT and the exchange rate of the day are applied by WABEK. Products that track stock are reserved; an order for more than is in stock answers `409` with code `out_of_stock`.

The answer is `{ "order": …, "warnings": [] }`. `warnings` can contain `outside_delivery_zones`, `below_minimum_order`, `fx_rate_missing` (no exchange rate for this currency: reports show the order separately) and `approval_pending`: the discount is above the limit your store allows without a manager. That order has the `approval_status` `pending`; it cannot be confirmed or paid, and nothing is sent to the customer, until a manager approves the discount on the order page.

### Store orders (connectors)

Send `source` and `external_id` to mirror an order from your store. The call is idempotent: the first call creates the order (no stock is reserved), later calls with the same `external_id` only move its `status` and `payment_status`. Only new orders count towards the monthly order limit of your plan.

| Field | Type | Required | Description |
|---|---|---|---|
| `source` | string | Yes | Your store's name (lowercase letters, digits, `-` or `_`) |
| `external_id` | string | Yes | The order's id in your store |
| `customer_phone` | string | Yes (new) | WhatsApp number with country code, digits only |
| `items` | object[] | Yes (new) | `{ external_product_id, name, sku, unit_price, quantity }` |
| `discount_total` | number | No | Discount on the goods, as an amount |
| `delivery_fee` | number | No | Delivery fee |
| `status` | string | No | Where the order is in your store. It may jump forward, e.g. from `new` straight to `shipped` or `delivered` for cash on delivery; it is never moved back |
| `payment_status` | string | No | `unpaid`, `paid` or `refunded` |
| `notify` | boolean | No | `true` sends the customer the WhatsApp message for the new status. Default `false`: the customer gets no message, so you can also copy your past orders |

`customer_name`, `currency`, `address` and `notes` work as in “Create an order”. An order that is already paid when it is first sent earns no loyalty points and asks for no review, unless `notify` is `true`; one that is paid later earns its points.

```json
{
  "source": "salla",
  "external_id": "SA-99812",
  "customer_phone": "966551234567",
  "customer_name": "Omar",
  "currency": "SAR",
  "status": "paid",
  "payment_status": "paid",
  "items": [{ "external_product_id": "771", "name": "Coffee beans 1kg", "unit_price": 95, "quantity": 2 }],
  "delivery_fee": 20
}
```

The answer is `{ "order": …, "created": true, "warnings": [] }` with status `201` for a new order, or `200` with `"created": false` for one that was already there. `order.status` is always the status the order has now. When the status you sent could not be set, because the order is already further on or was cancelled, `warnings` contains `status_not_moved`; a value WABEK does not know gives `unknown_status` or `unknown_payment_status`.

### Get an order

```
GET /api/v1/commerce/orders/{id}
```

### Change the status

```
PATCH /api/v1/commerce/orders/{id}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `status` | string | Yes | Next status. Allowed moves: new → confirmed / paid / cancelled; confirmed → paid / shipped / cancelled; paid → shipped / delivered / cancelled / returned; shipped → delivered / returned / cancelled; delivered → returned |
| `tracking` | string | No | Added to the “shipped” message |
| `notify` | boolean | No | Default `true`: the customer gets the message for the new status. `false` changes it without a message |

A move that is not allowed answers `409` with code `invalid_transition`. An order whose discount waits for a manager (`approval_pending`) or was rejected (`approval_rejected`) can only be cancelled until somebody decides on the order page.

### Order object

```json
{
  "order": {
    "id": "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f",
    "number": 1048,
    "status": "new",
    "payment_status": "pending",
    "approval_status": "not_required",
    "payment_method": "instapay",
    "payment_reference": "WB1048K7",
    "customer": { "phone": "201001234567", "name": "Mariam", "contact_id": null },
    "currency": "EGP",
    "exchange_rate": 1,
    "base_currency": "EGP",
    "subtotal": 1260,
    "discount_pct": 5,
    "discount_total": 63,
    "vat_rate": 14,
    "prices_include_vat": true,
    "vat_total": 155.21,
    "delivery_fee": 98,
    "total": 1295,
    "amount_paid": 0,
    "address": { "text": "Building 12, Street 9, Maadi", "city": "Cairo", "lat": 29.9602, "lng": 31.2569 },
    "notes": null,
    "source": "api",
    "external_source": null,
    "external_id": null,
    "created_at": "2026-12-10T11:50:00.000Z",
    "updated_at": "2026-12-10T11:52:00.000Z",
    "items": [{ "product_id": "1b9d…", "name": "Ethiopian Yirgacheffe 250g", "sku": "COF-ETH-250", "unit_price": 420, "quantity": 2, "line_total": 840 }]
  }
}
```

`exchange_rate` is the number of units of `currency` per 1 `base_currency` on the day the order was placed (`0` = no rate was set). `approval_status` is `not_required`, `pending`, `approved` or `rejected`.

## Payment links

```
POST /api/v1/commerce/orders/{id}/payment-link
```

| Field | Type | Required | Description |
|---|---|---|---|
| `provider` | string | Yes | `stripe`, `paymob`, `iyzico`, `fawry`, `moyasar`, `tabby`, `tamara`, or `manual` |
| `method` | string | No | e.g. `mada`, `stc_pay` (Moyasar); for `manual`: `instapay`, `vodafone_cash`, `bank`, `cash_on_delivery` |
| `amount` | number | No | Default: what is left to pay |
| `send` | boolean | No | `true` sends the link (or Fawry code / transfer instructions) on WhatsApp |

Uses the provider keys saved in **Store settings → Payments**. Response:

```json
{ "payment_id": "0c9e…", "url": "https://checkout.stripe.com/c/pay/cs_live_…", "reference_code": null, "sent": false }
```

When the provider confirms the payment (webhook), the order is marked paid and the customer gets the “payment received” message.

## Payment matching

For InstaPay, Vodafone Cash or bank transfers: find the orders a transfer may pay.

```
POST /api/v1/commerce/payment-match
```

| Field | Type | Required | Description |
|---|---|---|---|
| `amount` | number | No | Amount on the receipt |
| `currency` | string | No | Currency |
| `reference` | string | No | Order payment reference (e.g. `WB1048K7`) |
| `phone` | string | No | Sender's phone |
| `text` | string | No | Free text of the receipt (references inside it are found) |

```json
{ "matches": [{ "order_id": "6f1c…", "number": 1048, "score": 165, "reasons": ["reference", "amount_due", "phone"], "total": 1295, "amount_paid": 0, "currency": "EGP" }] }
```

Only unpaid or partly paid orders of the last 60 days are considered, best match first.

## Errors

| Status | `code` | Cause |
|---|---|---|
| `400` | `invalid`, `no_items`, `invalid_phone`, `fx_rate_missing`, `nothing_due` … | Invalid request (`error` says what) |
| `401` | — | Invalid API key |
| `403` | `plan_feature` | Your plan does not include commerce |
| `403` | `plan_limit` | Product or monthly order limit of your plan reached |
| `403` | `permission_denied` | The key lacks `contacts:read` / `contacts:write` |
| `404` | `not_found` | Order not found |
| `409` | `out_of_stock`, `invalid_transition`, `approval_pending`, `approval_rejected` | The order cannot change that way |
| `429` | `rate_limited` | Too many requests |
| `502` | `provider_error` | The payment provider refused the request |

## Examples

```bash
curl -X POST https://waabek.com/api/v1/commerce/orders \
  -H "X-API-Key: $WABEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"customer_phone":"201001234567","customer_name":"Mariam","items":[{"sku":"COF-ETH-250","quantity":2}],"send_summary":true}'
```

```javascript
const r = await fetch('https://waabek.com/api/v1/commerce/orders/' + orderId, {
  method: 'PATCH',
  headers: { 'X-API-Key': process.env.WABEK_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ status: 'shipped', tracking: 'ARX-55120' }),
})
const { order } = await r.json()
```

```php
$ch = curl_init('https://waabek.com/api/v1/commerce/products');
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['X-API-Key: ' . getenv('WABEK_API_KEY'), 'Content-Type: application/json'],
  CURLOPT_POSTFIELDS => json_encode(['source' => 'erp', 'products' => [['external_id' => 'A1', 'name' => 'Mug', 'price' => 45, 'currency' => 'SAR', 'track_inventory' => true, 'stock_qty' => 12]]]),
]);
$result = json_decode(curl_exec($ch), true);
```

```python
import os, requests
r = requests.post(
    "https://waabek.com/api/v1/commerce/orders/" + order_id + "/payment-link",
    headers={"X-API-Key": os.environ["WABEK_API_KEY"]},
    json={"provider": "moyasar", "method": "mada", "send": True},
)
print(r.json()["url"])
```
