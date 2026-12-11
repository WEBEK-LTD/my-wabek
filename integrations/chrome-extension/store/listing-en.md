# Chrome Web Store listing — English

**Name:** WABEK CRM for WhatsApp Web

**Short description (≤132 characters):**
See the customer of your open WhatsApp Web chat: deals, tasks, notes, orders and quick replies from your WABEK account.

**Category:** Productivity → Workflow & planning management · **Language:** English

**Detailed description:**

WABEK CRM puts your customer's file next to the chat you have open in WhatsApp Web, so you can sell and support without switching tabs.

What you see in the side panel:
- The customer that matches the open chat's number: name, lifecycle stage, tags and lead score
- Deals: create a deal for the customer and move it through your pipeline stages, or mark it won or lost
- Tasks: add follow-ups with a due date and tick them off
- Notes: write and read notes your team keeps on the customer
- A summary of the customer's orders, support tickets and upcoming appointments
- Your quick replies and approved message templates: one click puts the text in the message box — you review it and press send yourself

How it connects:
- Sign in with a one-time pairing code that you create in your WABEK dashboard (Settings → Chrome extension). You never type your password into the extension.
- The extension acts with your own team permissions, and you can sign any browser out from the dashboard at any time.

Privacy and WhatsApp policy:
- The extension reads only the open chat's display name and phone number to find the customer. It does not read your messages, does not collect your chat list, and never sends or automates anything in WhatsApp Web.
- Data is exchanged only with your WABEK account over HTTPS.

Requires a WABEK account on a plan that includes the Chrome extension (Pro or Business). WABEK is not affiliated with WhatsApp or Meta.

**Single purpose (for review):** Show the WABEK CRM record of the customer in the currently open WhatsApp Web chat, and let the user update that record.

**Permission justifications:**
- `sidePanel`: the CRM is shown in Chrome's side panel next to WhatsApp Web.
- `storage`: keeps the pairing token, the chosen language and the open chat's number for the panel.
- `clipboardWrite`: the "Copy" button for quick replies.
- Host `web.whatsapp.com`: reads the open chat's name and number, and inserts a reply text into the message box when the user clicks "Insert".
- Host `waabek.com`: the WABEK API. Optional hosts: only when the user enters their company's own WABEK address.

**Data use disclosure:** Personally identifiable information (the open chat's phone number and name) is sent to the user's own WABEK account to find the customer. Not sold, not used for advertising, not used for credit decisions.
