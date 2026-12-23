---
title: "Plans and limits"
description: "Every plan feature and limit in WABEK, how limits are counted, and what happens when you reach them or your plan or trial ends."
section: getting-started
order: 5
slug: getting-started/plans-limits
---

# Plans and limits

Prices and limits vary by plan. The live values for every plan are on the public **Pricing** page (`/pricing`), which reads the current plans directly, and your own plan is on the **Billing** page. This page lists **every** plan feature and limit and explains how they work — it does not repeat their values, because they can change.

## How to read a plan

Every plan is a set of switches and numbers:

- **Plan feature** (`allow_…`) — switches a feature on or off. When it is off, the feature's pages show an **Upgrade** screen, the mobile app hides its screens, and its API calls are refused.
- **Limit** (`max_…`) — how many you may have, or use per month. `-1` means unlimited. For a limit that comes with a plan feature, `0` means not included.
- Limits named *per month* count from the start of the calendar month and reset on the 1st.
- When a plan loses a feature, nothing you created is deleted: its settings stay saved and it starts working again when the feature comes back.

Plan features also combine with your team permissions: a member sees a feature only when the plan includes it **and** their role allows the section. See [Team and roles](/docs/guides/team-roles).

## Usage limits

| Limit | How it is counted | When reached |
|---|---|---|
| Monthly messages | Every outbound message from your account since the start of the calendar month (inbox, campaigns, API, automations) and every verification code sent through the API | Sending may be stopped until next month or until you upgrade; a stopped message is refused with code `plan_limit` |
| Monthly campaigns | Campaigns created since the start of the month | Creating a new campaign is refused with an upgrade message |
| WhatsApp numbers | Number of connected numbers | Connecting a new number is blocked; existing numbers are not affected |
| AI replies | AI assistant replies this month | Automatic replies stop until next month |
| Contacts | Contacts in your account | Creating or importing **new** contacts (dashboard, CSV, API) is refused with `403` `plan_limit`; contacts created by incoming messages are never blocked |
| Sub-accounts | Sub-accounts you created | Creating another sub-account is refused with `403` `sub_account_limit` (a plan with `0` and without the Sub-Accounts feature has none) |
| Team members | People on your team and open invitations, without the owner | Inviting another person is refused |
| Chatbot flows, quick replies, segments, tracked links | How many your account has | Creating another one is refused with `403` `PLAN_LIMIT` (chatbot flows: `plan_limit`); the ones you have keep working and can be edited |

> **Note:** A value of `-1` in a plan means unlimited. For AI replies specifically, `0` means the feature is not included in the plan.

## Features by plan

Some pages only appear if your plan includes them. The core switches:

| Feature | Controls |
|---|---|
| API Access | The **API Keys** and **Integrations** pages, and every request to `/api/v1/*` and `/api/gateway/whatsapp` made with an API key (`403` `plan_no_api` otherwise) |
| Chatbot | The chatbot builder |
| Automation | The **Flows** page |
| Analytics | The analytics page |
| White Label | White label |
| Sub-Accounts | Sub-accounts |
| Reseller | The reseller program |

If you open a page your plan does not include, an **Upgrade** screen is shown.

## Every plan feature and limit

The tables below list every plan feature and limit, grouped as on the **Pricing** page, with the guide that explains each area. Whether your plan includes a row, and its number, is shown on **Pricing** and **Billing**.

### Messaging and team

Guide: [Inbox and team](/docs/guides/inbox), [Campaigns](/docs/guides/campaigns), [Chatbot](/docs/guides/chatbot), [Sub-accounts](/docs/guides/sub-accounts)

| Feature | Plan feature | Limit |
|---|---|---|
| Messages per month | — | `max_messages_month` |
| Contacts | — | `max_contacts` |
| WhatsApp numbers | — | `max_instances` |
| Team members | — | `max_team_members` |
| Campaigns per month | — | `max_campaigns` |
| Segments | — | `max_segments` |
| Quick replies | — | `max_quick_replies` |
| Tracked short links | — | `max_links` |
| Chatbot builder | `allow_chatbot` | `max_chatbot_flows` (Chatbot flows) |
| AI assistant replies | `allow_ai` | `max_ai_replies` (AI replies per month) |
| Automation | `allow_automation` | — |
| Advanced analytics | `allow_analytics` | — |
| API access | `allow_api_access` | — |
| White label | `allow_white_label` | — |
| Sub-accounts | `allow_sub_accounts` | `max_sub_accounts` (Sub-accounts) |
| Reseller program | `allow_reseller` | — |

### CRM, customers and data

Guide: [Deals, pipelines and tasks](/docs/guides/crm-sales), [Contacts, segments and import](/docs/guides/contacts)

