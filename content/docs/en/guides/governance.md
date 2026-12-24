---
title: "Governance, privacy and security"
description: "Record access per team member, audit trail, consent log and data requests (PDPL / KVKK), login security and SSO, backups, recycle bin, retention and agency workspaces."
section: guides
order: 15
slug: guides/governance
---

# Governance, privacy and security

Everything on this page is **off by default**. Until you turn a setting on, sign-in, sessions, API keys, the mobile app and your team work exactly as before.

| Feature | Where | Plan |
|---|---|---|
| Record access (per member / team) | CRM → Record access | Pro, Business |
| Audit trail | CRM → Audit trail | Starter, Pro, Business (CSV export: Business) |
| Consent log and data requests | CRM → Privacy & consent | Starter, Pro, Business (CSV export: Business) |
| Your own sessions | Settings → Login security | All plans |
| Enforce 2FA, IP allow-list, team sessions | Settings → Login security | Business |
| Single sign-on (OIDC) | Settings → Login security → Single sign-on | Business |
| Backups and recycle bin | Settings → Backups & retention | Business |
| Retention policies | Settings → Backups & retention → Retention | Business |
| Agency workspaces | Settings → Workspaces | Business (to manage clients; any plan can give an agency access) |

## Record access

By default every team member sees every deal, customer, task, ticket and order. Turn on **Limit what team members see** and choose, per role or per person:

- **All records** — as today.
- **Their teams' records** — records owned, assigned to or created by anyone in a team they belong to or lead.
- **Only their own** — records they own, are assigned to or created.

The account owner and team admins always see everything. The rule applies to lists, record pages, the mobile app and the public API. An API key created by a team member follows that member's access; keys created by the owner see everything. A record outside someone's access answers `404 not_found`, as if it did not exist.

What this means day to day:

- **Lists, counts, exports, reports and bulk actions** cover only the customers the person may see. "Select all" selects those, not the whole account.
- **Customers they add or import** become theirs (and get their branch), so they stay in their own list.
- **Writing to a hidden customer** is refused with `400 customer_not_open`. Numbers that are not in your customers yet can be written to.
- **Campaigns** go only to the customers the person who chose the audience may see. Starting somebody else's campaign that also goes to other customers is refused with `403 audience_not_open`.
- **Shared by the whole team**, whatever the setting: company names, products, team and courier names, knowledge articles, automation rules and today's tickets of a queue.

## Audit trail

Records who changed what and when — deals, customers, tasks, tickets, team permissions, security and privacy settings, exports, deletions, restores and workspace switches — with the values before and after (passwords, keys and tokens are never stored). It also covers orders, API keys, invitations and team changes, installed apps, and what customers do in the customer portal. Filter by record type, action, person (also people who left) and date; days follow the account's time zone. Business plans can export the trail as CSV: up to 100,000 rows per file, newest first. For older ones, choose a date range.

## Consent log and data requests

Every opt-in and opt-out is logged with its time, channel, source, purpose, the text the customer saw and the law that applies (Saudi PDPL, Turkish KVKK, Egypt PDPL, EU GDPR):

- **STOP / START** replies on WhatsApp, the opt-out switch on a contact and the API's opt-out calls are recorded automatically.
- **Record consent** adds consent captured elsewhere (a signed form, a phone call, a shop visit). **Withdrawn** for marketing also unsubscribes the customer: campaigns, journeys and marketing emails stop. **Granted** subscribes them again if the withdrawal was recorded here or through the API; a customer who unsubscribed with STOP writes START.
- Your website can record consent with [the Governance API](/docs/api/governance).

The log is append-only: a withdrawal is a new entry, so the history stays complete. Changes customers make themselves in the customer portal are logged with the source **Customer portal**. If you enter a **Privacy contact email** under Settings, customers see it in the portal, next to their message settings.

**Data requests** (Privacy & consent → Data requests): find the customer, then

- **Export all data** — a `.zip` with the contact and every record about them: messages, files list, calls, deals, quotes, tickets, orders, deliveries, appointments, forms, campaigns, consent and more (access / portability request).
- **Anonymise** — removes the name, phone, email, message texts, files and notes everywhere; the records stay for your reports.
- **Erase** — deletes the contact with their conversations, messages, files, notes and tasks; deals, tickets, orders, invoices and other business records stay without personal data.

