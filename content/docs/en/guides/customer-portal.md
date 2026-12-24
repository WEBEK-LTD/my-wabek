---
title: "Customer portal"
description: "Give your customers a branded page where they sign in with a WhatsApp code and see their orders, invoices, quotes, tickets, appointments, warranties, files and points."
section: guides
order: 15
slug: guides/customer-portal
---

# Customer portal

The customer portal is a page with your name, logo and colour at `https://waabek.com/portal/<your-link-name>`. Your customers sign in with their WhatsApp number and a 6-digit code that WABEK sends **from your own connected WhatsApp number**. After signing in, each customer sees only their own records.

> **Note:** The customer portal is available on plans that include it (Pro and Business). Open **CRM → Customer portal** in the dashboard.

## Set it up

1. Open **CRM → Customer portal**.
2. Under **Portal**, choose a **link name** (lower-case letters, numbers and dashes) and turn on **Portal is live**.
3. Under **Branding**, add your business name, a logo link (`https://…`), your brand colour, a welcome message and the default language. The preview shows what customers see.
4. Under **Sections**, choose what customers can see. A section only appears when it is also part of your plan (for example, quotes need the quotes feature).
5. Under **Sign-in**, choose which connected WhatsApp number sends the codes and how long customers stay signed in (1–90 days).
6. Add your WhatsApp number and email under **Contact details** so customers can reach you from the portal.
7. Click **Save changes**, then **Copy link** and share it — for example in your WhatsApp status, order messages or website.

## What customers see

| Section | What it shows |
|---|---|
| Orders | Their orders with items, status and payment status, and a **Pay now** button when an unexpired payment link exists |
| Invoices | Invoices from your connected accounting tool and receipts of paid payments |
| Quotes | Quotes you sent, with a link to view, accept or decline them |
| Support | Their tickets with your public replies; they can reply and open new requests. Internal notes, and the description your team wrote on a ticket, are never shown |
| Appointments | Upcoming and past bookings; **Reschedule or cancel** opens the booking page, which follows your cancellation rules |
| Warranties | Registered products and warranty end dates |
| Files | Only files you marked **Show in customer portal** in the customer's file library |
| Points | Their loyalty balance and recent points activity |
| Profile | Name, email, and whether they want offers and news on WhatsApp |

## Who can sign in

Only numbers saved in your contacts can sign in. The answer to "send me a code" is the same whether or not the number is your customer, so the portal never reveals who your customers are.

Sign-in protection:

- 1 code per number per minute, and 3 every 15 minutes
- 10 code requests per device every 15 minutes
- 5 wrong codes lock the number for 30 minutes
- codes expire after 10 minutes and work once

Sign-in codes are sent from your number like the [OTP API](/docs/api/send-otp) codes and count toward your plan's monthly messages. A customer who turned off offers and news can still sign in.

The customer page never says that a code could not be sent. If codes fail, **CRM → Customer portal** shows a warning with the reason, and the **Activity** tab lists each case. The warning goes away when a customer signs in again. Codes from an official (Cloud API) number need an approved authentication template.

## Share a file in the portal

Open the customer's page, go to **Files**, open the file's menu and choose **Show in customer portal**. Choose **Hide from customer portal** to remove it.

## Consent

When a customer turns off **Offers and news on WhatsApp** in their profile, they are marked as opted out of marketing, exactly as if they had replied STOP. Order, booking and support messages are not affected.

## Activity and signing customers out

The **Activity** tab lists sign-ins, ticket replies, profile and consent changes, and file downloads. Under **Signed-in customers** you can sign any customer out of the portal.

## Custom domain

You can save the domain you want to use (for example `portal.yourshop.com`) under **Custom domain (notes)**. Custom domains are connected by the WABEK team: create a CNAME record pointing to the address shown, then contact support.

## Team access

Team members need the **Customer portal and Chrome extension** section in **Settings → Team** to view (or edit) the portal settings.

API: [Customer portal API](/docs/api/portal).