| Feature | Plan feature | Limit |
|---|---|---|
| CRM | `allow_crm` | `max_pipelines` (Pipelines) |
| Open deals | — | `max_open_deals` |
| CRM API and webhooks | `allow_crm_api` | — |
| Customers, tasks and notes | `allow_crm_customers` | — |
| Custom fields | — | `max_crm_custom_fields` |
| Saved views | — | `max_crm_saved_views` |
| Duplicate detection and merge | `allow_crm_dedupe` | — |
| Lead scoring | `allow_lead_scoring` | — |
| Contact import (CRM import tool) | `allow_contact_import` | — |
| Customer files | `allow_contact_files` | `max_file_storage_mb` (File storage (MB)) |

### Sales and commerce

Guide: [Selling on WhatsApp](/docs/guides/commerce), [Growth: quotes, loyalty, referrals and win-back](/docs/guides/growth)

| Feature | Plan feature | Limit |
|---|---|---|
| WhatsApp commerce | `allow_commerce` | `max_products` (Products) |
| Orders per month | — | `max_orders_month` |
| Price lists and discount approval | `allow_price_lists` | — |
| Quotes | `allow_quotes` | `max_quotes_month` (Quotes per month) |
| COD order confirmation | `allow_cod_confirm` | `max_cod_orders_month` (COD confirmations per month) |
| AI payment receipts | `allow_receipt_ai` | `max_receipt_scans_month` (Receipt scans per month) |

### Growth

Guide: [Growth: quotes, loyalty, referrals and win-back](/docs/guides/growth)

| Feature | Plan feature | Limit |
|---|---|---|
| Loyalty points and coupons | `allow_loyalty` | `max_coupons` (Active coupon codes) |
| Referral program | `allow_referrals` | — |
| Google review requests | `allow_review_requests` | — |
| Automatic campaigns | `allow_auto_campaigns` | — |
| Abandoned-cart recovery | `allow_cart_recovery` | `max_cart_reminders` (Reminders per cart (0–3)) |
| Ads attribution and ROI | `allow_ads_attribution` | — |
| Tracked WhatsApp links | `allow_wa_links` | `max_wa_links` (Tracked WhatsApp links) |

### Support desk

Guide: [Support desk: tickets, knowledge base and contracts](/docs/guides/support-desk)

| Feature | Plan feature | Limit |
|---|---|---|
| Support tickets | `allow_helpdesk` | — |
| Satisfaction surveys | `allow_csat` | — |
| Knowledge base | `allow_knowledge_base` | `max_kb_articles` (Knowledge base articles) |
| Contracts & e-signature | `allow_esign` | — |
| Warranties & maintenance | `allow_warranties` | — |

### Appointments

Guide: [Appointments, queue and events](/docs/guides/appointments)

| Feature | Plan feature | Limit |
|---|---|---|
| Appointments | `allow_appointments` | `max_booking_staff` (Bookable staff) |
| Deposits & paid tickets | `allow_booking_deposits` | — |
| Queue & tickets | `allow_queue` | `max_queue_lines` (Queues) |
| Events & QR tickets | `allow_events` | `max_events_month` (Events per month) |
| Google Calendar sync | `allow_google_calendar_sync` | — |

### Number health and sending quality

Guide: [Number health and safe sending](/docs/guides/number-health)

| Feature | Plan feature | Limit |
|---|---|---|
| Number health | `allow_number_health` | — |
| Warm-up plans | `allow_warmup` | `max_warmup_numbers` (Numbers on a warm-up plan) |
| Send rules | `allow_send_rules` | — |
| Template assistant | `allow_template_assistant` | `max_template_assists_month` (AI template drafts per month) |
| Messaging cost | `allow_messaging_cost` | — |
| Best send time | `allow_best_send_time` | — |
| A/B tests | `allow_ab_tests` | — |

### Onboarding and lead capture

Guide: [Quick setup and industry templates](/docs/guides/setup-and-templates), [Website lead capture and chat widget](/docs/guides/lead-capture), [WhatsApp Flows](/docs/guides/whatsapp-flows)

| Feature | Plan feature | Limit |
|---|---|---|
| Industry templates | `allow_industry_templates` | — |
| Website lead forms | `allow_lead_forms` | `max_lead_forms` (Active lead forms) |
| Floating WhatsApp button | `allow_wa_button` | — |
| Website chat widget | `allow_chat_widget` | — |
| WhatsApp Flows | `allow_wa_flows` | `max_wa_flows` (WhatsApp Flows) |

### Integrations

Guide: [CRM connectors: stores, shipping, accounting and CRM](/docs/integrations/connectors), [Zapier and Make apps](/docs/integrations/zapier-make), [Google Sheets sync](/docs/guides/google-sheets)

