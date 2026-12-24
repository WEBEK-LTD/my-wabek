---
title: "Move your data to WABEK"
description: "Import from HubSpot, Zoho, Pipedrive, Salesforce, Bitrix24, Kommo, Zoho Bigin, Google Contacts and WhatsApp chats — with a dry run and rollback — or have the WABEK team migrate everything for you."
seo_description: "Move to WABEK from HubSpot, Zoho, Pipedrive, Salesforce, Bitrix24, Kommo or Google Contacts, with a dry run and rollback, or let our team do it for you."
section: guides
order: 15
slug: guides/migration
---

# Move your data to WABEK

There are two ways to bring your customers over from another tool:

- **Do it yourself** in **CRM → Import contacts** — every source shows your columns, lets you map them, checks duplicates, runs a dry run and can roll the import back.
- **Let us do it** in **CRM → Migration service** — the WABEK team plans the move with you, imports everything and checks it with you.

## Self-serve importers

| Source | What you need |
|---|---|
| CSV / Excel | The exported file (up to 5 MB, 10,000 rows per import) |
| HubSpot | A private app token with `crm.objects.contacts.read` |
| Zoho CRM | Connect your Zoho account |
| Pipedrive | Your API token (Personal preferences → API) |
| Salesforce | Your instance address (`https://<domain>.my.salesforce.com`) and an OAuth access token — or upload a CSV export |
| Bitrix24 | An inbound webhook URL with the `crm` permission |
| Kommo / amoCRM | Your account (subdomain) and a long-lived token of a private integration |
| Zoho Bigin | An OAuth access token (`ZohoBigin.modules.contacts.READ`) and your data centre |
| Google Contacts | A vCard (`.vcf`) or Google CSV export — any `.vcf` from a phone works too |
| WhatsApp Business app | A chat exported **without media** (`.txt` or `.zip`) |

Tokens are used for that import only and are never stored.

### Mapping and duplicates

WABEK recognises the column names of each tool's export (for example *Person - Phone*, *Phone 1 - Value*, *Account Name*). Check the mapping, check the default country code for local numbers (your account's country is preselected) and an optional tag. The phone number is the contact key: a row whose number already exists **updates** that contact (merge, overwrite or skip — your choice); a new number whose email belongs to another contact is shown and not imported; repeated numbers in the file keep the first row.

### Dry run

**Dry run** shows exactly what the import would do — how many contacts would be created, updated or skipped, and which fields would change on existing contacts — without writing anything.

### Rollback

Every import is a batch. In the import history, **Roll back** undoes a batch for 30 days: contacts it created are deleted, contacts it changed get their earlier name, email, tags and custom fields back, and notes it added are removed. A contact that has been used since stays: one with messages, notes, tasks, deals, orders, files or an owner, and one you edited. On contacts the import changed, only what the import wrote is taken back; a tag or value added later stays. You see the counts before you confirm. If your plan includes backups, the deleted contacts go to the **recycle bin** first. An import that failed half way can be rolled back too.

### WhatsApp chats

In the WhatsApp Business app open the chat → ⋮ → More → **Export chat** → **Without media**. Upload the file, choose which participant is the customer, enter their WhatsApp number and the phone's time zone. Each chat day becomes one note on the customer's timeline (long days are split). Android and iPhone exports in any language and date format are supported. Importing a newer export of the same chat adds only what is new: days that got more messages are replaced, notes you edited stay. Up to 400 notes are added; from a longer chat the newest part is kept, and you see which period before you confirm.

## Migration service

Open **CRM → Migration service**, tell us your current tool, roughly how many records, what to move and when suits you. You follow the project on the same page:

1. **Requested** → **Scheduled** → **In progress** → **Your review** → **Done**
2. A checklist (kick-off call, access, export, field mapping, dry run, import, counts verified, your sign-off)
3. Messages from the team and the imports made for the project

You can cancel a request until the work starts. The service is **free on annual plans**. On monthly plans the price depends on how much data you move — under 1,000, 1,000–10,000 or 10,000–50,000 records — and is shown before you send the request. Projects with more than 50,000 records always get a custom quote from the WABEK team. Not signed up yet? Use the public page [waabek.com/migrate](/migrate).
