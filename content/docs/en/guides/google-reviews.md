---
title: "Google review monitoring"
description: "Connect your Google Business Profile, get an alert for every new review, reply from WABEK and turn unhappy reviews into support tickets."
section: guides
order: 20
slug: guides/google-reviews
---

# Google review monitoring

**CRM → Google review monitoring** follows the reviews of one location of your Google Business Profile. WABEK checks for new reviews every 30 minutes and:

- shows them with their rating, text and your reply,
- sends you an alert in WABEK for each new review,
- flags reviews at or below your threshold (1★, 2★ or 3★ — default 3★) as **Needs attention**,
- opens a support ticket for a flagged review automatically (in **Support → Tickets**, when your plan includes the help desk),
- lets you publish, edit or delete your public reply without leaving WABEK, with saved replies.

> **Note:** Google reviews are available on the **Pro** and **Business** plans.

## Connect your profile

1. Open **CRM → Google review monitoring** and click **Connect with Google**.
2. Sign in with the Google account that **owns or manages** your business on Google, and allow WABEK to manage your business profile. WABEK uses this permission only to read reviews and to post the replies you write.
3. Choose the location to follow. WABEK imports its existing reviews — no alert or ticket is created for reviews that were already there. With many reviews the import takes a few minutes; it runs on its own and the page shows its progress.

To follow another location later, use **⋯ → Change location**. **⋯ → Disconnect** stops the checks and removes WABEK's access to your Google account; the reviews already imported stay visible.

Signed in with the wrong Google account? Press **Use another Google account** under the list of locations. If the connection was interrupted, WABEK reads everything it missed once you reconnect; reviews older than 14 days are added without an alert or a ticket.

Reviews that were deleted on Google leave the list as well: WABEK compares the whole list about once a week, and right away when you reply to a review that no longer exists.

If the page says Google sign-in is not set up yet, the platform has not added its Google keys — there is nothing to do on your side.

## Reply to a review

Click **Reply** under a review, write your answer (or pick one of your **Saved replies**) and click **Publish reply**. The reply appears on Google under your business name. You can edit or delete it at any time.

In saved replies, `{name}` becomes the reviewer's first name and `{business}` the name of your location, for example:

```
Thank you {name}! We look forward to seeing you again at {business}.
```

## Alerts and tickets

In **Alerts & tickets**:

| Setting | What it does |
|---|---|
| Alert me about new reviews | A notification in WABEK for each new review (up to 5 per check). |
| Needs attention at | The rating at or below which a review is flagged. |
| Open a support ticket automatically | A ticket tagged `google-review` with the rating, text and a link to the location, for each new flagged review. |

## Review requests

The **Review requests** card compares, over the last 30 days, the review requests you sent with WABEK (**CRM → Google reviews**, the review-request page) and the Google reviews you received. When a new review has the same name as a customer you asked in the 30 days before, it is marked **Likely from a review request**. This is a best-effort match by name — Google does not tell who wrote a review.

## For the platform administrator

The integration uses one Google Cloud OAuth client for the whole platform:

1. In Google Cloud, enable the **My Business Account Management API**, the **My Business Business Information API** and the **Google My Business API** (reviews).
2. Request access to the Business Profile APIs (Google's "GBP API access" form) — the APIs answer with quota 0 until it is approved.
3. Create an **OAuth client ID** (type *Web application*) with the redirect URI `https://<your domain>/api/google-reviews/callback`, and add the scope `https://www.googleapis.com/auth/business.manage` to the OAuth consent screen (it is a sensitive scope: Google verifies the app before it is public).
4. Set `GOOGLE_BUSINESS_CLIENT_ID` and `GOOGLE_BUSINESS_CLIENT_SECRET` in the hosting environment.

Refresh tokens are stored encrypted. The scheduled function `google-reviews-runner` checks connected locations every 30 minutes.