| Feature | Plan feature | Limit |
|---|---|---|
| Connected integrations | — | `max_integration_connections` |
| Store connectors | `allow_store_connectors` | — |
| Shipping connectors | `allow_shipping_connectors` | — |
| Accounting connectors | `allow_accounting_connectors` | — |
| E-invoicing | `allow_einvoicing` | — |
| External CRM sync | `allow_crm_connectors` | — |
| Zapier and Make | `allow_zapier_make` | — |
| Google Sheets sync | `allow_google_sheets` | `max_sheets_syncs` (Sheets syncs) |

### Reports

Guide: [Reports, dashboards and goals](/docs/guides/reports)

| Feature | Plan feature | Limit |
|---|---|---|
| Sales reports | `allow_sales_reports` | — |
| Advanced sales reports | `allow_advanced_reports` | — |
| Weekly report | `allow_weekly_report` | — |
| Morning brief | `allow_morning_brief` | — |
| Custom dashboards | `allow_custom_dashboards` | `max_dashboards` (Dashboards per account) |
| Sales goals & commissions | `allow_sales_goals` | — |
| BI connectors (Looker Studio, Power BI) | `allow_bi_connectors` | — |

### Channels

Guide: [Instagram, Messenger, Telegram, SMS and email in the inbox](/docs/guides/channels), [Email marketing](/docs/guides/email-marketing), [WhatsApp groups and Channels](/docs/guides/whatsapp-groups), [Google review monitoring](/docs/guides/google-reviews)

| Feature | Plan feature | Limit |
|---|---|---|
| Instagram, Messenger, Telegram, SMS and email inbox | `allow_omnichannel` | `max_channel_accounts` (Channel accounts) |
| Email marketing | `allow_email_marketing` | `max_email_sends_month` (Marketing emails / month) |
| WhatsApp groups | `allow_wa_groups` | — |
| WhatsApp Channels | `allow_wa_newsletters` | — |
| Google reviews monitoring | `allow_google_reviews` | — |

### AI

Guide: [AI sales agent and AI insights](/docs/guides/ai-agent)

| Feature | Plan feature | Limit |
|---|---|---|
| AI sales agent | `allow_ai_agent` | `max_ai_agent_actions_month` (Agent actions / month) |
| Conversation summaries | `allow_ai_summary` | `max_ai_summaries_month` (Summaries / month) |
| Automatic summaries | `allow_ai_auto_summary` | — |
| Chat → fields | `allow_ai_extraction` | `max_ai_extractions_month` (Field extractions / month) |
| Sentiment & buying intent | `allow_ai_sentiment` | `max_ai_sentiment_month` (Sentiment analyses / month) |
| Voice note transcription | `allow_ai_transcription` | `max_ai_transcriptions_month` (Voice notes / month) |
| Live translation | `allow_ai_translation` | `max_ai_translations_month` (Translated messages / month) |
| “Sounds like the owner” | `allow_ai_tone` | `max_ai_tone_builds_month` (Tone rebuilds / month) |
| Reply quality coaching | `allow_ai_coaching` | `max_ai_coaching_month` (Scored replies / month) |

### Automation

Guide: [Automation, assignment and team chat](/docs/guides/automation)

| Feature | Plan feature | Limit |
|---|---|---|
| Deal automation | `allow_deal_automation` | `max_automation_rules` (Automation rules) |
| Lead assignment | `allow_lead_assignment` | — |
| No-reply alerts | `allow_noreply_alerts` | — |
| Follow-up sequences | `allow_sequences` | `max_sequences` (Sequences) |
| Routing rules | `allow_routing_rules` | — |
| Shifts | `allow_shifts` | — |
| Team chat | `allow_team_chat` | — |

### Insights and B2B

Guide: [Companies, branches, custom objects and insights](/docs/guides/b2b-insights)

| Feature | Plan feature | Limit |
|---|---|---|
| Churn prediction and revenue forecast | `allow_churn_forecast` | — |
| RFM segments and customer lifetime value | `allow_rfm` | — |
| Product match from a customer photo | `allow_photo_reco` | `max_photo_reco_month` (Photos read per month) |
| Companies (B2B) | `allow_companies` | `max_companies` (Companies) |
| Branches and regions | `allow_branches` | `max_branches` (Branches) |
| Custom objects | `allow_custom_objects` | `max_custom_objects` (Custom object types) |

### Governance and security

Guide: [Governance, privacy and security](/docs/guides/governance)

| Feature | Plan feature | Limit |
|---|---|---|
| Record access | `allow_record_scopes` | — |
| Audit trail | `allow_audit_log` | — |
| Audit & consent export | `allow_audit_export` | — |
| Privacy & consent | `allow_privacy_center` | — |
| Login security | `allow_login_security` | — |
| Single sign-on | `allow_sso` | — |
| Backups & recycle bin | `allow_backups` | — |
| Retention policies | `allow_retention_policies` | — |
| Agency mode | `allow_agency_mode` | `max_linked_workspaces` (Client workspaces) |

