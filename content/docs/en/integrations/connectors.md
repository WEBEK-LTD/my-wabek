---
title: "CRM connectors: stores, shipping, accounting and CRM"
description: "Connect Salla, Zid, Shopify, Trendyol, ikas, Aramex, SMSA, Bosta, Yurtiçi Kargo, MNG Kargo, Daftra, Qoyod, Xero, QuickBooks, Foodics, Odoo and Zoho CRM to WABEK."
seo_title: "Store, shipping and CRM connectors"
section: integrations
order: 5
slug: integrations/connectors
---

# CRM connectors: stores, shipping, accounting and CRM

Open **CRM → Connectors** in the dashboard to connect the systems you already use. WABEK then sends order updates, cash-on-delivery confirmations, tracking updates and abandoned-cart reminders on WhatsApp, creates invoices, and keeps contacts in sync.

| Category | Providers | Plan |
|---|---|---|
| Online stores | Salla, Zid, Shopify, Trendyol, ikas | Pro and above |
| Shipping carriers | Aramex, SMSA Express, Bosta, Yurtiçi Kargo, MNG Kargo | Pro and above |
| Accounting and e-invoicing | Daftra, Qoyod, Xero, QuickBooks, Foodics | Business |
| CRM and ERP | Odoo, Zoho CRM | Business |

The number of connections depends on your plan. Keys and tokens you enter are encrypted and are never shown again. Disconnecting deletes them; synced data and the activity log are kept.

> **Note:** Messages are sent from your default connected WhatsApp number unless you choose another one on the connection's **WhatsApp messages** tab. Connect a number first: see [Connect a WhatsApp number](/docs/getting-started/connect-number).

## Online stores

Each store connection can send these WhatsApp messages. Turn each one on or off and edit its text on the **WhatsApp messages** tab.

| Message | Sent when |
|---|---|
| Order received | A new order arrives |
| Cash-on-delivery confirmation | A new unpaid cash-on-delivery order from Salla, Zid, Shopify or ikas is handed to the COD confirmation bot (**CRM → COD confirmation**) instead of "Order received". The customer confirms or cancels on WhatsApp, and the answer is sent back to the store. An order you cancel, mark as paid or ship in the store before the customer answers is not asked about again. Turn this off per store in **Settings** |
| Order shipped | The order is marked shipped, with the tracking number and link |
| Order delivered | The order is marked delivered |
| Order cancelled | An existing order is cancelled |
| Abandoned-cart reminder | A customer leaves a cart without ordering. Sent once, after the delay you choose (15 minutes to 24 hours), and only if no order followed |

Placeholders such as `{{customer_name}}`, `{{order_number}}`, `{{total}}`, `{{tracking_url}}` and `{{checkout_url}}` are filled in for each order. A line whose link or number is empty for an order is left out.

After connecting, run **Initial import** on the **Overview** tab to bring in existing customers, orders and products. Imported orders never trigger WhatsApp messages, and neither does an older order that WABEK sees for the first time because somebody edited it in the store: messages are sent for orders of the last two days and for changes to orders WABEK already has. Customers with a phone number become WABEK contacts tagged with the store's name (you can turn this off in **Settings**). The import saves its place all the time: if you leave the page, **Continue import** goes on from there. A list your keys may not read (for example products) is skipped, and the page says so.

If your number is an official WhatsApp (Cloud API) number, WhatsApp only delivers these messages outside the 24-hour window as approved templates. Choose a template for each message at the bottom of the **WhatsApp messages** tab.

### Salla

1. Click **Connect** on Salla, then **Continue to Salla**.
2. Choose your store and approve access.
3. Salla sends order, customer and abandoned-cart events to the WABEK app automatically.

Order statuses you set in WABEK (COD confirmed or cancelled, shipped, delivered) are sent back to Salla.

### Zid

1. Click **Connect** on Zid, then **Continue to Zid**, and approve access.
2. WABEK registers its webhooks for new orders, status changes, customers and abandoned carts.

### Shopify

Shopify is connected with a custom app that you create in your own store:

1. In Shopify admin, open **Settings → Apps and sales channels → Develop apps**, and create an app.
2. Give it the Admin API scopes `read_orders`, `write_orders`, `read_customers`, `read_products`, `read_fulfillments`, `write_fulfillments`, `read_merchant_managed_fulfillment_orders`, `write_merchant_managed_fulfillment_orders` and `read_checkouts`.
3. Install the app, then copy the **Admin API access token** (starts with `shpat_`) and the **API secret key**.
4. In WABEK, click **Connect** on Shopify and enter your `.myshopify.com` domain, the token and the secret.

