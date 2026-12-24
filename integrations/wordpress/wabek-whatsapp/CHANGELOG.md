# Changelog

All notable changes to the WABEK WhatsApp for WooCommerce plugin.

## 1.3.1 — 2026-12-23

### Fixed
- **Customer consent:** with *Only message customers who ticked the checkbox* off, the checkout box starts ticked and only customers who untick it (or opted out before) are skipped, as the setting says. On the block checkout the box cannot start ticked: an empty box is recorded as "Not recorded" and does not stop messages while consent is not required.
- **Cash-on-delivery confirmation:** when WABEK does not send the confirmation (turned off in WABEK, plan limit, no number, connection error), the customer gets the normal "new order" message. The order note says what really happened, also for orders waiting for your review.
- Customers who did not agree to WhatsApp messages, or opted out, are not asked to confirm; the order still shows in WABEK.
- **Many messages at once:** when WABEK answers "too many requests" (more than 100 a minute) the message waits as long as asked and is sent later instead of being marked as failed. Cash-on-delivery orders, carts and orders for WABEK CRM are tried again as well.
- **Consent taken back at checkout:** the cart is also cancelled in WABEK, so *Let WABEK send the reminders* sends none.
- **One cart reminder:** a shopper who comes back through the reminder link and leaves again is not reminded a second time within 7 days (filter `wabek_whatsapp_cart_repeat_days`).

## 1.3.0 — 2026-12-11

### Added
- **Website widgets** tab: save the WABEK site key (CRM → Website lead capture → Install) and the plugin loads `https://waabek.com/embed/wabek.js` on every front-end page — floating WhatsApp button, chat widget with WhatsApp hand-off, and lead forms. Works without WooCommerce.
- `[wabek_form id="FORM_ID"]` shortcode for WABEK lead forms.

## 1.2.0 — 2026-12-10

### Added
- **Let WABEK send the reminders** (Consent & carts): abandoned carts are sent to the WABEK CRM (`POST /api/v1/growth/carts`), which sends up to three timed reminders with the cart link and reports recovered revenue. The plugin's own single reminder is not used while this is on.
- **Send paid orders to WABEK CRM**: processing / completed orders go to `POST /api/v1/growth/purchases` (loyalty points, coupon use, referral rewards, Google review requests). A placed order also stops the cart reminders.
- Cash-on-delivery confirmation (setting "Ask customers to confirm cash-on-delivery orders on WhatsApp"): new COD orders are sent in the background to WABEK (`POST /api/v1/orders`), which messages the customer with Confirm / Cancel / Another date instead of the "new order" message. With WooCommerce REST API keys saved in WABEK, the order status and a private note are updated automatically.

## 1.1.1 — 2026-11-16

### Added
- Every API call identifies the plugin with `X-WABEK-Client: wordpress/<version>` and the store host with `X-WABEK-Site`, so the WABEK admin can see which plugin versions are in use. No customer data is sent in these headers.

## 1.1.0 — 2026-11-16

### Added
- Template language setting (default `ar`) and named or numbered (positional) template variables, sent as `template_language` / `template_params`.
- `Idempotency-Key` header on every send, reused across retries of the same queued message; `409 idempotency_in_progress` is retried later.
- "Check delivery" in the send log (`GET /api/v1/message-status`), stored per message.
- Opt-out sync with WABEK contacts (`POST /api/v1/contacts-opt-out`) when a customer opts out/in in My Account or withdraws/renews consent at checkout.
- OTP codes are sent from the store's selected number with the store name (`instance_id`, `brand_name`).

### Changed
- Number list comes from `GET /api/v1/instances` (default number marked); the manual instance ID moved under "Advanced". Without a selection the account's default number is used.

## 1.0.0 — 2026-11-16

First release of the rewritten plugin (slug `wabek-whatsapp`), replacing "WAABEK for WooCommerce".

### Added
- Customer WhatsApp notifications for new order, processing, completed, cancelled, refunded, on-hold, failed and notes to customer, each with its own switch, message editor and optional approved template + named variables for messages outside the 24-hour window.
- Store owner alert for new orders.
- Background sending through Action Scheduler (WP-Cron fallback) with retries after 1, 5 and 15 minutes for timeouts and 5xx responses; 4xx responses are never retried.
- Send log (latest 200 messages, masked phone numbers) with "Resend" and "Clear log".
- WhatsApp consent checkbox for the classic and block checkout, optional "consent required" mode and My Account opt-out.
- Optional abandoned cart reminder (one reminder, configurable delay, cart restore link).
- Optional WhatsApp OTP login and registration number verification with local rate limits.
- E.164 phone normalization (billing country → default country → store base country), including Arabic-Indic digits.
- Connection test that validates the API key and lists WhatsApp numbers when the server supports it.
- One-time import of the old plugin's API key, API URL, number and admin phone; warning while the old plugin is still active.
- HPOS and Cart & Checkout blocks compatibility declarations.
- English source strings, Arabic (Modern Standard Arabic) translation, RTL admin styles.

### Security
- API key sent only in the `X-API-Key` header over verified HTTPS, redirects disabled, key masked in the UI and never logged.
- Capability checks and nonces on every form and AJAX handler; sanitized input, escaped output, prepared SQL.
