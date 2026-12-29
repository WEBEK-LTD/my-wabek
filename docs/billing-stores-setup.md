# Billing setup: support, App Store and Google Play

Website card payments are switched off. Customers now pay in one of three ways:

| Way | Who | How the plan gets activated |
|---|---|---|
| **Support** (manual) | Anyone on the website | They pay by bank transfer / InstaPay / Vodafone Cash / cash / other; an admin activates the plan in **Admin → Users** |
| **Mobile app** | iPhone (Apple In-App Purchase) and Android (Google Play Billing) | Automatically, from the store purchase (verified on the server) |
| **Wix** | Accounts installed from the Wix App Market | Through Wix, as before |

Legacy Stripe subscribers keep renewing and can still open the Stripe portal / cancel from **Billing**.

**Store prices** are the website price + 30% (store fees). Website prices do not change. The one source of truth is `lib/store-iap/products.ts` (`WEB_LIST_PRICES_USD` → `storePrices()`): the server, the app and the setup workflow all read it.

| Plan | Website monthly | Website yearly | Store monthly | Store yearly |
|---|---|---|---|---|
| Starter | $29 | $276 | **$37.99** | **$358.99** |
| Pro | $79 | $758 | **$102.99** | **$985.99** (App Store only) |
| Business | $199 | $1,908 | **$258.99** | not sold |

Business yearly is not sold in either store: +30% would be about $2,480, above the standard maximum subscription price of **US$999.99** in Google Play (and the App Store).

Pro yearly is not sold in Google Play: Google adds each country's tax and then applies that country's maximum (€940 in the euro area, where our price would be €1,099.99 or more).

---

## The exact order (Google Play)

The Play service account that already publishes the app (GitHub secret `PLAY_SERVICE_ACCOUNT_JSON`, used by "Mobile app — build & publish") has all Play Console permissions, so most of the setup is automated.