WABEK registers the webhooks itself and verifies every delivery with the secret. Confirmed COD orders get the tag `wabek-cod-confirmed`; cancelled ones are cancelled in Shopify; shipments created in WABEK are added to the order as fulfillments with tracking.

### Trendyol

1. In the Trendyol seller panel, open **Account → Integration information** and copy the **Seller ID**, **API key** and **API secret**.
2. In WABEK, click **Connect** on Trendyol and enter them.

Trendyol has no webhooks for sellers, so WABEK checks for new and changed orders every 10 minutes. Trendyol does not share buyers' phone numbers and does not allow contacting buyers outside Trendyol, so **no WhatsApp messages are sent for Trendyol orders**. Orders are imported for reporting, and WABEK can move a package to *Picking* or *Invoiced*.

### ikas

1. In ikas, open **Settings → Developer → Private apps**, create an app and copy its **Client ID** and **Client secret**.
2. In WABEK, click **Connect** on ikas and enter your store name (the part before `.myikas.com`), the client ID and the secret.

WABEK registers its webhooks for orders, customers and carts.

## Shipping carriers

With a carrier connected you can:

- **Create an AWB** from a store order (**Synced data → Orders → Ship**) or from **Connectors → Shipments → New shipment**. The receiver, address and cash-on-delivery amount are taken from the order; the store order is marked shipped with the tracking number.
- **Track an AWB** created elsewhere: choose **Track an existing AWB** and enter the number.
- Send **WhatsApp tracking updates** with the tracking link when the carrier reports pickup, out for delivery, delivery, a failed attempt or a return.

WABEK checks open shipments about once an hour. Bosta also pushes delivery updates to WABEK instantly.

| Carrier | What you need |
|---|---|
| Aramex | Username and password of your Aramex web-services account, account number, account PIN, account entity (for example `RUH`) and country code |
| SMSA Express | The API key from SMSA's e-commerce API portal |
| Bosta | An API key from Bosta (**Settings → API integration**) |
| Yurtiçi Kargo | Web-service username and password from your Yurtiçi Kargo account manager |
| MNG Kargo | Client ID and client secret from the MNG Kargo API portal, plus your customer number and password |

For Aramex and SMSA, set your sender name, phone and address under **Settings → Advanced** on the carrier connection. Bosta, Yurtiçi Kargo and MNG Kargo use the address in your account with them.

## Accounting and e-invoicing

Accounting connections (Business plan) can:

