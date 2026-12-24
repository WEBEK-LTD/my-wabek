---
title: "Website lead capture and chat widget"
description: "Add forms, a floating WhatsApp button and a chat widget to your website with one line of code. Every lead lands in your CRM."
section: guides
order: 15
slug: guides/lead-capture
---

# Website lead capture and chat widget

**CRM → Website lead capture** turns visitors of your own website into contacts:

- **Forms** — a form you design in WABEK and embed on any page. Each submission creates (or updates) a contact, can open a deal in a pipeline and can send a WhatsApp welcome message.
- **WhatsApp button** — a floating button in the corner of your site that opens a WhatsApp chat with your number, with a prefilled message and the visitor's campaign details.
- **Chat widget** — a small chat window: the visitor asks a question, gets an answer from your knowledge base and continues on WhatsApp. The conversation is already saved on the contact when their first message arrives.

All three are added with **one script tag**.

> **Note:** Forms and the WhatsApp button are included from the **Starter** plan (Starter: 3 active forms, Pro: 25, Business: unlimited). The chat widget is included from the **Pro** plan. Knowledge-base answers in the chat widget need a plan with the knowledge base.

## 1. Install the snippet

Open the **Install** tab.

1. Choose the **connected number** visitors will write to. The **Number visitors write to** field is filled from it (international format); change it only if visitors should reach another number.
2. Optionally list your **allowed websites** (one per line, for example `example.com` or `*.example.com`). When the list is not empty, the button, chat and forms only load on those sites. `example.com` also covers `www.example.com`. Leave it empty to allow any site.
3. Copy the snippet and paste it once on every page, just before `</body>` (or in your site builder's "custom code" / "footer scripts" setting):

```html
<script src="https://waabek.com/embed/wabek.js" data-key="YOUR_SITE_KEY" async></script>
```

The site key is public: it only identifies your account and cannot read any data. If you ever need to, generate a **New key** — the snippet with the old key stops working at once, so update your site afterwards.

The script has no dependencies, renders everything inside its own isolated area (it does not change your site's styles) and follows the page language (`<html lang>`) unless you choose a language.

## 2. Forms

**Forms → New form** opens the builder. The live preview on the side shows exactly what visitors see.

### Fields

Each field has a label, a type and a **Save to** target:

| Type | Notes |
|---|---|
| Short text, Long text | Up to 200 / 2,000 characters |
| Email | Checked for a valid address |
| Phone | International number with country code (`+971 50 123 4567`, `00971…`); Arabic digits work too |
| Dropdown | One option per line (1–50 options) |
| Number, Date | Checked for a number / a real date |
| Checkbox | Yes / No; a required checkbox must be ticked |

| Save to | What happens |
|---|---|
| WhatsApp number | The contact's phone — **every form has exactly one** (contacts are matched by number) |
| Contact name / Contact email | Filled on new contacts; an existing contact keeps the name and email it already has |
| Custom field | Saved in the contact's custom field (CRM → Settings → Custom fields), checked for the field type |
| Contact note | Added to a note on the contact ("Label: answer") |
| Submission only | Kept on the submission, not copied to the contact |

### In your CRM

- **Tags** are added to the contact.
- The contact's **source** becomes **Form** (only if it had no source yet), with the form name.
- With **Create a deal for every submission**, a deal opens in the chosen pipeline and stage. Use `{name}` and `{form}` in the deal title. Your plan's open-deal limit applies; when it is reached the contact is still saved.
- If your contact limit is reached, the submission is still stored but no contact is created (the submissions list shows it).

### WhatsApp welcome message

Optional. Choose the number to send from and write the message (`{name}` = visitor's name). A consent checkbox is then added to the form. The message is sent **only** when:

- the visitor ticked the consent box,
- the chosen number is connected,
- the contact has not opted out or been blocked,
- no welcome was sent to that number from your account in the last 24 hours (and at most 200 per hour per account).

On Cloud API numbers WhatsApp only delivers free-form text inside the 24-hour window, so a welcome to someone who never wrote to you can show **Not delivered** in the submissions list. WhatsApp Web numbers send it as a normal message.

### After submitting

Set the button text, a thank-you message and optionally a page to go to (`https://…`). Style the form with a colour, corner radius, light / dark / "like the visitor" theme and a language for the built-in texts (button, errors, thank-you).

### Put the form on a page

Paste the form's code where it should appear (the snippet from step 1 must be on the same page):

```html
<div data-wabek-form="FORM_ID"></div>
```

The code is in the form's builder and in the Install tab. Paused forms show nothing. Submissions are listed in the form's **Submissions** tab with the contact, the answers, the source (UTM or referring site), the consent and the welcome status.

### Spam protection

Forms include a hidden honeypot field and ignore submissions sent faster than a person can type. Each visitor can send a limited number of submissions per form and per 10 minutes. Visitor IP addresses are never stored — only a salted hash that changes every day.

## 3. WhatsApp button

In the **WhatsApp button** tab:

| Setting | Description |
|---|---|
| Position | Bottom right or bottom left |
| Colours | Button and icon colour |
| Text next to the icon | Optional, e.g. "Chat with us". Empty = round icon |
| Greeting bubble | Optional short message above the button (the visitor can close it) |
| Prefilled message | The text WhatsApp opens with |
| Show after | Delay before the button appears |
| Phones / computers | Show it on each kind of device |
| Campaign details | Adds `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and the referring site to the prefilled text, e.g. `Hello! (source=google · campaign=spring · from=facebook.com)` |
| Show only on / Never show on | Page rules, one per line: `/pricing`, `/blog/*`, `*checkout*` or `shop.com/sale*`. "Never" wins; an empty "Show only on" means every page |

Each click is counted with the page and its campaign details (dashboard numbers: last 30 days).

## 4. Chat widget

In the **Chat widget** tab set a title, welcome message, colour, position and language. The flow for the visitor:

1. They open the chat and type a question.
2. With **Answer from the knowledge base** on, WABEK looks for a clear match among your **published** articles marked **Use for AI** or **public**. A clear match is shown with the article text and, when your help center is public, a link to the article. Weaker matches are offered as links. No AI is used.
3. **Continue on WhatsApp** asks for their name and WhatsApp number (and email if you turned it on), then opens WhatsApp with their question and a short reference code, e.g. `Ref: K7P2QX`.

At that moment WABEK creates or updates the contact (source **Form**, channel `chat_widget`) and adds a note with the conversation, the page and the campaign details. When the visitor's message arrives in your inbox, everything is already on the contact. The **Recent conversations** list shows every chat with its status and reference code.

> **Note:** If the widget and the button are on the same side, the button moves above the chat bubble. While the chat window is open, the button is hidden.

## 5. WordPress

With the **WABEK for WordPress** plugin, paste your site key in **WABEK → Website widgets** — the plugin adds the snippet to every page — and place a form anywhere with the shortcode:

```
[wabek_form id="FORM_ID"]
```

## 6. API

Forms and their submissions are available in the REST API, and your own server can send submissions too. See [Lead forms API](/docs/api/lead-forms).

## Team access

Team members need the **Website forms, WhatsApp button, chat widget and WhatsApp Flows** section: view to see the pages, edit to change settings and forms.

## Troubleshooting

| Problem | What to check |
|---|---|
| Nothing appears on the site | The snippet is on the page; the site is in **Allowed websites** (or the list is empty); the browser console shows `[WABEK]` messages |
| The button does not show | It is turned on, a number is set, the page is not excluded by the page rules, the device type is allowed |
| A form shows nothing | The form is active and the snippet is on the same page |
| "Too many attempts" | The visitor sent many submissions in a short time; it clears after a few minutes |
