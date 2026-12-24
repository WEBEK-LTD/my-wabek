---
title: "Companies, branches, custom objects and insights"
description: "Group customers under companies, split your business into branches, track your own record types, and see churn risk, a revenue forecast, RFM segments, customer value and lead scores."
seo_title: "Companies, branches and insights"
seo_description: "Group customers under companies, split your business into branches, track your own record types, and see churn risk, sales forecasts and lead scores."
section: guides
order: 7
slug: guides/b2b-insights
---

# Companies, branches, custom objects and insights

These tools sit in the **CRM** menu of the dashboard:

- **Companies**: the businesses you sell to, with their people, deals, orders and tickets in one place.
- **Branches**: your shops, offices or clinics, each with its own hours, WhatsApp number, team and figures.
- **Custom objects**: your own record types (properties, cars, courses…) with your own fields, linked to contacts, companies and deals.
- **Customer insights**: churn risk, next month's revenue forecast, RFM segments, customer lifetime value, product matches from customer photos and no-show risk.

Lead scoring is part of the customer profile and is covered at the end of this page. AI conversation summaries and sentiment are covered in [AI sales agent](/docs/guides/ai-agent).

## Plan availability

Each part has its own plan feature. The live values for every plan are on the **Pricing** page; see [Plans and limits](/docs/getting-started/plans-limits).

| Feature | Plan feature | Limit |
|---|---|---|
| Companies (B2B) | `allow_companies` | `max_companies`: companies in the account |
| Branches and regions | `allow_branches` | `max_branches`: branches in the account, active or not |
| Custom objects | `allow_custom_objects` | `max_custom_objects`: object types (records inside them are not counted) |
| Churn prediction and revenue forecast | `allow_churn_forecast` | — |
| RFM segments and customer lifetime value | `allow_rfm` | — |
| Product match from a customer photo | `allow_photo_reco` | `max_photo_reco_month`: photos read by the AI this calendar month (UTC) |
| Lead scoring | `allow_lead_scoring` | — |

For every limit, `-1` means unlimited and `0` means not included. When you reach a limit, creating more is refused ("You have reached the number of … in your plan"); existing records stay. Team members and sub-accounts use the account owner's plan.

> **Note:** **Win back** on the at-risk list sends your win-back message from **Auto campaigns**, so it also needs the **Automatic campaigns** feature (`allow_auto_campaigns`).

## Who on the team can use it

Set this in **Settings → Team**, per member:

| Permission group | Pages | View | Edit |
|---|---|---|---|
| **CRM insights** (`insights`) | Customer insights | See every tab and **Refresh now** | Win back, Mark at risk, send photo matches, change Settings |
| **CRM B2B** (`b2b`) | Companies, Custom objects, Branches | See lists and details | Create, edit, import, delete, set branches |

The built-in templates give *Marketing* view rights on insights, and *Support* view rights on insights and edit rights on B2B. Owners and team admins always have full access. Adding or deleting a branch and choosing its team is limited to the owner and team admins. Lead scores belong to the **CRM** group.

## Companies

**CRM → Companies.**

1. Click **New company**. Only **Name** is required. Add a **Domain** (for example `acme.com`). You can paste a website or e-mail address; it is cut down to the domain. Left empty, the domain is taken from the **Website**. The domain is unique in your account (one company per domain), and free e-mail providers such as gmail.com are refused.
2. Optionally set website, industry, size, phone, owner, address, tags and notes.
3. Or click **Import CSV**: a header row with `name` (required), `domain` or `website`, `industry`, `size`, `phone`, `city`, `country`, `notes` (up to 20,000 rows). A row whose domain is already known updates that company. A row without a domain matches an existing company with the same name. Other rows create new companies while your limit allows. The result lists the rows that were left out, each with the reason. If the import stops, click **Continue import**: nothing is added twice.
4. Open a company to see its 360° view: **Contacts**, **Open deals**, **Won**, **Orders** (store and cash-on-delivery orders of its people) and **Open tickets**, one amount per currency, with tabs **People**, **Deals**, **Orders**, **Tickets** and **Records** (linked custom records).
5. On **People**, use **Add person** and give each person a **Role** (for example *Purchasing manager*). Under **Suggested from the e-mail domain** you see contacts with an `@domain` address who are not linked yet. **Add all** links them in one click.
6. On **Deals**, use **Link a deal** to attach an open deal that has no company yet.

