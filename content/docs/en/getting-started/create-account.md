---
title: "Create an account"
description: "Create a WABEK account with email, Google, Facebook or GitHub, verify your email, subscribe in the iOS app, turn on two-factor authentication, and delete your account."
section: getting-started
order: 2
slug: getting-started/create-account
---

# Create an account

## Sign up with email

1. Open the sign-up page at `https://waabek.com/auth/register` (or **Create account** in the mobile app).
2. Enter your name (at least 2 characters), email, and a password of at least **8 characters**.
3. Enter your WhatsApp phone number (optional now; you can add it later in **Settings → Profile**).
4. Click **Create account**.
5. We email you a **6-digit code**. Enter it to activate your account. The code expires after 10 minutes; use **Send a new code** if it doesn't arrive (check your spam folder too).

Your account can't be used until the email is verified. If you close the page, sign in with your email and password later and we'll send a new code.

> **Note:** If the email you entered already has an account, no code is sent. Instead, that address receives a link to reset its password. Sign in, or use the link if you forgot your password.

New accounts start on the Free plan. See [Plans and limits](/docs/getting-started/plans-limits).

## Sign up with Google, Facebook or GitHub

On the sign-up or sign-in page choose **Google**, **Facebook** or **GitHub**. The account uses the email address your provider has verified, so no code is needed. If your provider account has no verified email, sign-up is refused: verify it with the provider first, or sign up with email.

If you started an email sign-up earlier and never entered the code, signing in with a provider that has the same verified email takes over that account: the password chosen during that sign-up is removed (set a new one with **Forgot password?** if you want one).

Accounts created this way have no password. To also sign in with email and password, use **Forgot password?** on the sign-in page to set one.

## Sign up through a reseller link

If a reseller sent you an invite link (it contains `?code=`), the invite code is filled in automatically and the plan or trial attached to the invite is shown. Complete sign-up as usual. See [Reseller program](/docs/guides/reseller).

## Subscribe in the iOS app

On iPhone and iPad, paid plans are bought inside the app with Apple In-App Purchase (**Account → Upgrade** or **Manage plan**):

- Payment is charged to your Apple ID when you confirm the purchase (or when the free trial ends).
- New subscribers may get a **3-day free trial**. Any unused part of the trial ends when you buy a subscription.
- The subscription renews automatically unless you turn off auto-renew at least 24 hours before the end of the current period.
- Manage or cancel it in your iPhone's **Settings → [your name] → Subscriptions** (App Store account settings). Deleting the app or your WABEK account does **not** cancel an Apple subscription.
- Refunds for App Store purchases are handled by Apple at `reportaproblem.apple.com`.

Plans bought on the website are billed by card through Stripe and managed in **Billing**. See [Billing](/docs/guides/billing) and the [Terms](/legal/terms).

## Turn on two-factor authentication (2FA)

1. In **Settings → Profile**, add your WhatsApp number and save (without one, codes are sent by email).
2. Open the **Security & OTP** tab.
3. Choose a mode:

| Mode | Behavior |
|---|---|
| Disabled | No code is required at sign-in. |
| Always | A code is required at every sign-in. |
| New Device Only | A code is required only when signing in from a device you haven't trusted. |

4. Click **Save Security Settings**.

The code is required for every way of signing in: email and password, Google, Facebook, GitHub, and links from the Wix app. When you enter a code you can tick **Trust this device for 30 days**. Trusted devices are listed in the **Trusted Devices** tab, and you can remove any of them at any time.

> **Warning:** Never share a verification code with anyone. Support will never ask you for it.

## Delete your account

Only the account owner can delete the account (team members can't).

- **Website:** **Settings → Security → Delete account**.
- **Mobile app:** **Account → Delete account**.

Confirm with your password (accounts that sign in with Google, Facebook or GitHub only don't need one) and type `DELETE`. What happens next:

1. The account is suspended immediately: you and your team are signed out everywhere, the app's push notifications stop, and nothing more is sent from the account (campaigns, automations, API).
2. Our team then cancels website (Stripe) billing and deletes your data — numbers, contacts, chats and campaigns — normally within 30 days. Records we must keep by law (such as invoices) are kept for the legally required period. See the [Privacy Policy](/legal/privacy).
3. An Apple (App Store) subscription is **not** cancelled by deleting the account: cancel it yourself in your iPhone's subscription settings.

Want a copy of your contacts first? Use **Export** on the **Contacts** page before deleting.

## Next step

[Connect a WhatsApp number](/docs/getting-started/connect-number).
