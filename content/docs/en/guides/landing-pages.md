---
title: "Landing pages and link-in-bio"
description: "Build pages on waabek.com/p and waabek.com/bio from blocks: hero, products, booking, lead form, WhatsApp button, your own reviews, links and socials — with analytics."
section: guides
order: 17
slug: guides/landing-pages
---

# Landing pages and link-in-bio

**CRM → Landing pages** builds simple, fast pages that turn visitors into WhatsApp leads:

- **Landing pages** at `https://waabek.com/p/<link>` — an offer, a menu, a course, a property search…
- **Link-in-bio** at `https://waabek.com/bio/<link>` — your profile, links and socials for Instagram, TikTok and others.

> **Note:** Landing pages are included from the **Starter** plan (Starter 3 pages, Pro 20, Business unlimited).

## 1. Create a page

Click **New page**, choose a template for your industry (restaurant, salon & clinic, store, real estate, courses, services, link-in-bio, or blank), a name and the **page language** — the buttons and messages visitors see use it, and Arabic pages read right-to-left.

## 2. Blocks

| Block | Content |
|---|---|
| Profile | Photo, name and bio (link-in-bio) |
| Hero | Headline, text, image and a main button that opens WhatsApp, the lead form, your booking page or a link |
| Text, Image | A heading and paragraph; a picture with an optional link |
| Products | Up to 12 products from your catalog with *Order on WhatsApp* (a pre-filled message) or the product link |
| Booking | A button to your booking page (Appointments). Hidden until the booking page is set up |
| Lead form | Name, WhatsApp number (always asked) and your own fields; a tag, a success message, consent text, and an optional deal |
| WhatsApp button | Opens a chat with your default or chosen number, with a pre-filled message |
| Reviews | Only your customers' own reviews — 4 or 5 stars with a comment, from review requests. Names are shortened (for example *Sara A.*) |
| Links, Social profiles | Buttons to `https://` links; Instagram, TikTok, X, YouTube, LinkedIn, Facebook, Snapchat, Telegram, website |

**Lead form phone numbers** are saved with their country code. When a visitor types a local number such as `01012345678`, the form's *Country code for local numbers* is added (empty: the country of your WhatsApp number). A number that cannot be right is refused with a message at the field.

**Links** must start with `https://` (typing `www.shop.com` is enough, WABEK adds the rest). A link that is not finished stays in the draft with a mark; the page can be published once it is corrected.

**Your own questions** are saved as custom fields named after the question. If your account already has a field with the same name, the answer goes there. Once the page is live, a question keeps its field even when you reword it.

Reorder blocks with the arrows, duplicate or remove them. The phone preview shows the draft exactly as visitors will see it.

## 3. Design, link and SEO

- **Design:** accent colour, background (light, tinted, dark), corners and button style.
- **Link & SEO:** the page link (3–48 lowercase letters, numbers and dashes, unique across all pages), the title and description for search results, a share image (1200×630 works best), and *Hide from search engines*.

## 4. Publish

The editor saves a draft as you type. **Publish** makes it live within about a minute; after later changes to anything — blocks, name, design, page type, language or SEO — **Update live page** publishes them, and until then visitors see the published version. If you publish the page as the other type, the old link (`/p/…` or `/bio/…`) leads to the new one. **Take offline** shows visitors a “not available” page until you publish again. **Delete** removes the page, its link and its statistics for good and frees a page in your plan; people who filled in its form stay in **Contacts**.

## 5. Leads and analytics

Each form submission:

1. Creates the contact (or updates it — names and emails are never overwritten with blanks), within your plan's contact limit. Over the limit nothing is lost: the lead waits in the page's **Analytics** tab, you get a notice, and **Add to contacts** saves the waiting leads once there is room.
2. Saves the extra answers as custom fields and adds the form's tag.
3. Records the **source** as *Form* with this page (and UTM parameters), shown in CRM reports.
4. Optionally creates a **deal** in the chosen pipeline stage.
5. Starts journeys whose start step is **Submits a form** (any form, or this page).

**Analytics** shows views, clicks and leads per day (7, 30 or 90 days), the conversion rate, where visitors come from (UTM source or referrer) and the most clicked blocks. Visitors are counted once per 30 minutes; bots and link previews are not counted. No raw IP addresses are stored.
