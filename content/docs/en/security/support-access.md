---
title: "Support access (log in as user)"
description: "How WABEK admins open a customer's dashboard to fix integrations and errors, what stays locked, and what the customer sees."
section: security
order: 5
slug: security/support-access
---

# Support access (log in as user)

Sometimes a customer cannot finish an integration, or an error can only be fixed from inside their account. Platform admins can then open the customer's dashboard for a limited time. This is **support access**; customers see it as **"Support access by WABEK"**.

## Starting a session

You can start support access from three places in the admin dashboard:

- **Admin → Users**: the row menu (**⋯ → Log in as user**), or the **Log in as user** button in the user's details.
- **Admin → Support**: the **Log in as this user** button on a ticket.

A confirmation asks for a **reason** (required). You can type one or pick **Integration setup**, **Fix an error** or **Support ticket #…**. The customer sees the reason, and it is kept in both audit logs.

Support access is refused for:

- other admins, and your own account;
- accounts that asked to be deleted;
- anyone while you are already viewing an account (return to admin first).

A **suspended** account can be opened without activating it. It still sends nothing while it is suspended: not from the inbox, campaigns, automations or the API.

If you pick a **team member**, you open their **account owner's** dashboard: support access always works on the account, never inside one person's login.

## Time limit

- A session lasts **60 minutes**. In the last 15 minutes the banner offers **Extend**, which gives up to another 60 minutes.
- A session can never last more than **4 hours** from the start.
- When it expires you are returned to the admin dashboard (or to the admin sign-in page if your own session has ended).

## While you are inside the account

A banner stays at the top of every page: the account, the reason, the time left and **Return to admin**.

You can do everything support needs: integrations, numbers, settings, inbox, automations, fixing errors. These stay **locked**, and show "Not available during WABEK support access":

| Area | What is locked |
|---|---|
| Sign-in | Password, email, two-step verification, trusted devices, passkeys, single sign-on and IP allow-list |
| Account | Deleting the account; workspace links; inviting team members; pairing the Chrome extension |
| API keys | Viewing or creating key secrets (the list of keys is visible) |
| Billing | Adding payment methods, buying or cancelling subscriptions (Stripe, Wix, App Store / Google Play) |
| Sessions | Logging out other sessions |
| Privacy | Privacy (DSR) exports and erasures, consent exports, full account backup downloads |
| Legal | Accepting legal terms |
| Admin | Every admin page and API: inside the account you have no admin powers |

Support access works in the **web dashboard only**: the mobile app and API keys are not affected.

## What the customer sees

- **Settings → Security**: the session is listed as **"Support access by WABEK"**. The customer can end it at any time, which ends your access at once.
- **Audit log**: the start, every extension and the end (with your email, the reason and the duration), and every change you make, tagged **WABEK support**. The audit log page itself is part of the customer's plan; the entries are written for every account.
- **Notification**: an in-app notification and an email, "WABEK support accessed your account for: *reason*". Turn this off in **Admin → Settings → Security → Support access**. The audit entries are written either way.

## For admins

- **Admin → Logs → Support sessions** lists every session: who opened which account, the reason, start, end and status.
- Starts are rate-limited per admin.
- Your own admin session is kept in a separate, secure cookie that only the "return to admin" and "extend" actions can use; it is never readable by page scripts.
