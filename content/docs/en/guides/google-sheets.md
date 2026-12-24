---
title: "Google Sheets sync"
description: "Export contacts, deals or orders to a Google Sheet every hour or every day, with a Google account or a service account."
section: guides
order: 15
slug: guides/google-sheets
---

# Google Sheets sync

Keep a spreadsheet up to date with your **contacts**, **deals** or **orders**. Each sync writes one tab: a header row, then one row per record (the newest 20,000, oldest first), replacing what was there. Your other tabs are never touched.

> **Note:** Google Sheets sync is available on the **Pro** (5 syncs) and **Business** (unlimited) plans. Open it from **Integrations → Zapier, Make & Sheets**.

## Connect Google

Choose one (or both):

* **Google account** — *Connect Google*, sign in and allow access to your spreadsheets. Any spreadsheet you can edit works.
* **Service account** — for a Google Cloud robot account. In Google Cloud → IAM → Service accounts → Keys, create a JSON key and paste it in *Add service account*. Then share each spreadsheet with the service account's email as **Editor**.

Keys and tokens are stored encrypted and are never shown again. *Disconnect* deletes the account's syncs (the spreadsheets keep their content) and revokes WABEK's Google access.

## Create a sync

*New sync* → name, data (contacts, deals or orders), the spreadsheet's link, the tab name (created if missing) and the schedule (**every hour** or **every day**). WABEK checks that it can open the spreadsheet before saving. *Run now* exports immediately. Hourly syncs run shortly after each full hour; a daily sync keeps its hour, also after you ran it by hand.

| Data | Columns |
|---|---|
| Contacts | ID, name, phone, email, tags, lifecycle stage, lead score, source, opted out, created at |
| Deals | ID, title, value, currency, status, stage, pipeline, contact, contact phone, expected close, created at, closed at |
| Orders | Order #, status, payment, customer, phone, currency, total, paid, method, source, created at |

Text that starts with `=`, `+`, `-` or `@` is written as text (never as a formula), so a customer name can't run a formula in your sheet.

## When a sync fails

The status shows why:

| Message | What to do |
|---|---|
| No access to the spreadsheet | Share it with the connected account (service account: its email, Editor) |
| Spreadsheet not found | Check the link |
| Google access was revoked | Connect Google again |
| Over your plan's sync limit | Pause or delete a sync, or upgrade |

A failed sync is tried again at its next run.
