# Billing setup: support, App Store and Google Play

Website card payments are switched off. Customers now pay in one of three ways:

| Way | Who | How the plan gets activated |
|---|---|---|
| **Support** (manual) | Anyone on the website | They pay by bank transfer / InstaPay / Vodafone Cash / cash / other; an admin activates the plan in **Admin → Users** |
| **Mobile app** | iPhone (Apple In-App Purchase) and Android (Google Play Billing) | Automatically, from the store purchase (verified on the server) |
| **Wix** | Accounts installed from the Wix App Market | Through Wix, as before |

Legacy Stripe subscribers keep renewing and can still open the Stripe portal / cancel from **Billing**.

This guide lists everything the owner has to do once, in order. Steps 1–7 are the Google Play side (new), step 8 is the App Store side (unchanged), steps 9–10 are deploy and release, step 11 is for the support team, and step 12 is technical background.

**Store prices** are the website price + 30% (store fees). Website prices do not change.

| Plan | Website monthly | Website yearly | Store monthly | Store yearly |
|---|---|---|---|---|
| Starter | $29 | $276 | **$37.99** | **$358.99** |
| Pro | $79 | $758 | **$102.99** | **$985.99** |
| Business | $199 | $1,908 | **$258.99** | not sold |

Business yearly is not sold in either store: +30% would be about $2,480, above the maximum subscription price of **US$999.99** in Google Play (and the same limit applies in the App Store).

---

## 0. Before you start

- Play Console only lets you create subscriptions after an app bundle that declares the `com.android.vending.BILLING` permission has been uploaded to a track. App **1.2.0** declares it (see step 10). If the **Subscriptions** page says the app has no billing permission, upload the 1.2.0 build to the **Internal testing** track first, then come back.
- Package name: `com.webek.wabek`.

## 1. Play Console: create the subscriptions

Play Console → select **WABEK** → **Monetize with Play** → **Products** → **Subscriptions** → **Create subscription**.

Create three subscriptions (the product id cannot be changed later, type it exactly):

| Product ID | Name |
|---|---|
| `wabek_starter` | WABEK Starter |
| `wabek_pro` | WABEK Pro |
| `wabek_business` | WABEK Business |

For each subscription:

1. Fill in the name and the benefits (optional) and **Save**.
2. **Add base plan**:
   - Base plan ID `monthly` — type **Auto-renewing**, billing period **1 month**, grace period as you like (the default is fine), resubscribe **Allow**.
   - Base plan ID `yearly` — type **Auto-renewing**, billing period **1 year**.
   - `wabek_business` gets **only** `monthly`. Do not create `yearly` for it.
3. **Set prices** on each base plan (in USD — see the table below). Click **Set prices**, enter the USD price for United States, then either let Play convert the price for all other countries (**Update exchange rates** / use the converted prices) or type local prices for the countries you care about (for example Egypt, Saudi Arabia, UAE, Turkey).
4. **Activate** each base plan.
5. On each base plan, **Add offer**:
   - Offer ID: `trial-3d`
   - Eligibility: **New customer acquisition** → **Never had this subscription**
   - Phases → **Add phase** → **Free trial** → duration **3 days**
   - Save, then **Activate** the offer.

Prices to enter (USD):

| Product | Base plan | Price |
|---|---|---|
| `wabek_starter` | `monthly` | 37.99 |
| `wabek_starter` | `yearly` | 358.99 |
| `wabek_pro` | `monthly` | 102.99 |
| `wabek_pro` | `yearly` | 985.99 |
| `wabek_business` | `monthly` | 258.99 |

When done you should have 5 active base plans, each with an active `trial-3d` offer.

## 2. Google Cloud: API, service account and key

1. Open <https://console.cloud.google.com/> and create a project (for example `wabek-play`) or choose an existing one. Note its **Project ID** — you need it in steps 5 and 6.
2. **APIs & Services** → **Library** → search **Google Play Android Developer API** → **Enable**.
3. **IAM & Admin** → **Service accounts** → **Create service account**:
   - Name: `wabek-play-billing`
   - No project roles are needed (access is granted in Play Console, step 3). Click **Done**.
4. Open the new service account → **Keys** → **Add key** → **Create new key** → **JSON** → **Create**. A `.json` file downloads. Keep it safe: it is a password. Copy the service account's email (`wabek-play-billing@<project-id>.iam.gserviceaccount.com`).

## 3. Play Console: give the service account access

Play Console (account level, not inside the app) → **Users and permissions** → **Invite new users**:

