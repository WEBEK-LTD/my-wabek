---
title: "Mobile app"
description: "Install the WABEK app for iPhone and Android, sign in, link a number with a code, and use the CRM hub, notifications and the Face ID / fingerprint lock."
section: guides
order: 21
slug: guides/mobile-app
---

# Mobile app

The WABEK app for iPhone and Android uses the same account as the web dashboard. Your chats, contacts and CRM data are the same everywhere: a change made in the app shows on the web, and the other way round.

The app is in English and Arabic. You choose the language in the app; notifications follow it.

## Install

1. Open the **App Store** (iPhone) or **Google Play** (Android).
2. Search for **WABEK** (publisher: WEBEK LTD) and install it.
3. Open the app and allow notifications when it asks, so you hear about new messages and disconnected numbers.

The app needs a WABEK account. You can sign in with an existing account or create one in the app.

## Sign in

1. Tap **Sign in** and enter the email and password of your WABEK account.
2. If two-step verification is on for your account (for every sign-in, or only on a new device), WABEK sends a code by WhatsApp, or by email when WhatsApp is not available or you have not confirmed your number yet. Type it on the **Verify** screen. If the WhatsApp code does not reach you, tap **Send the code by email**.
3. If your email is not verified yet, the app asks for the code that was emailed to you when you signed up.

Other screens on the welcome page:

- **Create account:** register a new account from the phone.
- **Forgot password:** get a reset code and choose a new password.