- **Sync customers**: customers are created or matched by phone number and email.
- **Create invoices from orders**: automatically when an order is paid or confirmed, or when it is delivered (**Settings → Create invoices automatically**), or by hand from **Synced data → Orders → Invoice**. Each order gets one invoice per accounting system. If the system cannot be reached or refuses WABEK's keys, WABEK tries again for three days.
- **Keep the amounts equal**: the invoice asks for what the customer paid. Discounts are taken off the items, delivery and other charges get their own lines, and VAT is taken as included. If the accounting system still comes out at another total (for example because of its own tax setup), the difference is shown next to the invoice.
- **Create invoices from won deals**: see [Won deals](#won-deals).
- **Bring payment status back**: open invoices are checked about once an hour and shown as Unpaid, Partly paid, Paid or Void.

| Provider | How to connect |
|---|---|
| Daftra | Your Daftra subdomain (the part before `.daftra.com`) and an API key from **Settings → API keys** |
| Qoyod | An API key from **Settings → API** in Qoyod |
| Xero | **Continue to Xero** and approve access to one organisation |
| QuickBooks Online | **Continue to QuickBooks** and approve access to one company |
| Foodics | **Continue to Foodics** and approve access. Foodics is a point-of-sale system: WABEK syncs customers and imports orders (checked every 10 minutes), and does not create invoices in Foodics |

### E-invoicing

WABEK does not run its own tax engine. Invoices are issued as e-invoices by your accounting system, through its own registration with the tax authority. Turn on **Issue as e-invoices** in the connection's **Settings** (Business plan) once e-invoicing is active in that system.

| Path | Through | What it needs |
|---|---|---|
| ZATCA (Saudi Arabia), phase 2 | Qoyod | E-invoicing activated in Qoyod (device onboarded with ZATCA). WABEK creates the invoice as approved, so Qoyod reports or clears it with ZATCA and adds the QR code |
| ZATCA (Saudi Arabia), phase 2 | Daftra | ZATCA e-invoicing activated in Daftra's settings. Daftra signs and reports each invoice WABEK creates |
| ETA (Egypt) | Daftra | Egyptian e-invoice integration activated in Daftra with your ETA credentials and item codes (GS1/EGS) on your products |
| ZATCA, ETA or e-Fatura (Türkiye) | Odoo | The matching Odoo localization module (`l10n_sa_edi`, `l10n_eg_edi_eta`, or a Turkish e-Fatura integrator module) installed and configured in Odoo. Set **Settings → Advanced → Create for won deals** to *Invoice* |

> **Note:** For Türkiye, e-Fatura and e-Arşiv are issued through a GİB-authorized integrator. Of the connectors above, only Odoo (with an integrator module) covers this today. Xero and QuickBooks do not issue e-invoices in Saudi Arabia, Egypt or Türkiye.

When the provider returns an e-invoice status (for example "reported" or "cleared"), WABEK shows it next to the invoice in **Synced data → Invoices**.

## CRM and ERP

Odoo and Zoho CRM connections (Business plan) offer:

- **Two-way contact sync**: WABEK contacts are sent to the CRM, and CRM contacts are brought into WABEK, every 10 minutes (or **Sync contacts now**). Contacts are matched by phone number, then email. A name that is already in the CRM is never replaced by the one in WABEK; WABEK only fills in what is missing there.
- **Won deals**: when a deal is won, WABEK can create a sale order (or, in Odoo, an invoice). Deals marked *Closed Won* in Zoho CRM are picked up too.

| Provider | How to connect |
|---|---|
| Odoo (Online, Odoo.sh or self-hosted on a public https address) | Your Odoo URL, database name, login email and an API key (**Preferences → Account security → New API key**) |
| Zoho CRM | Choose your Zoho data centre, then **Continue to Zoho** and approve access |

Zoho CRM can also be connected on the Starter plan for contact import only: see [Import contacts](#import-contacts). When your plan includes CRM connectors, click **Turn on sync** on that connection to start the two-way sync.

### Won deals

Set **When a deal is won** on a CRM or accounting connection's **Settings** tab. When a deal is won in WABEK (or reported through the API, see [CRM connectors API](/docs/api/integrations)), WABEK creates one sale order or invoice per connection. A deal is never processed twice for the same connection. An order or invoice needs a customer: a deal without a contact creates none, and the connection's **Activity** says so.

## Import contacts

**CRM → Import contacts** (Starter plan and above) brings contacts in from:

- **Excel (.xlsx) or CSV** files with a header row, up to 5 MB and 10,000 rows.
- **HubSpot**, with a private-app access token that has the `crm.objects.contacts.read` scope. The token is used for that import only and is not stored.
- **Zoho CRM**, after signing in to Zoho once.

The import runs in three steps:

1. **Map columns**: choose what each column holds (phone, full name, first and last name, email, tags, company, or a custom field: an existing one or a new one). Check the country code for numbers written without one.
2. **Check duplicates**: before anything is saved, WABEK shows how many rows are new contacts, already exist (same phone number), share an email with another contact, are repeated in the file, or are invalid. Numbers without a country code and numbers that Excel shortened (such as `9.66501E+11`) are invalid. A row whose email address is not valid is imported without it.
3. **Import**: choose what happens to contacts that already exist: *Fill in blanks* (default), *Overwrite*, or *Skip*. The rows are sent in parts; if the connection drops, click **Continue import** and saved contacts are not added twice.

New contacts count toward your plan's contact limit; rows over the limit are skipped and reported. The result lists every reason a row was left out, with the first rows it applies to.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The connection shows **Needs attention** | The provider rejected WABEK's keys (changed, revoked or expired). WABEK tries again every hour and still handles the orders the store sends. If the keys were changed, click **Connect again** on the **Overview** tab: settings, messages and synced data are kept |
| **The provider refused part of the last sync** | The keys work but lack a permission (scope). Add it at the provider; the rest keeps working meanwhile |
| No messages are sent for new orders | A WhatsApp number is connected; the message is turned on; the order has a phone number; for Trendyol, no messages are sent by design |
| Webhooks do not arrive (Shopify, Zid, ikas) | Click **Register webhooks again** on the **Overview** tab |
| An action fails with "This provider is not enabled on this WABEK server yet" | The provider's sign-in app is not configured for your WABEK server. Contact support |
