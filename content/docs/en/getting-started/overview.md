---
title: "Overview"
description: "What WABEK is, every area of the platform, and the core concepts you need before you start."
seo_title: "What is WABEK? Overview"
seo_description: "What WABEK is and what you can do with it: the shared WhatsApp inbox, campaigns, sales, orders, support and bookings, and the core concepts to know first."
section: getting-started
order: 1
slug: getting-started/overview
---

# Overview

WABEK is a WhatsApp-first customer platform. You connect one or more WhatsApp numbers (and, if you like, Instagram, Messenger, Telegram, SMS and email), then answer conversations with your team, run campaigns and automations, manage sales, orders, support and appointments in the built-in CRM, and connect your store or system through the API.

## Core concepts

| Concept | Meaning |
|---|---|
| **Number (instance)** | A WhatsApp number connected to your account. Each one has an `instance_id`, shown on the **WhatsApp** page of the dashboard. |
| **Connection type** | Either the official **Meta Cloud API**, or **WhatsApp Web** via a QR code. The type decides how messages are sent and which rules apply. See [Connect a WhatsApp number](/docs/getting-started/connect-number). |
| **Contact** | A customer saved by phone number, with an optional name, email and tags. |
| **Conversation** | The thread of messages between you and a contact on a given number, shown in the inbox. |
| **24-hour window** | A period that starts with the last message the customer sent to your number. Inside it you can send free text; outside it a Meta-approved template is required (Cloud API numbers). See [24-hour window and templates](/docs/getting-started/messaging-window). |
| **Template** | A message registered and approved in advance in Meta Business Manager, used to start conversations or send campaigns. |
| **API key** | A secret that connects your external systems to your account, sent in a request header. See [Authentication](/docs/api/authentication). |

## What can you do?

WABEK has grown from a shared WhatsApp inbox into a full customer platform. Each area below is a plan feature: what you see depends on your plan (live values on the **Pricing** page; see [Plans and limits](/docs/getting-started/plans-limits)) and, for team members, on their permissions (see [Team and roles](/docs/guides/team-roles)).

| Area | What it covers | Guides |
|---|---|---|
| **Inbox and messaging** | Shared team inbox, quick replies, campaigns, chatbot, AI assistant, tracked links | [Inbox](/docs/guides/inbox), [Campaigns](/docs/guides/campaigns), [Chatbot](/docs/guides/chatbot), [AI assistant](/docs/guides/ai-assistant) |
| **Channels** | Instagram, Messenger, Telegram, SMS and email in the same inbox; email marketing; WhatsApp groups and Channels; Google review monitoring | [Channels](/docs/guides/channels), [Email marketing](/docs/guides/email-marketing), [WhatsApp groups](/docs/guides/whatsapp-groups), [Google reviews](/docs/guides/google-reviews) |
| **CRM** | Deals, pipelines and stages, tasks and reminders, customer profiles, notes and mentions, custom fields, duplicates | [Deals, pipelines and tasks](/docs/guides/crm-sales), [Contacts](/docs/guides/contacts) |
| **Commerce** | Products, orders, payments, cash-on-delivery confirmation | [Selling on WhatsApp](/docs/guides/commerce) |
| **Support desk** | Tickets, knowledge base, satisfaction surveys, contracts and e-signature, warranties | [Support desk](/docs/guides/support-desk) |
| **Appointments** | Bookings, queue with QR, events and tickets | [Appointments](/docs/guides/appointments) |
| **Growth** | Quotes, loyalty and coupons, referrals, review requests, birthday / renewal / win-back campaigns, cart recovery | [Growth](/docs/guides/growth) |
| **Number health** | Quality and tier, warm-up, sending rules, spend budget, alerts, messaging costs | [Number health](/docs/guides/number-health) |
| **Automation** | Automation rules, lead assignment and routing, no-reply alerts, follow-up sequences, shifts, team chat | [Automation](/docs/guides/automation) |
| **Journeys** | Visual multi-channel journeys, test sandbox, landing pages and link-in-bio | [Journeys](/docs/guides/journeys), [Sandbox](/docs/guides/sandbox), [Landing pages](/docs/guides/landing-pages) |
| **Reports** | Sales reports, dashboards, goals and commissions, morning brief, weekly report, BI feeds | [Reports](/docs/guides/reports) |
| **Onboarding and lead capture** | Setup wizard, industry templates, website forms, WhatsApp button, chat widget, WhatsApp Flows | [Quick setup](/docs/guides/setup-and-templates), [Lead capture](/docs/guides/lead-capture), [WhatsApp Flows](/docs/guides/whatsapp-flows) |
| **AI** | AI sales agent, summaries, chat-to-fields, sentiment, transcription, translation, tone and coaching | [AI sales agent](/docs/guides/ai-agent) |
| **B2B and insights** | Companies, branches, custom objects; forecast, churn risk, RFM segments, photo product match, lead scoring | [Companies and insights](/docs/guides/b2b-insights) |
| **Governance** | Record and branch access, audit trail, privacy and data requests, login security and SSO, backups and recycle bin, agency workspaces | [Governance](/docs/guides/governance) |
| **Field and delivery** | Own couriers and routes, kiosk tablets, warranty QR labels, business cards, customer map and visits, team challenges | [Delivery](/docs/guides/delivery), [Field team](/docs/guides/field-team) |
| **Voice and video** | AI phone bot and personalised AI videos | [Voice and video](/docs/guides/voice-video) |
| **Customer-facing extras** | Chrome extension for WhatsApp Web, customer portal | [Chrome extension](/docs/guides/chrome-extension), [Customer portal](/docs/guides/customer-portal) |
| **Integrations and API** | WordPress/WooCommerce, WHMCS, Wix, Zapier and Make, store / shipping / accounting connectors, Google Sheets, the REST API and webhooks | [Integrations](/docs/integrations/wordpress), [API](/docs/api/authentication) |
| **Partners** | White label, sub-accounts, reseller program, affiliates, apps marketplace, academy, migration service | [White label](/docs/guides/white-label), [Reseller](/docs/guides/reseller), [Affiliates and marketplace](/docs/guides/platform-programmes), [Migration](/docs/guides/migration) |

The **WABEK mobile app** (iOS and Android) has the same areas, shown according to your plan and permissions. See [Mobile app](/docs/guides/mobile-app).

## Base URL

All API requests go to:

```
https://waabek.com
```

> **Note:** If you use a custom domain through [white label](/docs/guides/white-label), check your account's actual base URL on the **API Keys** page of the dashboard; the command examples there are built from the domain you opened the dashboard on.

## Next steps

1. [Create an account](/docs/getting-started/create-account).
2. [Connect a WhatsApp number](/docs/getting-started/connect-number).
3. Read [24-hour window and templates](/docs/getting-started/messaging-window) before you send anything.