Deleting a company keeps its contacts and deals; they are only unlinked. In **CRM → Customers** you can filter by **Company** (or *No company*).

## Branches and regions

**CRM → Branches.**

1. Click **New branch** and enter **Name**, an optional **Code** (letters, digits, `-`, `_`), region, phone, address, map link and **Time zone**.
2. Set **Opening hours** per weekday (several ranges a day; **Copy Monday to all weekdays** helps). The card then shows **Open now** / **Closed now** in the branch's time zone.
3. Choose a **WhatsApp number**. New contacts and store or cash-on-delivery orders that come in on that number are tagged with the branch automatically. A branch you set by hand is never overwritten.
4. Under **Team members**, make each member a **Manager** or **Member** of the branch.

Each card shows the branch's revenue and open deals (one amount per currency), contacts, upcoming bookings and no-show rate for the chosen **Period** (7, 30 or 90 days), plus a **Without a branch** card. To set the branch by hand, select contacts in **CRM → Customers** and use the **Branch** menu.

### What branch members see

- Owners and team admins see every branch.
- A member assigned to one or more branches sees only those branches' rows in the customers and contacts lists, deals (and kanban counts), store orders, quotes, appointments, the inbox, tickets and the insights customer lists. Inbox and tickets follow the customer's branch.
- A member with no branch assignment sees everything, as before.
- Managers can edit their own branch, but not delete it or change its team.

> **Note:** Branch-restricted members do not see conversations, tickets or quotes whose customer has no branch. Per-owner record access is a separate setting, see [Governance](/docs/guides/governance).

## Custom objects

**CRM → Custom objects.**

1. Click **New object**. Enter **Name (singular)** and **Name (plural)**, and a **Key** used in the API (a letter first, then `a–z`, `0–9`, `_`; it cannot be changed later). The key is filled in from the name; a name without Latin letters gets `object`, `object_2` and so on, and you can type your own.
2. Add **Fields** (1 to 40). Types: **Text**, **Number**, **Date**, **Choice**, **Money**, **File link**. Each can be **Required**. Pick the **Title field** shown as the record name. If you remove a field later, its values stay saved but hidden: add a field with the same name and type to see them again.
3. Under **Links**, choose whether records can link to a **Contact**, **Company** and/or **Deal**.
4. Open the object to add records with **New …**, or use **Import CSV**: columns named after the fields (or their keys), up to 20,000 rows. An `external_id` column updates matching records instead of adding new ones. Rows that cannot be saved are listed with the reason, for example a price that is not a number.

Deleting an object deletes all its records and cannot be undone.

## Customer insights

**CRM → Customer insights.** The page opens when your plan includes at least one of churn, RFM or photo matching, and shows a tab only for what your plan includes. The first time, click **Compute now**. Insights are then recomputed about once a day for accounts that used them in the last 30 days. **Refresh now** runs them at once (at most once a minute).

Insights use your orders (store, cash-on-delivery and WhatsApp catalog orders), chats, tickets and surveys. Only customers with at least one order are analysed.

| Tab | What it shows |
|---|---|
| **Overview** | **Next month forecast** with its 80% range, **Value at risk**, **Customers analysed**, **Predicted 12-month value**, monthly sales and **Why this number** |
| **At risk** | Customers with medium or high churn risk, riskiest first, with the main reasons |
| **Segments** | The 11 RFM segments with customers, spend and share of revenue |
| **Customer value** | Spent so far and predicted 12-month value per customer |
| **Photo matches** | Customer pictures and the catalog products they match |
| **No-show risk** | Upcoming appointments (next 14 days) with the highest no-show risk |

