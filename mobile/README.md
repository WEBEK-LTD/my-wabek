# WABEK mobile app (iOS & Android)

Expo (React Native) app for WABEK customers and admins. English is the primary
language, Arabic the second one (full right-to-left layout).

## What's inside

| Area | Screens |
|---|---|
| Opening | animated splash, welcome, introduction, sign in, create account, 2-step code, forgot password, app lock (Face ID / fingerprint) |
| Home | live numbers, disconnected-number alert with one-tap reconnect, quick actions, chats waiting for a reply |
| Chats | filters (open / mine / pending / resolved / all), search, conversation with text, photos, documents, AI-suggested reply, approved templates when the 24-hour window is closed (Cloud API), resolve / assign |
| Tasks (CRM) | my tasks / everyone, overdue · today · upcoming, complete, snooze, new task with quick due dates and assignee; reminders arrive as push notifications |
| Customer profile (CRM) | stage (change with one tap), lead score, source, owner, custom fields, open tasks, internal notes with @mentions, full activity timeline; opened from a chat's options or a notification |
| CRM hub (CRM) | one screen with live counts for every area below (open deals, open orders, COD waiting, active tickets, today's appointments, open tasks), locked / no-access badges; reached from Home (CRM card) and Account |
| Deals (CRM) | board by stage (stage chips with counts, stage total and weighted value) and searchable list (open / won / lost / all), pipeline switch; deal detail with value edit, stage change, owner, customer, expected close, won / lost with reason, reopen, notes and activity timeline |
| Orders (Commerce) | status filters with counts, search by number / name / phone, endless scroll; order detail with customer (call, profile), address & map, delivery zone, items and totals, payments (copy pending link), timeline; change status from the allowed next steps (with or without a WhatsApp message), send a payment link (connected providers or manual methods), send the order summary |
| COD confirmations (CRM) | waiting / needs attention / confirmed / cancelled queue for the last 30 days, KPIs, risk badges, customer replies; confirm or cancel (optional reason, optional WhatsApp message), flag, send / resend the confirmation, call |
| Tickets (CRM helpdesk) | active / per-status filters, mine / everyone, search, SLA badges; ticket detail with status, priority, assignee and category pickers, conversation thread (WhatsApp reply to the customer or internal note), resolve / reopen. Not the same as Account → support tickets (to WABEK) |
| Appointments | one day at a time (today by default, previous / next day), now / next markers, confirm, check in (attended), no-show, cancel with reason, resend the WhatsApp confirmation, deposits and no-show risk |
| Courier mode (own delivery) | for team members who are couriers: today's route with progress and cash to collect, stops from earlier days, navigate / call / WhatsApp the customer, picked up → on the way (customer gets a live-ETA WhatsApp) → delivered or not delivered with a reason; proof of delivery (camera photo, finger signature, code sent to the customer); cash received. New stops arrive as push notifications. Live location sharing is on the courier web link (the app has no location permission) |
| Campaigns | list with live progress; report with delivery, reading, failure reasons and recipients; start, pause, resume, stop, duplicate, delete; a new one in four steps (audience, message, time, review). A/B test and sending hours stay on the web |
| Team | members, roles, access per section and per number, invitation link, suspend / remove (owner only); replies per person |
| Notifications | the bell of the web: filters, days, read / delete; opens the screen a notification is about |
| Tablets | turn freely; navigation at the side, and the list beside the open chat, contact, order, ticket, campaign or member (`src/lib/panes.ts`) |
| Watches | `watch/ios` (Apple Watch) and `watch/wear` (Wear OS): waiting chats, reading, reply by voice or quick answer. They get their session from the phone app (`modules/wabek-link`); server side `GET/POST /api/mobile/chats` |
| Analytics | 7 / 30 days, animated chart, delivery & read rates, AI vs team replies, campaigns, top links, export |
| Numbers | link a WhatsApp number **with an 8-character code** (from the same phone), **QR code**, or **Meta Cloud API**; reconnect, default number, remove |
| Account | profile, plan & usage, contact support (tickets), team, language, password, two-step verification, app lock, signed-in devices, notification switches, help, privacy, terms, sign out, delete account |
| Admin (admins only) | service status, users / subscriptions / revenue / messages, sign-ups, support tickets with replies, users search, suspend / activate, account-deletion requests. Opens with Face ID; every admin request is also checked on the server. |

Push notifications: new message, number disconnected / connected, campaign
finished, support answered, task reminder / assigned task, @mention in a note, CRM ticket, order, COD order, appointment, delivery job (when the server sends them); for admins: new ticket, customer reply, deletion
request — in the language of the app.

## Run it

```bash
cd mobile
npm install
npx expo start            # scan the QR with a development build
npm run typecheck         # TypeScript
npm run i18n:check        # English has no Arabic, both languages have every key
```

The API address is `expo.extra.apiUrl` in `app.json` (default
`https://waabek.com`); `EXPO_PUBLIC_API_URL` overrides it.

## Publish to the stores

Everything runs on **GitHub Actions** — no Mac and no third-party build
service. Signing keys live in GitHub secrets; push keys in Netlify.

**One-time setup**

1. **Android upload key** — GitHub → Actions → *Mobile app — create Android
   upload key* → Run. Download the artifact, add each `.txt` as a repository
   secret with the same name, keep `upload.keystore` + password in a password
   manager, delete the artifact.
2. **Google Play** — Play Console → create the app, package `com.webek.wabek`.
   Google Cloud → service account with access to the app → JSON key → secret
   `PLAY_SERVICE_ACCOUNT_JSON`. The very first `.aab` must be uploaded by hand
   (download it from the workflow run) to an internal-testing release.
3. **Firebase (Android push)** — add an Android app `com.webek.wabek`, download
   `google-services.json` → secret `GOOGLE_SERVICES_JSON`. Project settings →
   Service accounts → new private key → Netlify env `FCM_SERVICE_ACCOUNT`.
4. **Apple** — App Store Connect → Apps → new app, bundle id `com.webek.wabek`.
   Users and Access → Integrations → App Store Connect API → new key with role
   **Admin** → secrets `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (the .p8
   contents) and `APPLE_TEAM_ID`. Xcode signs automatically with this key.
5. **Apple push** — Certificates, IDs & Profiles → Keys → new key with *Apple
   Push Notifications service* → Netlify env `APNS_KEY_ID`, `APNS_TEAM_ID`,
   `APNS_KEY` (the .p8 contents). Optional `APNS_BUNDLE_ID` (default
   `com.webek.wabek`).

6. **Wear OS** — Play Console → Test and release → Advanced settings → Form
   factors → add *Wear OS*. Until then only the watch upload fails, the phone
   app is published as before. The watch app has its own track (`wear:qa`).

**Every release**

GitHub → Actions → *Mobile app — build & publish* → Run workflow → platform,
tick *upload*. Android goes to Play internal testing, iOS to TestFlight; the
`.aab` / `.apk` / `.ipa` are also attached to the run. Pull requests that touch
`mobile/` are checked and an Android APK is built automatically; *Mobile app —
native check* builds the phone, tablet and watch apps and takes pictures of them.

Store checklist: app name **WABEK** (no "WhatsApp" in the
name or icon), privacy policy `https://waabek.com/privacy`, a demo account for
the reviewers, Data safety / Privacy labels (email, name, phone, messages,
device id for push), in-app account deletion (Account → Delete account).
No purchases happen in the app: plans are managed on the website.

## Server side

The app uses the existing web API plus:

- `POST/PUT/DELETE /api/mobile/push-token` — APNs / FCM device tokens (table `mobile_push_tokens`, migration 036); `lib/mobile-push.ts` sends to Apple and Google directly
- `POST /api/mobile/session` — refresh the 7-day session token
- `POST /api/mobile/delete-account` — in-app account deletion
- `POST /api/whatsapp/wa-web {action:"pair", phone}` — WhatsApp pairing code (QR server route `POST /instance/:id/pair`)
