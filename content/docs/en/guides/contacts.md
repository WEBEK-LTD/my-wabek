---
title: "Contacts, segments and import"
description: "Add contacts, import them from a CSV file, organize them with tags, and build segments."
seo_description: "Add contacts by hand or from a CSV file, organize them with tags, build segments for your campaigns, and export your WhatsApp customer list at any time."
section: guides
order: 2
slug: guides/contacts
---

# Contacts, segments and import

## Add a contact

1. Open **Contacts** and click **Add Contact**.
2. Enter the phone number with its country code (for example `+966500000000` or `00966500000000`), and optionally a name, email and tags.
3. Save.

> **Note:** The same number cannot appear twice in an account, however it is written. If it already exists you see "A contact with this number already exists".

Contacts are also created automatically when new messages arrive, or through the [API](/docs/api/create-contact).

## Import from CSV

1. Prepare a CSV file with a header row. These columns are recognized; columns with other names can be matched after you choose the file:

| Column | Required | Notes |
|---|---|---|
| `phone` | Yes | The full number with its country code. Spaces, symbols and a leading `00` are removed automatically |
| `name` | No | Up to 200 characters |
| `email` | No | |
| `tags` | No | Separate tags with a semicolon `;` |

```csv
phone,name,email,tags
966500000001,سارة,sara@example.com,vip;riyadh
971500000002,Omar,,new
```

2. In **Contacts**, click **Import CSV** and choose the file.
3. Match the columns. If the numbers are written without a country code (for example `0500000001`), check **Country code for local numbers**: your account's country is preselected. Tick other columns to save them as custom fields, and choose the field each one goes to. A column whose name has no Latin letters gets a key such as `field_1` and keeps its name as the label.
4. Check how many rows are ready and why others are not, then click **Import**. Keep the window open while the contacts are sent. If the connection drops, click **Continue import**: saved contacts are not added twice.
5. The result shows how many contacts were added, updated and ignored, with the reasons and the first rows of the file each reason applies to.

| Limit | Value |
|---|---|
| Maximum file size | 5 MB |
| Maximum rows per file | 20,000 |
| Rows without a full, valid number | Ignored |
| The same number twice in the file | The last row is used |
| An email address that is not valid | The contact is saved without it |
| New contacts over your plan's contact limit | Not added; contacts you already have are still updated |

> **Excel:** a number shown as `9.66501E+11` has lost its last digits, so WABEK ignores it. Open the original file, format the phone column as text, save it as CSV again and import that file.

> **Names look wrong?** Excel often saves CSV files in a Windows encoding instead of UTF-8. WABEK recognises Arabic, Turkish and Western European ones; if the preview still looks wrong, choose another one under **Letters in the file**.

> **Note:** If a number already exists, the import **updates** its record with the file's values. Empty cells keep the saved value, and tags are added to the ones the contact has.

## Export

Click **Export CSV** on the **Contacts** page to download the listed contacts.

## Tags

Tags are the main way to target campaigns. Add them when creating a contact or on its page, in the `tags` column when importing, or with the **Add Tag** node in the [chatbot](/docs/guides/chatbot). To type several tags at once, separate them with commas. A contact can have up to 100 tags.

> **Note:** Tags are case-sensitive. Use one consistent spelling (for example always `vip`, never `VIP` sometimes).

## Segments

A segment is a saved set of conditions that updates automatically.

1. Open **Segments** and click **New Segment**.
2. Add one or more conditions:

| Field | Operator | Example |
|---|---|---|
| Has Tag | contains | `vip` |
| Name | contains | `Ahmed` |
| Phone | starts with | `966` |
| Opted Out | is | Yes / No |
| Is Blocked | is | Yes / No |

The name is found anywhere in the contact's name, also with signs such as commas or brackets. The phone rule compares digits only, however the number is written. A condition without a usable value matches nobody.

3. Click **Preview** to see how many contacts match, then save.

## Special states

| State | Effect |
|---|---|
| **Blocked** | Sends to this contact from the inbox, campaigns, API and integrations are refused. |
| **Opted out** | The customer unsubscribed; sends are refused the same way. See [Consent and opt-out](/docs/security/consent-opt-out). |
| **Auto-reply paused** | The AI does not reply to this contact, but you can reply manually. The badge shows why. |