Erase and anonymise need the owner or a team admin and a confirmation: the last 4 digits of the phone number, or the name for a customer without one (Instagram, Messenger, Telegram, email). They cannot be undone. The result lists what was deleted and what was cleaned; if something could not be removed, press **Continue** to finish. Amounts, the dated consent log with a masked number, blocked numbers and the email unsubscribe list stay, as do backups made earlier and copies in connected services. Every request is logged.

## Login security

- **Sessions** — see every device signed in to your login and sign any of them out. A phone you sign out here also stops getting notifications. The owner also sees and ends team members' sessions (Business).
- **Require two-step verification for team members** — members who have not turned it on get a code by WhatsApp or email when they sign in on a new device.
- **IP allow-list** — only allow sign-ins and dashboard use from your offices or VPN (single addresses or ranges such as `203.0.113.0/24`). An empty list allows everyone. You cannot save a list that would block yourself. The owner can always sign in unless you turn that off; if the owner is locked out anyway, **Blocked by your IP allow-list?** on the sign-in page emails the owner a 30-minute link that turns the list off. API keys are only covered when you tick **Also apply to API keys**.

### Single sign-on (OpenID Connect)

Team members sign in with their company account. They must be invited to your team first — SSO never creates accounts.

1. Register an app at your provider with the redirect URI shown on the page (`https://waabek.com/api/auth/sso/callback`).
   - **Google Workspace:** Google Cloud console → APIs & Services → Credentials → *OAuth client ID* (Web application). Only accounts of your Workspace domain are accepted.
   - **Microsoft Entra ID:** Entra admin center → App registrations → *New registration* → Web redirect URI; then *Certificates & secrets* → new client secret. Enter your directory (tenant) ID or domain.
   - **Other providers:** any OpenID Connect issuer (Okta, Auth0, Keycloak…) — enter its issuer URL.
2. Enter the client ID, client secret (stored encrypted) and your email domains, then **Test connection**.
3. Turn on **Allow sign-in with SSO**. Optionally **Require SSO for team members**: members can then no longer use a password, Google or a magic link. The owner always can, so you cannot lock yourself out.

Only the account owner can enter or change the provider, client ID, client secret and domains, from their own workspace. Team admins can see these settings (never the secret), test the connection and turn SSO on or off. The owner gets an email whenever the provider settings change.

On the sign-in page people choose **Sign in with SSO** and enter their work email. SAML is not available yet; Google Workspace and Microsoft Entra ID both support OpenID Connect.

## Backups, recycle bin and retention

- **Backups** — a `.zip` (JSON or CSV per table) of your customers, deals, tasks, notes, tickets, orders, appointments, quick replies, consent records and messages, up to 20,000 records of each type. If something did not fit or could not be read, the backup shows **Incomplete** and names it. Make one now or schedule daily / weekly backups and keep the latest 1–30. Files are private and downloaded through short-lived links.
- **Recycle bin** — deleted deals, customers, tasks and tickets can be restored for 1–90 days (30 by default), with their timeline. A customer comes back with their chats, notes, files, tasks, deals and tickets; sequences that were running stay stopped, and the customer signs in to the portal again. A restored record comes back as it was: automations and journeys do not treat it as new. If a deal's stage no longer exists, the deal returns to the first stage of its pipeline, or of your default pipeline, and the page tells you where.
- **Retention** — automatically delete messages, customer files or audit events older than a number of days. Never on by default: preview what would be deleted, then type `DELETE` to confirm. Changing the number of days of an active rule needs the same preview and confirmation. Runs once a day.

## Agency workspaces

One login can manage several client accounts. Each workspace stays a separate account with its own data, WhatsApp numbers, plan and billing.

1. The agency (Business plan) opens **Settings → Workspaces → Invite a client** and enters the client's account email.
2. The client opens the link (or **Invitations for you** on the same page), chooses what the agency may do — full access, day-to-day work (chats, contacts, deals, tasks and tickets) or view only — and accepts. An invitation is valid for 14 days; expired ones do not count towards your plan.
3. The agency switches into the client's workspace from the top bar. Inside it they work like a team member with that access; billing and the team stay the client's.

Every switch is in both audit trails. The client can change the access level or remove it at any time, which ends the agency's sessions there. Removing the agency or giving it less access also revokes the API keys it created in the workspace. If the client requires two-step verification or uses an IP allow-list, those rules apply to the agency too.