| # | Step | Where | Time |
|---|---|---|---|
| 1 | **Merge** the billing PR (and run migrations 391–393, see [Database](#database-and-settings)) | GitHub · Supabase | 5 min |
| 2 | **Paste the service-account JSON** in **Admin → Platform keys → Google Play Billing** → Save → **Test** | waabek.com | 2 min |
| 3 | **Release app 1.2.0 to internal testing** — "Mobile app — build & publish" (platform android, upload on) | GitHub Actions | ~30 min |
| 4 | **Run "Google Play billing — setup"** with `dry_run` **off** (run it once with `dry_run` on first to see the plan) | GitHub Actions | 2 min |
| 5 | **Set the RTDN topic** in Play Console (the one manual click) and **Send test notification** | Play Console | 2 min |
| 6 | **Buy with a licence tester** (internal testing build) | Android phone | 15 min |
| 7 | **Promote 1.2.0 to production** | Play Console | — |

Before step 4: Google Play needs a **payments profile** (merchant account) on the developer account for paid products. If it is missing, the workflow stops with "the developer account has no payments (merchant) profile" — create it in Play Console → **Settings** → **Developer account** → **Payments profile**, wait for verification, and run the workflow again.

### 1. Merge, migrations, settings

See [Database and settings](#database-and-settings) below. Website checkout stays **OFF**.

### 2. Admin → Platform keys → Google Play Billing

1. Download the JSON key of the Play service account (Google Cloud console → IAM & Admin → Service accounts → that account → **Keys** → **Add key** → JSON), or use the same JSON that is stored in the GitHub secret `PLAY_SERVICE_ACCOUNT_JSON`.
2. waabek.com → **Admin → Platform keys** → **Google Play Billing** → paste the whole file into `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` → **Save**. It is validated (`type: service_account`, `client_email`, `private_key`), sealed like the other platform keys, and only its **client_email** is shown afterwards.
3. Press **Test**: "Google accepted the service account and it can read this app's Play subscriptions".

Nothing goes into Netlify. (`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` as a Netlify variable still works as a fallback.) Until a key is set, Android purchases are refused with `503 google_play_not_configured` and the app shows "Subscriptions in the app aren't available yet".

### 3. Release app 1.2.0 to internal testing

GitHub → **Actions** → **Mobile app — build & publish** → **Run workflow** → platform `android` (or `both`), upload **on**. It uploads to the **Internal testing** track. App 1.2.0 declares `com.android.vending.BILLING` (app.json + the `expo-iap` plugin): Google Play only accepts subscriptions for an app whose uploaded build has that permission. Wait until Play Console shows the release as available to testers.

### 4. Run "Google Play billing — setup"

GitHub → **Actions** → **Google Play billing — setup** → **Run workflow**:

- First with **dry_run on** (default): it only reads and prints what it would do.
- Then with **dry_run off**. It:
  - creates or updates, then activates, `wabek_starter`, `wabek_pro`, `wabek_business`, each with auto-renewing base plans `monthly` (P1M) and `yearly` (P1Y) — Pro and Business monthly only — and the offer `trial-3d` (3-day free trial, new customers: never had a subscription of this app);
  - fills **every region**: the USD price from `lib/store-iap/products.ts`, converted by Google (`monetization.convertRegionPrices`);
  - sets up real-time developer notifications in the key's Google Cloud project (`project_id`): enables the Pub/Sub API, creates topic **`play-rtdn`**, grants **Pub/Sub Publisher** to `google-play-developer-notifications@system.gserviceaccount.com`, creates push subscription **`play-rtdn-push`** → `https://waabek.com/api/billing/google-notifications` with **OIDC authentication** as the service account itself (audience = the endpoint URL).
- It ends with a table (**created / updated / unchanged / activated**) in the run's summary. Running it again is safe: everything shows **unchanged**.
- If it says the app has **no BILLING permission** yet: step 3 is not done (or not processed yet) — wait and rerun.
- If Google Cloud refuses the Pub/Sub part (Play Console permissions don't include Cloud IAM), the run still succeeds and prints the exact **manual steps** (see [Pub/Sub by hand](#pubsub-by-hand)).
- Price changes: edit `WEB_LIST_PRICES_USD` in `lib/store-iap/products.ts` (and Admin → Plans), rerun. New subscribers get the new price; existing subscribers keep theirs until you migrate them in Play Console.

### 5. Play Console: the RTDN topic (one manual click)

Google has no API for this setting. Play Console → **WABEK** → **Monetize with Play** → **Monetization setup** → **Real-time developer notifications**:

1. Topic name: `projects/<project-id>/topics/play-rtdn` — the workflow prints the exact value.
2. Notification content: **Subscriptions, voided purchases and all one-time products**.
3. **Save changes** → **Send test notification**.
4. Netlify → **Logs** → **Functions**: `[google-notifications] test notification received`.

If nothing arrives: Pub/Sub → Subscriptions → `play-rtdn-push` → check the endpoint and the authentication service account; a `401` from the endpoint is logged as `[google-notifications] refused: <reason>` (`wrong_account` = the push subscription signs as a different service account than the one pasted in step 2).

### 6. Licence testers

1. Play Console (account level) → **Settings** → **License testing** → add the testers' Gmail addresses → **Save**; license response **RESPOND_NORMALLY**.
2. Add them as testers on the **Internal testing** track; they install from the Play opt-in link.
3. Test purchases are free and fast: a monthly plan renews every **5 minutes** (yearly every 30 minutes), up to 6 renewals; the trial is shortened too.
4. Check: buy → the plan shows in the app, on the website and in **Admin → Subscriptions** (source **Google Play**); cancel in Google Play → Subscriptions; restore on a second device; upgrade Starter → Pro (prorated, same subscription); buying is refused while the account has a plan from another source.

### 7. Promote to production

Play Console → Internal testing → **Promote release** → Production (and submit iOS 1.2.0 to App Review as usual).

When it is public: **Admin → Settings → Billing & payments** → turn on **Show Google Play subscriptions to customers**. Until then the website's billing page offers in-app plans on iPhone only.

---

## Database and settings

1. Supabase → **SQL editor** → run, in this order:
   - `supabase/migrations/391_web_checkout_switch.sql`
   - `supabase/migrations/392_manual_payments.sql`
   - `supabase/migrations/393_google_play_billing.sql`

   They are additive and safe to run again.
2. Deploy the site (merge).
3. **Admin → Settings → Billing & payments**:
   - **Website card checkout**: leave **OFF** (the default). While it is off, nobody can open a Stripe checkout; the billing page shows "How to upgrade".
   - **Support WhatsApp number** (optional): with country code. When set, customers get a "Chat on WhatsApp" button with a prefilled upgrade message.

## App Store (unchanged)

- Product IDs: `com.webek.wabek.<plan>.<cycle>` — `starter.monthly`, `starter.yearly`, `pro.monthly`, `pro.yearly`, `business.monthly` (no `business.yearly`). Prices as in the table at the top.
- 3-day free trial as an introductory offer for new subscribers.
- App Store Server Notifications (Production and Sandbox): `https://waabek.com/api/billing/apple-notifications`.

## For the support team: activating a plan by hand

When a customer asks to upgrade (support request from **Billing → Request this plan**, or WhatsApp):

1. Send them the payment details (bank transfer, InstaPay, Vodafone Cash, …) and the price of the plan and cycle they asked for.
2. When the payment has arrived: **Admin → Users** → the customer → **Activate paid plan**.
3. Fill in plan, cycle, **paid until**, amount + currency (optional), method, reference / note → **Activate plan**.
4. The plan is active immediately; the customer sees it in **Billing** with its paid-until date, and it counts in Admin → Subscriptions / MRR.
5. The customer gets reminder emails **7 days** and **1 day** before the plan ends. To renew, activate again with the new paid-until date (the reminders reset).

A customer with an active App Store, Google Play, Wix or card subscription can't get a manual plan on top of it: they cancel that one first where it was bought.

---

## Appendix

### Pub/Sub by hand

Only if the workflow printed "MANUAL" for Pub/Sub. In the Google Cloud project of the service account:

1. **APIs & Services** → enable **Cloud Pub/Sub API**.
2. **Pub/Sub → Topics → Create topic** `play-rtdn` (untick the default subscription).
3. Topic → **Permissions** → **Add principal** `google-play-developer-notifications@system.gserviceaccount.com`, role **Pub/Sub Publisher**.
4. Topic → **Create subscription** `play-rtdn-push`: delivery **Push**, endpoint `https://waabek.com/api/billing/google-notifications`, **Enable authentication** with the Play service account (the same `client_email` as in Admin → Platform keys) and audience `https://waabek.com/api/billing/google-notifications`. If the console says you need permission to act as that account, grant yourself (or it) **Service Account User** on it.
   - If your organisation does not allow OIDC push: leave authentication off, use the endpoint `https://waabek.com/api/billing/google-notifications?token=<random>` and set `GOOGLE_PLAY_RTDN_TOKEN=<random>` in Netlify (e.g. `openssl rand -hex 32`).

### Subscriptions by hand

Only if you can't use the workflow: Play Console → **Monetize with Play** → **Products** → **Subscriptions** → create `wabek_starter`, `wabek_pro`, `wabek_business`; base plans `monthly` (auto-renewing, 1 month) and `yearly` (1 year; not for Business); set the USD prices from the table and let Play convert the other countries; activate; on each base plan an offer `trial-3d` (new customer acquisition, free trial 3 days), activate.

### Technical notes

- **Subscription id.** Stored in `subscriptions.stripe_subscription_id` as `google:<first 40 hex chars of SHA-256(root purchase token)>`. The root is the first token of a `linkedPurchaseToken` chain: upgrades, downgrades and re-subscriptions keep the id. Each token has a row in `google_play_purchases`; a replaced token is marked `superseded_by` so its own expiry never ends the new plan.
- **Account binding.** The app passes `obfuscatedAccountId` = SHA-256 hex of `wabek-play-account:<user id>`; the server checks it on verify.
- **Acknowledgement.** The server acknowledges purchases after verification. Play refunds a purchase not acknowledged within **3 days** — which is also how a double purchase is undone: if another plan (Apple, support, Wix, card) is live, the server refuses and does not acknowledge it.
- **RTDN authentication.** Pub/Sub OIDC: the push carries a Google-signed ID token; the endpoint verifies it with Google's public keys, issuer `accounts.google.com`, audience = the endpoint URL (`GOOGLE_PLAY_RTDN_AUDIENCE` to override), and email = the Play service account (`GOOGLE_PLAY_RTDN_SA_EMAIL` to override; default the `client_email` of the key in Platform keys). No shared secret. Fallback: `?token=` = `GOOGLE_PLAY_RTDN_TOKEN` (constant-time compare) for a push subscription without OIDC.
- **Idempotency.** Each handled Pub/Sub `messageId` is stored in `google_play_notifications`; a redelivered message is acknowledged without work. The notification itself is never trusted: the purchase is always re-read from the Play Developer API.
- **Credentials.** `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is a platform key (dashboard value first, env var fallback). The workflow uses the GitHub secret `PLAY_SERVICE_ACCOUNT_JSON` and never prints it.
