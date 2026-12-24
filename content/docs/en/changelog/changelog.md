---
title: "Changelog"
description: "User- and developer-visible changes in each WABEK release."
seo_description: "What changed in WABEK, release by release: new features, behaviour changes to know about, security improvements, and updates to the API, plugins and addons."
section: changelog
order: 1
slug: changelog/changelog
---

# Changelog

## December 2026

This release brings the CRM roadmap's waves B, C and D to every account, according to plan. Each feature below is a plan feature: see [Plans and limits](/docs/getting-started/plans-limits) for the full list and the **Pricing** page for what each plan includes.

### Behaviour changes in this update

- **SMS opt-out.** Customers who reply **STOP** to an SMS (any supported language) are opted out, the change is written to the consent log, and one confirmation SMS is sent back. **START** opts them back in; an SMS START never starts WhatsApp opt-in flows. Marketing SMS from journeys carry a "Reply STOP to opt out" line. See [Consent and opt-out](/docs/security/consent-opt-out).
- **Legacy team members lose the governance view.** Agents created before per-section permissions existed no longer see the audit trail, consent log or data requests until the owner grants the **Governance** section. See [Team and roles](/docs/guides/team-roles).
- **The WhatsApp spend budget counts WhatsApp only.** It no longer holds back SMS or email journey steps. Inside journeys, frequency caps and quiet hours still apply to every channel. See [Number health and safe sending](/docs/guides/number-health).
- **Record and branch access reach more lists.** Members limited to their own, their team's or their branch's records now see only those in the inbox, contacts, appointments, quotes, tickets and pipeline counts. Restricted members still see the unassigned inbox queue. See [Governance](/docs/guides/governance).
- **Migration service priced by data size.** On monthly plans the price depends on the number of records (under 1,000 / 1,000–10,000 / 10,000–50,000); larger projects always get a custom quote. It stays free on annual plans. See [Move your data to WABEK](/docs/guides/migration).
- **AI reviews pick up every new reply.** A chat is reviewed again whenever you or a team member replies in it, on any channel. **Review new chats** reviews the waiting ones at once instead of after the quiet period, and team members can open **Team** to see their own performance, reviews and your notes. See [Team and roles](/docs/guides/team-roles).
- **Instagram messages from journeys follow the 24-hour rule.** They are sent only within 24 hours of the customer's last message. See [Journeys](/docs/guides/journeys).
- **One mobile app for everyone.** The mobile app ships as the single WABEK app for every account.

### New

**Sales and CRM**
- Deals, pipelines and stages, tasks and reminders, customer profiles, notes and @mentions, custom fields and duplicate merge, documented in one guide. See [Deals, pipelines and tasks](/docs/guides/crm-sales).
- Automation rules on deals, contacts and tasks; lead assignment (round-robin or by load); routing rules with inbox priority; no-reply alerts with escalation; follow-up sequences; shifts, availability and team chat. See [Automation](/docs/guides/automation).
- Companies, branches and regions with branch scopes, custom objects; customer insights: revenue forecast, churn risk, RFM segments and customer value, photo product match, no-show risk. See [Companies, branches, custom objects and insights](/docs/guides/b2b-insights).
- Sales reports, custom dashboards, goals, leaderboard and commissions, the morning brief, the weekly report and BI feeds. See [Reports](/docs/guides/reports).

**Support, growth and sending**
- Support desk: tickets with SLA targets, CSAT and NPS surveys, knowledge base, contracts with e-signature, warranties and maintenance plans, customer files. See [Support desk](/docs/guides/support-desk).
- Growth: quotes, loyalty points and coupons, referrals, Google review requests, birthday / renewal / win-back campaigns, abandoned-cart reminders. See [Growth](/docs/guides/growth).
- Number health, warm-up plans, send rules (quiet hours, Ramadan mode), messaging costs and budget, template assistant, best send time and A/B tests. See [Number health and safe sending](/docs/guides/number-health).

**Channels and AI**
- Instagram, Messenger, Telegram, SMS and email in the shared inbox, with chatbot, AI replies and the AI agent available per channel; email replies are threaded and can carry attachments. See [Channels](/docs/guides/channels) and [Channels API](/docs/api/channels).
- Email marketing, WhatsApp groups and Channels, Google review monitoring, Zapier and Make, Google Sheets sync. See [Email marketing](/docs/guides/email-marketing), [WhatsApp groups](/docs/guides/whatsapp-groups), [Google reviews](/docs/guides/google-reviews), [Google Sheets](/docs/guides/google-sheets).
- AI sales agent, conversation summaries, chat-to-fields, sentiment and buying intent, voice-note transcription, live translation, "sounds like you" tone and reply coaching. See [AI sales agent and AI insights](/docs/guides/ai-agent).

**Onboarding, journeys and channels to customers**
- Setup wizard and industry templates; website lead forms, WhatsApp button, chat widget and WhatsApp Flows. See [Quick setup](/docs/guides/setup-and-templates), [Lead capture](/docs/guides/lead-capture), [WhatsApp Flows](/docs/guides/whatsapp-flows).
- Visual customer journeys across WhatsApp, SMS, email and Instagram, with an AI step, email open and click tracking per step, a test sandbox, and landing pages / link-in-bio. See [Journeys](/docs/guides/journeys), [Sandbox](/docs/guides/sandbox), [Landing pages](/docs/guides/landing-pages).
- Chrome extension for WhatsApp Web and the customer portal. See [Chrome extension](/docs/guides/chrome-extension) and [Customer portal](/docs/guides/customer-portal).

