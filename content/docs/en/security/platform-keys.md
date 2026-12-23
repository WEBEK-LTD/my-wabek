---
title: "Platform keys"
description: "How the platform administrator manages Meta, Google, AI and voice-service keys from the admin dashboard, and what to set on each provider."
section: security
order: 4
slug: security/platform-keys
---

# Platform keys

The **Platform keys** page (**Admin → Settings → Platform keys**, `/admin/platform-keys`) holds the keys of the platform's own apps at third-party providers. Without it, each key had to be set as an environment variable on the server and the site redeployed.

> **Who sees it:** only the platform administrator. Customers, team members and reseller accounts can't open this page. Customers' own keys (their Twilio number, their store, their Meta app for a manually connected number) stay in their own dashboard.

## How a key is chosen

For every key on the page:

1. A value **saved on the page** is used first.
2. Otherwise the **environment variable** with the same name is used.
3. Otherwise the key is **missing** and the feature that needs it reports that it isn't configured.

Each key shows a badge for where its active value comes from: **Dashboard**, **Env var** or **Missing**. To go back to the environment variable, press **Remove** on the key.

Changes reach every server within 30 seconds. You don't need to redeploy.

## How keys are protected

- Values are **encrypted at rest** (AES-256-GCM) with the server's `RESELLER_SECRETS_KEY`, the same key that protects resellers' payment secrets. Each value is bound to its own key name, so it can't be copied to another key.
- A saved value is **never sent back to the browser**. The page shows only `••••` and the last 4 characters.
- Every save, removal and test is written to the **admin logs** with the key name only, never the value.
- If `RESELLER_SECRETS_KEY` isn't set, the page warns you: values are then encrypted with a key derived from the JWT secret, and rotating that secret makes them unreadable. Set `RESELLER_SECRETS_KEY` (`openssl rand -hex 32`) and keep it stable.

Core infrastructure secrets can't be managed on this page and stay environment-only: the database (Supabase), JWT, `RESELLER_SECRETS_KEY`, `CRON_SECRET`, Stripe, mobile push notifications (APNs, FCM) and Netlify. The keys for browser notifications (VAPID) are created under Admin → Settings → Integrations, SMTP under Admin → Settings → Email.

## Providers on the page

| Provider | Keys | Used for |
|---|---|---|
| Meta | `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`; optional `META_CHANNELS_APP_ID`, `META_CHANNELS_APP_SECRET`, `META_CHANNELS_VERIFY_TOKEN` | WhatsApp Embedded Signup, Cloud API webhooks and their signature check, WhatsApp Flows, Messenger and Instagram |
| Google Business Profile | `GOOGLE_BUSINESS_CLIENT_ID`, `GOOGLE_BUSINESS_CLIENT_SECRET` | Google reviews |
| Google Calendar | `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | Appointment sync |
| Google Sheets | `GOOGLE_SHEETS_CLIENT_ID`, `GOOGLE_SHEETS_CLIENT_SECRET` | Sheets sync with Google sign-in |
| OpenAI | `OPENAI_API_KEY` | Voice-note transcription, receipt and photo reading |
| Anthropic | `ANTHROPIC_API_KEY` | The fallback for AI features and SEO tools |
| DeepSeek | `DEEPSEEK_API_KEY` | Default AI provider when no key is saved in **AI settings** |
| Speech to text | `AI_STT_BASE_URL`, `AI_STT_API_KEY` | Any Whisper-compatible service, when there is no OpenAI key |
| AI voice service | `VOICE_SERVICE_URL`, `VOICE_SERVICE_SECRET` | Real-time AI phone bot and overlay videos |
| Store and accounting apps | client ID and secret for Salla, Zid, Xero, QuickBooks, Foodics and Zoho; webhook secrets for Salla, Zid and Bosta | The **Connect** button in customers' integrations |
| Google Play Billing | `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (the whole service-account JSON key, pasted on several lines; only its `client_email` is shown after saving) | Verifying Android in-app subscriptions and Google Play real-time notifications |

The key saved in **AI settings** still takes priority over `DEEPSEEK_API_KEY` for the main AI provider.

## URLs to paste on the provider side

Each provider card lists the URLs the provider asks for, built from your site address (`NEXT_PUBLIC_APP_URL`), each with a copy button:

- **Meta:** the WhatsApp webhook callback URL (`/api/whatsapp/webhook`), the Messenger / Instagram webhook callback URL (`/api/channels/webhooks/meta`), the OAuth redirect URIs for WhatsApp signup and for Messenger / Instagram, and the app domain.
- **Google:** the authorized redirect URI of each OAuth client.
- **Voice service:** the `APP_URL` value to set on the service.
- **Store and accounting apps:** the redirect URL for each app.
- **Google Play Billing:** the Pub/Sub push endpoint for real-time developer notifications (`/api/billing/google-notifications`).

If `NEXT_PUBLIC_APP_URL` isn't set, the page warns you that the URLs use the default domain.

## Verify tokens and shared secrets

For `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `META_CHANNELS_VERIFY_TOKEN` and `VOICE_SERVICE_SECRET`, press **Generate** to create a random value in your browser. **Copy it before you save**: after saving, it is only shown masked. Paste the same value at the provider (the Meta webhook's verify token) or on the voice service.

## Test buttons

Each card with a cheap live check has a **Test** button. The test uses the active keys and never shows them:

| Provider | Check |
|---|---|
| Meta | Reads the app with its app access token; also checks the separate Messenger / Instagram app if one is set |
| Google (all three) | Asks Google's token endpoint to check the OAuth client |
| OpenAI, Anthropic, DeepSeek | Lists the models available to the key |
| AI voice service | Calls the service's `/health` |
| Google Play Billing | Gets a token for the service account and lists the app's Play subscriptions |

## Setup checklists

Each card has a short checklist. In brief:

**Meta.** In Meta for Developers, create a Business app with the WhatsApp product. Paste the App ID and secret. Set the webhook URL and verify token, and subscribe to `messages`. Add Facebook Login for Business with an Embedded Signup configuration and paste its ID. Add the OAuth redirect URIs and the app domain. In App Review, request advanced access to `whatsapp_business_management`, `whatsapp_business_messaging` and `business_management`. For Messenger and Instagram, also request `pages_messaging`, `pages_manage_metadata`, `pages_show_list`, `instagram_basic`, `instagram_manage_messages` and the Human Agent feature. Then switch the app to Live.

**Google.** In Google Cloud Console, enable the API (Business Profile APIs, Calendar API or Sheets API). Configure the OAuth consent screen with the matching scope and publish it. Create a *Web application* OAuth client with the redirect URI from the card. The Business Profile APIs also need access approval from Google.

**AI voice service.** Deploy the repository's `voice-service` folder as its own Railway service. Set `APP_URL` and the same `VOICE_SERVICE_SECRET` on it. Then paste its public URL here as `VOICE_SERVICE_URL`.

**Google Play Billing.** Paste the JSON key of the Play service account that publishes the app (the GitHub secret `PLAY_SERVICE_ACCOUNT_JSON`). Release app 1.2.0 to internal testing, run the GitHub workflow **Google Play billing — setup** (it creates the subscriptions, prices and the Pub/Sub push subscription), set the RTDN topic it prints in Play Console → Monetization setup, and send a test notification.

## Related

- [API key security](/docs/security/api-keys)
- [Meta and WhatsApp policies](/docs/security/meta-policies)
