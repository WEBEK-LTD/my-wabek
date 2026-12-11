---
title: "Chrome extension for WhatsApp Web"
description: "See the customer of the open WhatsApp Web chat in a side panel: lifecycle stage, tags, lead score, deals, tasks, notes, orders and quick replies."
section: guides
order: 16
slug: guides/chrome-extension
---

# Chrome extension for WhatsApp Web

The WABEK extension adds a side panel next to WhatsApp Web. When you open a chat, the panel finds the customer with that number in your WABEK contacts and shows:

- name, lifecycle stage (which you can change), tags and lead score
- deals: create one, move it between stages, or mark it won or lost
- open tasks: add a follow-up with a due date and tick it off
- notes from your team, and new notes
- a summary of orders, support tickets and upcoming appointments
- your quick replies and approved message templates: **Insert** puts the text in the message box, and **you** press send

> **Note:** The Chrome extension is available on plans that include it (Pro and Business). The number of browsers you can pair depends on your plan.

## Install

1. Open **Settings → Chrome extension** and click **Download extension (.zip)**. Unzip the file.
2. In Chrome or Edge, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.
4. Open `https://web.whatsapp.com` and click the WABEK icon in the toolbar to open the side panel.

## Pair your browser

You never type your password into the extension.

1. In **Settings → Chrome extension**, optionally name the browser (for example "Office laptop") and click **Create pairing code**.
2. Type the 8-character code in the side panel and click **Connect**. The code works once and expires after 10 minutes.

The extension then acts as you, with your own team permissions. If your role cannot edit the CRM, the panel shows the customer without edit buttons.

## Sign a browser out

Every paired browser is listed under **Paired browsers** with its last use. Click **Sign out** to stop it immediately. A browser is also signed out after 90 days, when you use "log out of all devices", or when your password changes. In the panel, **Sign out** unpairs the current browser.

## What the extension reads

- Only the open chat's display name and number, to find the customer.
- It never reads your messages or your chat list, and never sends or clicks anything in WhatsApp Web.
- For a saved contact, WhatsApp Web sometimes hides the number. The panel then asks you to type the number to look the customer up.
- Group chats are not looked up.

## Your company's own address

If your company uses WABEK on its own domain, open **Server** in the pairing screen and enter that `https://` address. Chrome asks you to allow access to it once.

## Team access

Any team member can pair their own browser. The owner, team admins and members with edit access to **Customer portal and Chrome extension** see and can sign out every paired browser of the account.