1. Email address: the service account email from step 2.
2. **App permissions** tab → **Add app** → select **WABEK** → **Apply**, and tick:
   - **View financial data, orders and cancellation survey responses**
   - **Manage orders and subscriptions**
3. **Invite user** (a service account does not need to accept).

> Permissions for a new service account can take **24–36 hours** to start working. Until then the verify endpoint may get `401`/`403` from Google; this is expected. A common trick to speed it up is to edit any subscription's description in Play Console and save it.

## 4. Netlify: environment variables

Netlify → the WABEK site → **Site configuration** → **Environment variables** → **Add a variable**:

| Key | Value | Notes |
|---|---|---|
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | The **whole** content of the JSON key file from step 2 (from `{` to `}`) | Base64 of the file is also accepted. Required. |
| `GOOGLE_PLAY_RTDN_TOKEN` | A long random string, e.g. the output of `openssl rand -hex 32` | Required for real-time notifications (step 5). Keep a copy: it goes into the Pub/Sub URL. |
| `GOOGLE_PLAY_PACKAGE_NAME` | `com.webek.wabek` | Optional — this is already the default. |

For each variable: tick **Contains secret values**, scope **Functions** (runtime), same value for all deploy contexts (or at least **Production**). Then **Deploys** → **Trigger deploy** → **Deploy site** so the functions pick up the values.

Without `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, the app's purchase check (`/api/mobile/iap/verify`) and the notifications endpoint answer **503 `google_play_not_configured`**, and Android purchases are not activated (and are refunded by Google after 3 days because they are not acknowledged).

## 5. Pub/Sub: topic and push subscription

In the **same Google Cloud project** as step 2:

1. **Pub/Sub** → **Topics** → **Create topic** → Topic ID `play-billing` (untick "Add a default subscription") → **Create**. The full name is `projects/<project-id>/topics/play-billing`.
2. Open the topic → **Permissions** (right panel, "Show info panel") → **Add principal**:
   - New principal: `google-play-developer-notifications@system.gserviceaccount.com`
   - Role: **Pub/Sub Publisher**
   - **Save**.
3. **Subscriptions** → **Create subscription**:
   - Subscription ID: `play-billing-push`
   - Topic: `projects/<project-id>/topics/play-billing`
   - Delivery type: **Push**
   - Endpoint URL: `https://waabek.com/api/billing/google-notifications?token=<GOOGLE_PLAY_RTDN_TOKEN>` (paste the exact value from step 4)
   - **Enable authentication**: leave **off** (OIDC is not needed — the endpoint checks the `token`).
   - Acknowledgement deadline: **60** seconds.
   - Retry policy: **Retry after exponential backoff delay** (defaults are fine).
   - Dead lettering: optional (you can create a `play-billing-dead` topic to keep messages that failed many times).
   - **Create**.

## 6. Play Console: real-time developer notifications

Play Console → **WABEK** → **Monetize with Play** → **Monetization setup** → **Google Play Billing** → **Real-time developer notifications**:

1. Topic name: `projects/<project-id>/topics/play-billing`
2. Notification content: **Subscriptions, voided purchases and all one-time products** (at minimum: subscriptions and voided purchases).
3. **Save changes**.
4. Click **Send test notification**.
5. Check Netlify → **Logs** → **Functions** (the API function): you should see
   `[google-notifications] test notification received`.

If you see nothing: check the Pub/Sub subscription's endpoint URL and token, that the topic grants Pub/Sub Publisher to the Google Play service account, and that step 4 was redeployed. A `401` in Pub/Sub's metrics means the `token` does not match `GOOGLE_PLAY_RTDN_TOKEN`.

## 7. Testing with licence testers

1. Play Console (account level) → **Settings** → **License testing** → add the Gmail addresses of your testers → **Save**. Set "License response" to **RESPOND_NORMALLY**.
2. Add the same people as testers on the **Internal testing** track, and send them the opt-in link. They must install the app from that Play link (not a sideloaded APK).
3. Testers' purchases are free test purchases and renew fast: a **monthly** plan renews every **5 minutes** (yearly every 30 minutes), up to 6 renewals, and the free trial is shortened too.
4. After a test purchase, the account shows the plan in the app and on the website, and the subscription appears in **Admin → Subscriptions** with the source **Google Play**.
5. Try: buy, cancel from Google Play → Subscriptions, restore purchases on a second device, upgrade Starter → Pro (prorated, keeps the same subscription), and that buying is refused while the account has a plan from another source.

## 8. App Store (unchanged)