**Revenue forecast.** Usual sales (average of the last 3 full months of orders) + open deals expected to close by month end, each counted at its win probability + subscription orders due next month at current prices. Deals with no expected close date, or in another currency than your base currency, are listed in the reasons but not counted.

**Churn risk (0–100).** Points come from buying rhythm (late compared with the customer's own pace, a single old order, fewer orders than before), replies dropping or stopping, unresolved tickets, a missed ticket deadline and satisfaction scores. A recent order, a happy score or a chat this week lower it. 35+ is medium, 60+ is high. On **At risk**, select customers and use **Win back** (one manual win-back per customer per day; opted-out customers are skipped). Keep the page open until the progress bar is full: the result lists who was not reached and why, and those customers stay selected so you can try again the same day. You can also use **Mark at risk** to change their lifecycle stage.

**RFM segments.** Recency, frequency and money spent are scored 1–5 against your other customers, giving one of 11 segments: Champions, Loyal, Potential loyalists, New customers, Promising, Need attention, About to sleep, At risk, Can't lose them, Hibernating, Lost. **Create audience** on a segment card makes a saved segment for campaigns. **View contacts** opens the filtered customer list. In **Contacts → Segments** you can also build rules on *RFM segment* and *Churn risk*.

**Customer lifetime value.** Predicted 12-month value = average order × orders per year × (1 − churn risk).

**Settings** (edit rights):

| Setting | Default |
|---|---|
| Move high-risk customers to "At risk" (each night, only customers in the Customer, Repeat customer or VIP stage) | Off, threshold 70 (30–100) |
| Customer photos: **Off**, **Suggest products to the team**, or **Reply automatically with product cards** | Off |
| Products per photo | 3 (1–5) |
| Minimum match score: matches below it are shown but never sent automatically | 35 (5–95) |

**Photo matches.** When a customer sends a picture on WhatsApp, AI describes it and it is matched with your active catalog products by category, name, colour, material, brand, printed text and keywords (out-of-stock products rank lower). Photos are only read when the mode is on, your catalog has active products, and the picture was not taken as a payment receipt. In suggest mode your team sends the products with **Send … to customer** (only within 24 hours of the customer's last message). In automatic mode product cards are sent back and the bots stay quiet for that message; when no product matches (or the picture can't be read), the bots answer it as usual. Pictures over the monthly limit show **Monthly limit reached**. See [Commerce](/docs/guides/commerce) for the catalog.

**No-show risk** shows the rule-based score the appointments module already computes (past no-shows, late cancellations, ignored reminders, deposit, confirmation). See [Appointments](/docs/guides/appointments).

> **Note:** Churn risk and RFM segment are also stored on each contact, so you can filter **CRM → Customers** by **RFM segment** and **Churn risk at least**.

## Lead scoring

Each contact gets a **Lead score** of 0–100 from engagement: messages from them, writing recently, campaign reads, link clicks, store orders, having an e-mail, being a customer, unsubscribing (minus points) and AI buying intent. A blocked contact scores 0.

- Edit points, caps and on/off per rule in **CRM → Fields & scoring** (**Lead score rules**, **Restore defaults**).
- The score and its breakdown show on the customer profile. **Recalculate** updates it now. Otherwise it is updated shortly after the contact sends a message, and scores older than a week are refreshed gradually.
- Filter or sort **CRM → Customers** by score, or use it as a condition in [automation rules](/docs/guides/automation).

## In the mobile app

The WABEK app has Customer insights, Companies, Branches and Custom objects screens when your plan and permissions include them.

## Related pages

- [Companies API](/docs/api/crm-companies): list, create, upsert by domain, link contacts.
- [Custom objects and branches API](/docs/api/crm-objects-branches): define objects, records, branches and branch assignment.
- [Insights API](/docs/api/crm-insights): customer insights and the revenue forecast.
- [Deals, pipelines and tasks](/docs/guides/crm-sales) · [Growth tools](/docs/guides/growth) · [Team roles](/docs/guides/team-roles)