### Delivery

Guide: [Own delivery](/docs/guides/delivery)

| Feature | Plan feature | Limit |
|---|---|---|
| Delivery management | `allow_delivery` | `max_couriers` (Active couriers) |

### Chrome extension and customer portal

Guide: [Chrome extension for WhatsApp Web](/docs/guides/chrome-extension), [Customer portal](/docs/guides/customer-portal)

| Feature | Plan feature | Limit |
|---|---|---|
| Chrome extension for WhatsApp Web | `allow_chrome_extension` | `max_extension_devices` (Paired browsers) |
| Customer portal | `allow_customer_portal` | — |

### Journeys, sandbox and landing pages

Guide: [Customer journeys](/docs/guides/journeys), [Test sandbox](/docs/guides/sandbox), [Landing pages and link-in-bio](/docs/guides/landing-pages)

| Feature | Plan feature | Limit |
|---|---|---|
| Customer journeys | `allow_journeys` | `max_journeys` (Active journeys) |
| Journey enrolments per month | — | `max_journey_enrolments_month` |
| Test sandbox | `allow_flow_sandbox` | `max_test_sends_day` (Test sends per day) |
| Landing pages & link-in-bio | `allow_landing_pages` | `max_landing_pages` (Landing pages) |

### Field team

Guide: [Field team](/docs/guides/field-team)

| Feature | Plan feature | Limit |
|---|---|---|
| Shop tablet (kiosk) mode | `allow_kiosk` | `max_kiosk_devices` (Paired tablets) |
| Warranty QR labels | `allow_warranty_labels` | `max_warranty_serials_month` (Label serials per month) |
| Digital business cards | `allow_business_cards` | `max_business_cards` (Business cards) |
| Customer map, routes and visits | `allow_field_map` | `max_geocodes_month` (Address look-ups per month) |
| Team challenges and rewards | `allow_team_challenges` | `max_active_challenges` (Running challenges) |

### Voice and video

Guide: [AI phone bot and personalised videos](/docs/guides/voice-video)

| Feature | Plan feature | Limit |
|---|---|---|
| AI phone bot | `allow_voice_bot` | `max_voice_numbers` (Phone numbers) |
| Bot minutes per month | — | `max_voice_minutes_month` |
| Personalised AI videos | `allow_ai_videos` | `max_ai_videos_month` (Videos per month) |

### Apps, academy and savings report

Guide: [Affiliates, apps marketplace, academy and trial](/docs/guides/platform-programmes)

| Feature | Plan feature | Limit |
|---|---|---|
| Apps marketplace | `allow_marketplace` | `max_marketplace_installs` (Installed add-ons) |
| Academy | `allow_academy` | — |
| “WABEK saved you” report | `allow_savings_widget` | — |

### Migration service

Guide: [Move your data to WABEK](/docs/guides/migration)

| Feature | Plan feature | Limit |
|---|---|---|
| Migration service | `allow_migration_service` | `max_migration_projects` (Open migration projects) |

> **Note:** Gift invitations (`allow_gift_invites`, `invite_credits`) are set by the platform when it issues gift codes; they are not a feature you switch on in the dashboard. See [Billing](/docs/guides/billing) to redeem a code.

## When a plan or trial ends

When a subscription or a free trial ends, **the account is not closed and nothing is deleted**. The Free plan's limits and features apply automatically until you renew:

- Features the Free plan does not include show the **Upgrade** screen; their settings stay saved.
- If you have more records than the Free plan allows (for example contacts, chatbot flows or quick replies), the oldest ones up to the limit stay editable and the newer ones become read-only. You can still delete them, and contacts can still be opted out or blocked.

When the platform offers a free trial of a full plan to new accounts, a banner counts down the days and reminder emails are sent before it ends. See [Affiliates, apps marketplace, academy and trial](/docs/guides/platform-programmes).

## Upgrading

Online card payments on the website are paused. To upgrade, use one of these:

- **Our support team:** open **Billing**, choose the cycle (monthly or yearly, when available) and click **Request this plan** on the plan you want. Our team guides you through paying by bank transfer, InstaPay, Vodafone Cash or another local method, then activates the plan.
- **The mobile app:** subscribe in **Account → Plans** in the iPhone app (App Store) or the Android app (Google Play), with a 3-day free trial for new subscribers.
- **Wix:** accounts installed from the Wix App Market upgrade through Wix.

See [Billing](/docs/guides/billing) for each way, managing your subscription and gift codes.

## API response when a limit is reached

```json
{
  "error": "Monthly message limit reached for your plan",
  "code": "plan_limit"
}
```

HTTP status: `403`. For monthly messages you get this answer only while the limit is being enforced; keep your code ready for it. See [Errors](/docs/api/errors).