Team members sign in with their own login. They see only what their role allows (see [Plan and permissions](#plan-and-permissions) below).

> **Note:** Single sign-on (SSO) is not available in the app. If your company signs in with SSO, use the web dashboard. The app's **Sign-in sessions** screen still lists SSO sessions, and you can sign them out from there.

## Link a WhatsApp number with a code

You can connect a number from the **Numbers** tab → **Add number**. There are three ways:

| Method | How it works |
|---|---|
| **Pairing code** | Enter the number. The app shows an 8-character code for 60 seconds. On the phone that has the number, open WhatsApp → **Settings → Linked devices → Link a device → Link with phone number instead**, and type the code. The app turns green as soon as the number is linked. |
| **QR code** | The app shows a QR code. Scan it from WhatsApp → **Linked devices** on another phone. |
| **Official Cloud API** | Enter the phone number ID, the WhatsApp Business account ID (optional) and an access token from Meta. If the webhook cannot be subscribed automatically, the app tells you to finish it on the web. |

When a number disconnects, the **Home** screen shows a banner. Tap it to get a new pairing code for that number. See [Connect a WhatsApp number](/docs/getting-started/connect-number) for the difference between the connection types.

## The main tabs

| Tab | What you do there |
|---|---|
| **Home** | Today's messages at a glance, chats waiting for a reply, alerts for disconnected numbers, and the entry to the **CRM** hub. |
| **Chats** | The team inbox: every conversation from every number and channel. Filter by status, assign a chat to yourself, resolve or reopen it, mark spam, block a contact. In a chat you can send text, photos, videos and documents, approved templates (Cloud API numbers, outside the 24-hour window), and quick replies. AI tools can suggest a reply, transcribe voice notes and translate messages (by plan). |
| **Tasks** | Your follow-ups and reminders, with due dates. |
| **Analytics** | Messages sent, delivered and read, delivery and read rates, AI replies compared with team replies, campaign results and link clicks. You can export a report. |
| **Numbers** | Your connected numbers and their status; add or reconnect a number. |
| **Account** | Profile, plan, notifications, security, the app lock, support tickets and sign-out. |

Open a contact from a chat to see their profile, notes, deals, tasks and lead score. From there you can add a task, enrol the contact in a sequence or add them to a journey.

## The CRM hub

Tap **CRM** on the Home screen (or in **Account**). The hub shows one card per area, each with a live count where it makes sense (open deals, tickets, today's appointments…).

| Area | Cards and what they do in the app |
|---|---|
| **Sales** | **Deals** (pipeline, stages, won and lost) · **Tasks** · **Sales reports** (KPIs, funnel, revenue, leaderboard; custom dashboards and goals are read-only here) · **My day** (morning brief, weekly report and your commission). |
| **Commerce** | **Orders** (status, payment links, delivery) · **COD confirmations** (confirm or cancel cash-on-delivery orders before shipping). |
| **Support desk** | **Tickets** (customer requests and SLAs) · **Satisfaction** (CSAT scores and comments). |
| **Appointments** | The day's bookings: confirm them and check customers in. |
| **Inbox tools** | **Team chat** (channels, direct messages, mentions) · **AI replies to review** (approve, edit or reject before they are sent) · **Groups & Channels** (WhatsApp groups and Channel updates). |
| **Automation** | **Automation** (switch deal rules on or off, see their run log, assignment, routing and no-reply alerts) · **Sequences** (follow-up stats and enrolments; stop an enrolment). |
| **Customer insights** | Next-month forecast, at-risk customers, segments, no-shows and photo-match suggestions. |
| **B2B** | **Companies** · **Branches** · **Custom records** (your own record types). |
| **Journeys** | **Journeys** (status, totals, a read-only map; pause or resume) · **Landing pages** (pages and link-in-bio with stats). |
| **Growth** | **Quotes** (create, send and track) · **Loyalty** · **Referrals** · **Automatic campaigns** · **Email marketing** (test, send and follow results) · **Google reviews** (reply and get alerts) · **Lead capture** (form submissions and chats) · **WhatsApp links** (tracked links and ad results). |
| **Platform** | **Customer portal** (settings, link and activity) · **Apps** (installed marketplace apps) · **Academy** (courses, quizzes, certificate) · **Affiliate program** (account owners only) · **Migration service** (request a migration and follow it). |
| **Voice and video** | **AI phone bot** (call log, recordings, summaries) · **AI videos** (personal video campaigns and their results). |
| **Number health** | Quality, messaging tier, warm-up and budget, with alerts. |
| **Field team** | **Visits** (today's route, GPS check-in, notes and photos) · **Challenges** · **My business card** (QR, share, stats) · **Warranty scan** (scan a label and register it) · **Kiosk tablets** (status and pairing codes). |
| **Governance** | **Audit trail** · **Privacy** (consent log and data requests) · **Backups** and **Recycle bin** (owner and team admins) · **Sign-in sessions** · **Workspaces** (switch between client workspaces in agency mode). |
| **Setup** | **Setup wizard** (owner and team admins) · **Industry templates** (preview and apply) · **Plans & billing**. |

See each area's guide for the full feature on the web, for example [Commerce](/docs/guides/commerce), [Appointments](/docs/guides/appointments), [Field team](/docs/guides/field-team) or [Reports](/docs/guides/reports).

## Plan and permissions

The app shows only what you can use:

- **By plan:** a card or menu entry appears only when your plan includes that feature, using the same plan flags as the web dashboard. Compare plans on the [Pricing](/pricing) page or in **Account → Plans & billing**.
- **By team permission:** a team member sees a card only when their role gives them at least view access to that section. Account owners and team admins see everything their plan includes. The affiliate program is for account owners only. See [Team roles](/docs/guides/team-roles).

If your plan or role changes while a screen is open, the screen says **Not in your plan** or **No access** instead of showing data. The server checks every action too, so the app never lets you do more than the web would.

**Account → Plans** lets you subscribe in the app: through the App Store on iPhone and through Google Play Billing on Android, with a 3-day free trial for new subscribers. A subscription bought in the app is managed or cancelled in your iPhone's subscription settings or in Google Play (**Payments & subscriptions → Subscriptions**); **Restore purchases** brings it back on a new phone. While a plan from another source is active (the other store, our support team, Wix or a website card subscription), the app does not let you subscribe. See [Billing](/docs/guides/billing).

## Notifications

When you allow notifications, the app registers the phone with your account. In **Account → Notifications** you can switch three groups on or off: **messages**, **numbers** and **campaigns**. If notifications are off for WABEK in the phone's settings, the app shows a link to turn them back on.

Tapping a notification opens the matching screen:

| Notification | Opens |
|---|---|
| New message, conversation assigned to you, a customer waiting for a reply, AI handed a chat to your team | That chat |
| AI reply waiting for review | **AI replies to review** |
| Team chat message | That team chat channel |
| Number disconnected or connected, number health alert | **Numbers** |
| Campaign finished | **Analytics** |
| Task reminder or task assigned to you | **Tasks** |
| Someone mentioned you | The contact |
| Automation notification | The deal, the contact, or **Tasks** |
| Morning brief / weekly report | **My day** / the weekly report |
| Customer replied on a ticket in the portal | That ticket |
| Support team replied to your ticket | Your support ticket |
| New or negative Google review | **Google reviews** |
| New delivery stops (couriers) | **My deliveries** |
| Failed delivery | The CRM hub |
| Team challenge update | **Challenges** |

Team members receive a notification only when their role can see that section, and personal notifications (morning brief, weekly report, your tasks) go only to you.

## Face ID and fingerprint lock

In **Account → Security**, turn on **Lock app with Face ID** (or **fingerprint**, depending on the phone). When it is on, the app asks for Face ID or your fingerprint when it opens, and again when you come back after more than a minute in the background.

The phone must have Face ID or a fingerprint set up first; otherwise the app asks you to set one up. If you later remove it from the phone, the app opens without the lock.

Also in **Security**: change password, two-step verification, sign-in sessions (sign out one or all others) and signed-in devices. A phone you sign out this way, or by changing your password, also stops getting notifications.

## Offline

The app needs an internet connection for chats, the CRM and reports.

The exception is **field visits**. The app keeps today's visits and customer cards on the phone, so you can open them, check in and out, add notes and take photos with no signal. Changes are queued and sent when the connection comes back (the screen shows how many are waiting). If someone in the office changed the same visit, both changes are merged.

## What stays on the web

The app is made for following up and acting quickly. These are set up on the web dashboard:

- **Creating and editing rules:** deal automation rules, assignment and routing rules. In the app you can switch rules on or off and see their run log.
- **Sequences:** building and editing them. In the app you can enrol a contact, follow the stats and stop an enrolment.
- **Journeys and landing pages:** building and editing. In the app you can pause or resume a journey, add a contact and see results.
- **The email editor:** designing emails. In the app you can test, send and follow a campaign.
- **Marketplace installs:** installing new apps. The app shows installed apps and can uninstall them.
- **SSO sign-in:** see [Sign in](#sign-in).
- **Other settings:** custom dashboards and goals, lead forms, quick replies, the chatbot, campaigns, the AI phone bot's voice and script, business card details, customer portal branding and kiosk tablets are created or edited on the web.

Numbers are the exception: you can connect a number in the app with a pairing code, a QR code or the Cloud API. Finishing a Cloud API webhook that could not be subscribed is done on the web.

## Delete your account

**Account → Delete account** (account owners only) suspends the account right away and then deletes it with its data. An App Store subscription is not cancelled by this; cancel it in your iPhone's settings.