Nothing new to do on the Apple side. For reference:

- Product IDs: `com.webek.wabek.<plan>.<cycle>` — `starter.monthly`, `starter.yearly`, `pro.monthly`, `pro.yearly`, `business.monthly` (there is **no** `business.yearly`). Prices as in the table at the top.
- 3-day free trial as an introductory offer for new subscribers.
- App Store Server Notifications (Production and Sandbox) URL: `https://waabek.com/api/billing/apple-notifications`.

## 9. Database and settings (before deploying)

1. Supabase → **SQL editor** → run, in this order, the content of:
   - `supabase/migrations/391_web_checkout_switch.sql`
   - `supabase/migrations/392_manual_payments.sql`
   - `supabase/migrations/393_google_play_billing.sql`

   They are additive and safe to run again.
2. Deploy the site.
3. **Admin → Settings → Billing & payments**:
   - **Web checkout**: leave **OFF** (the default). While it is off, nobody can open a Stripe checkout; the billing page shows "How to upgrade".
   - **Support WhatsApp number** (optional): your support number with country code. When set, customers get a "Chat on WhatsApp" button with a prefilled upgrade message. Empty = no WhatsApp button.

## 10. Release the app (1.2.0)

App version **1.2.0** contains Google Play Billing. The `com.android.vending.BILLING` permission is declared in `mobile/app.json` and is also added by the `expo-iap` config plugin, so nothing extra is needed. Build and submit it with the existing release workflow as usual (Android to Internal testing first for step 7, then Production; iOS to App Store review).

## 11. For the support team: activating a plan by hand

When a customer asks to upgrade (support request from **Billing → Request this plan**, or WhatsApp):

1. Send them the payment details (bank transfer, InstaPay, Vodafone Cash, …) and the price of the plan and cycle they asked for.
2. When the payment has arrived, open **Admin → Users** → find the customer → **Activate paid plan**.
3. Fill in:
   - **Plan** and **Cycle** (monthly / yearly)
   - **Paid until** — the last day of the period they paid for
   - **Amount** and **Currency** (optional, for the records)
   - **Method** — bank transfer / InstaPay / Vodafone Cash / cash / other
   - **Reference / note** — the transfer reference or receipt number
4. Save. The plan is active immediately; the customer sees it in **Billing** with its paid-until date.
5. The customer gets reminder emails **7 days** and **1 day** before the plan ends. To renew, repeat the steps with the new paid-until date after the next payment (the reminders reset for the new date).

A customer who already has an active App Store, Google Play, Wix or card subscription should not get a manual plan on top of it: ask them to cancel that one first (it is managed where it was bought).

## 12. Technical notes

- **Subscription id.** A Google Play subscription is stored in `subscriptions.stripe_subscription_id` as `google:<first 40 hex chars of SHA-256(root purchase token)>`. The root is the first token of a `linkedPurchaseToken` chain: when the user upgrades, downgrades or re-subscribes, Play issues a new token linked to the previous one, and the id stays the same. Each token has a row in `google_play_purchases`; a replaced token is marked `superseded_by` so its own expiry never ends the new plan.
- **Account binding.** The app passes `obfuscatedAccountId` = SHA-256 hex of `wabek-play-account:<user id>` (user id lowercased) when buying, so the server can check that a purchase token belongs to the signed-in WABEK user.
- **Acknowledgement.** Purchases are acknowledged by the server after verification, not by the app. Play refunds a purchase that is not acknowledged within **3 days**. This is also how a double purchase is handled: if the account already has a live plan from another source (Apple, support, Wix or a card subscription), the server refuses the purchase and does not acknowledge it, so Google refunds it automatically.
- **RTDN authentication.** The push endpoint `/api/billing/google-notifications` is authenticated with the shared secret in `?token=` (compared in constant time with `GOOGLE_PLAY_RTDN_TOKEN`). This was chosen over Pub/Sub OIDC tokens to avoid verifying Google-signed JWTs in the function; keep the token secret and rotate it (Netlify variable + Pub/Sub endpoint URL) if it leaks.
- **Idempotency.** Pub/Sub can redeliver a message. Each handled notification's Pub/Sub `messageId` is stored in `google_play_notifications(message_id)`, and a message already recorded is acknowledged without being processed again. The notification itself is never trusted: the server always re-reads the purchase from the Google Play Developer API.
- **Configuration errors.** Without `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, verify and notifications answer `503 google_play_not_configured` (Pub/Sub retries notifications with backoff, so they are processed once the key is set, within the subscription's retention).