**Operations**
- Governance: record access, audit trail, privacy centre and data requests, login security and SSO, backups and recycle bin, retention policies, agency workspaces. See [Governance](/docs/guides/governance).
- Own delivery with couriers, routes, proof of delivery and cash reconciliation; a cancelled order now cancels its open delivery job. See [Own delivery](/docs/guides/delivery).
- Field team: kiosk tablets, warranty QR labels, digital business cards, customer map and visits, team challenges. See [Field team](/docs/guides/field-team).
- AI phone bot and personalised AI videos. See [Voice and video](/docs/guides/voice-video).
- "We migrate you" service and importers. See [Move your data to WABEK](/docs/guides/migration).

**Platform programmes**
- Affiliate program, apps marketplace with per-install scoped keys, academy with courses and certificates, the "WABEK saved you" card, and a free trial of a full plan when the platform offers it. See [Affiliates, apps marketplace, academy and trial](/docs/guides/platform-programmes).

**Mobile app 1.1.0**
- Every web feature above now has a screen in the WABEK app, shown only when your plan includes it and your team permissions allow the section. Notifications for reports, journeys, the morning brief, the weekly report, reviews and calls open the matching screen.

**Appointments**
- **Appointments** (plans with Appointments): services, staff working hours and time off, a day / week / month calendar, a public booking page, booking inside WhatsApp, confirmations and reminders (reply 1 / 2 / 3), deposits through your own Stripe account, a waitlist that offers freed times on WhatsApp, no-show risk with protection, and two-way Google Calendar sync per staff member. See [Appointments, queue and events](/docs/guides/appointments).
- **Queue with QR**: customers scan, get a number and follow their turn on WhatsApp; staff call the next ticket from the dashboard.
- **Events and QR tickets**: event page, free or paid registration, ticket QR on WhatsApp, check-in by scanning and an attendance report.
- **Appointments API**: `/api/v1/appointments` to list services and free times, book, move and cancel. See [Appointments API](/docs/api/appointments).

### Changed

- [Overview](/docs/getting-started/overview) now describes the whole platform, and [Plans and limits](/docs/getting-started/plans-limits) lists every plan feature and limit.
- Customer replies to a ticket from the portal notify the account owner and the assignee (bell, email and mobile push).
- Marketing email sent by the API and by journeys share one monthly allowance without counting a send twice.

## November 2026

### Behaviour changes in this update

- **API access follows the plan.** `/api/v1/*` and `/api/gateway/whatsapp` require a plan with API access; otherwise `403` `plan_no_api`.
- **API key permissions are enforced:** `send`, `contacts:read`, `contacts:write`, `otp`. Existing keys keep full access. See [API key security](/docs/security/api-keys).
- **Team roles are enforced on the server.** Viewers are read-only; agents can work in the inbox, contacts and quick replies only. See [Team and roles](/docs/guides/team-roles).
- **No substitute template outside the 24-hour window.** Plain-text sends (Trigger, Gateway, Wix, WHMCS webhook, automations) to a Cloud API recipient outside the window now fail with `outside_window` instead of delivering an unrelated generic template.
- **Rate limits per API key** (100 per minute), shared across servers, with a `Retry-After` header on `429`.
- **Plan limits** for contacts (`max_contacts`) and sub-accounts (`max_sub_accounts`) are applied when creating or importing.

### New

- Outgoing webhooks for every listed event, signed with `X-WABEK-Signature` and retried on failure. See [Outgoing webhooks](/docs/api/outgoing-webhooks).
- STOP / START keywords (Arabic and English) handled automatically. See [Consent and opt-out](/docs/security/consent-opt-out).
- Campaigns send to the selected segment, keep the template's real language (Arabic templates work), and map template variables per contact.
- Opt-in automations and First Message chatbot flows now trigger as described.
- The WHMCS webhook sends Arabic or English texts (`lang`) and reports failed sends.

### New design

- A new look for the website and dashboard, with an updated visual identity and logo.
- Completely new documentation in Arabic and English that reflects how the platform actually behaves.

### API keys in headers

- The supported way to send an API key is now a header: `X-API-Key: <key>` or `Authorization: Bearer <key>`.
- Sending the key in the URL (`?api_key=` or `?key=`) or in the request body is **deprecated**. It still works for now for existing installs and may be disabled later. See [Authentication](/docs/api/authentication).
- Named keys are stored hashed and are shown only once, when created.
- The account's default key is no longer loaded into the browser automatically, and is shown to the account owner only on request.

**What you need to do:** if you have an integration that puts the key in the URL (such as older WHMCS, Digits or Wix Automations setups), move it to the header.

### Security improvements

- Hardened sign-in, sessions and team invitations; invitations now expire after 7 days.
- Stronger isolation of each account's data from other accounts.
- Rate limits on API and sign-in endpoints.
- Source verification for incoming notifications from Meta and Wix.
- Safer outgoing webhook URLs: only public `https://` URLs are accepted.
- Monthly message limit, opt-out and block checks before sending from the main channels.

### WordPress plugin and WHMCS addon

- The WordPress/WooCommerce plugin and the WHMCS addon have been rewritten from scratch and send the key in a header.
- Simpler setup: paste the key, test the connection, choose the number, enable events, and customize message texts with merge fields.
- Download from **Integrations → Modules**. See [WordPress](/docs/integrations/wordpress) and [WHMCS](/docs/integrations/whmcs).

### Messages outside the 24-hour window

- `POST /api/v1/send` no longer sends the generic notification template outside the window; it sends the template you specify (or the default marketing template with your message text), or returns `422` with a clear explanation of the failure. See [24-hour window](/docs/getting-started/messaging-window).
- On Cloud API numbers, verification codes are always sent through an Authentication template.
