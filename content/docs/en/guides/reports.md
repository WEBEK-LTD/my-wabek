---
title: "Reports, dashboards and goals"
description: "Sales reports, custom dashboards, the weekly report, the morning brief, sales goals, commissions and the leaderboard."
section: guides
order: 15
slug: guides/reports
---

# Reports, dashboards and goals

The **CRM** menu has five report pages:

| Page | What it is for |
|---|---|
| **Sales reports** | Revenue, pipeline, forecast, win rate, conversion and team performance for any period |
| **Dashboards** | Your own views built from a catalog of metrics, private or shared with the team |
| **Goals & commissions** | Targets per member or for the team, a leaderboard and commission statements |
| **My day** | The morning brief: what you (or your team) have to do today |
| **Report settings** | Your weekly report and morning brief subscriptions, and the account's report settings |

All figures come from your deals, pipelines, tasks, conversations, orders and appointments; there is nothing to set up before the first report. Dates and "today" follow the **account time zone**.

## Plans

| Feature | Free | Starter | Pro | Business |
|---|---|---|---|---|
| Sales reports: key figures, revenue by period, pipeline, forecast, lost reasons, comparison, CSV export | — | ✅ | ✅ | ✅ |
| Advanced reports: stage conversion, time in each stage, revenue by source, owner and product, team performance, owner and source filters, Excel export | — | — | ✅ | ✅ |
| Weekly report (email, WhatsApp, in-app, push) | — | ✅ | ✅ | ✅ |
| Morning brief and team brief | — | — | ✅ | ✅ |
| Custom dashboards (how many depends on your plan) | — | — | ✅ | ✅ |
| Goals, leaderboard and commissions | — | — | ✅ | ✅ |
| BI feeds for Looker Studio, Power BI and Excel | — | — | — | ✅ |

> **Note:** This is the default content of each plan. Pages your plan does not include show an upgrade screen, and the API answers `403` with `code: "plan_feature"`.

## 1. Sales reports

Open **CRM → Sales reports**. At the top, choose:

- **Period** — last 7, 30 or 90 days, this month, last month, this quarter, this year, last 12 months, or custom dates (up to 731 days).
- **Compare with** — the previous period (the same number of days just before), the same period last year, or no comparison. Each figure then shows its change in %.
- **Pipeline** — all pipelines or one.
- **Owner** and **Source** (advanced reports) — one team member, or deals from one source.

All deal figures follow every filter. Other figures follow what they can, and the report says next to them which filter does not apply:

- tasks, messages, conversations, first response and satisfaction follow **Owner**, but not **Pipeline** or **Source**;
- order sales and revenue by product always cover the whole account.

Charts group the period by day (up to 45 days), by week (up to 200 days) or by month.

### What each figure means

| Figure | Meaning |
|---|---|
| **Revenue won** | Value of deals marked won whose close date is in the period |
| **Deals won** | Number of those deals |
| **Win rate** | Won ÷ (won + lost), for deals closed in the period |
| **Average deal** | Revenue won ÷ deals won |
| **New deals** | Deals created in the period |
| **Open pipeline** | Value of all deals open **now**, by stage (not limited to the period) |
| **Weighted forecast** | Open value × win probability (the deal's own probability, else its stage's), by expected close month |
| **Order sales** | Value of Commerce orders created in the period, without new, cancelled and returned orders |
| **Open tasks** / **Overdue tasks** | Tasks open now, and those past their due time |
| **Lost reasons** | Deals lost in the period, grouped by reason (case is ignored) |
| **Sales cycle** | Average days from creation to won |

The advanced reports (Pro and Business) add:

| Section | Meaning |
|---|---|
| **Stage conversion** | For deals created in the period in one pipeline — the chosen one, or else your default pipeline: how many reached each stage (or a later one) and what share moved on |
| **Time in each stage** | Average and median days before deals left each stage (stage exits in the period), plus the deals waiting in it now |
| **Revenue by source** | The deal's source, or else the first ad or WhatsApp link that brought the customer |
| **Revenue by owner** | Revenue won per team member |
| **Revenue by product** | From confirmed Commerce orders in the period |
| **Team performance** | Per member: messages sent, conversations, average first response, deals won, revenue and satisfaction (CSAT) |

**Average first response** counts the first reply a person sent to a customer message within 24 hours. Automated replies (bots, AI, flows, ticket status messages) are not counted. **CSAT** is the share of 4- and 5-star survey answers.

### Several currencies

All amounts are shown in one **report currency**. By default it is your Commerce base currency (USD when Commerce is not set up); the owner or an admin can choose another one in **Report settings**.

Deals in other currencies are converted with the exchange rates of **CRM → Store settings → Currencies**. A deal in a currency that has no rate is still counted (deals won, win rate) but left out of the amounts; a notice on the report tells you how many. Orders use the rate stored on the day they were placed.

### Export

**Export** downloads what you see, with the same period and filters. If a figure does not follow a chosen filter, the file names it in the column `not_filtered_by`:

- **CSV** — key figures, revenue by period, pipeline by stage, forecast and lost reasons; with the advanced reports also stage conversion, time in each stage, revenue by source, owner and product, and team performance.
- **Full report (Excel)** — every section in one workbook (advanced reports).

## 2. Dashboards

**CRM → Dashboards** builds your own views. **New dashboard** starts from **Key sales figures** (a ready-made layout) or an **Empty dashboard**. Click **Edit layout** to add, resize and drag widgets, then **Save layout**.

A dashboard holds up to 24 widgets. Each widget has a **metric**, a way to **show** it, an optional title and its own settings. The form offers those the metric can use, and the line under a widget's title says what it covers:

- **Period** — every metric except Open pipeline, Weighted forecast, Open tasks and Overdue tasks, which show the state right now.
- **Compare with the previous period** — Revenue won, Deals won, New deals, Win rate, Average deal, Sales cycle and Order sales.
- **Pipeline** and **Source** — the metrics built from deals.
- **Owner** — the metrics built from deals, tasks, first response time, conversations and customer satisfaction.

Order sales and Revenue by product always cover the whole account.

| Metric | Show as | Needs advanced reports |
|---|---|---|
| Revenue won, Deals won, New deals | KPI tile, line chart, bar chart | No |
| Win rate, Average deal | KPI tile | No |
| Open pipeline | KPI tile, bar chart, pie chart, table | No |
| Weighted forecast | KPI tile, bar chart, table | No |
| Lost reasons | Pie chart, bar chart, table | No |
| Order sales, Open tasks, Overdue tasks | KPI tile | No |
| Sales cycle | KPI tile | Yes |
| Stage conversion | Funnel, table | Yes |
| Time in each stage | Bar chart, table | Yes |
| Revenue by source, Revenue by product | Pie chart, bar chart, table | Yes |
| Revenue by owner | Leaderboard, bar chart, table | Yes |
| First response time, Conversations handled, Customer satisfaction | KPI tile, leaderboard, table | Yes |

### Sharing and the default dashboard

| Setting | Effect |
|---|---|
| **Who can see it: Only me** | Private to the person who created it |
| **Who can see it: Everyone with access to reports** | Shared with the team |
| **Default dashboard for** | Owner, Admin, Agent and/or Viewer open this dashboard first. Shared dashboards only; one dashboard per role |

The creator can edit a dashboard. The owner and admins can also edit shared dashboards and choose the default dashboard per role; only the creator can make a shared dashboard private again. Everyone else sees shared dashboards as view only. When no default is set for your role, your own first dashboard opens.

Every dashboard counts toward your plan's limit, private ones too. The owner and admins see the private dashboards of others at the end of the page (name, creator and date only): they can delete them to free up space, not open them.

After a change to a smaller plan, widgets that need the advanced reports stay on the dashboard, locked, and come back with the plan.

## 3. Weekly report

Every week, a summary of the previous full week (Monday to Sunday):

- new leads (contacts created), deals won, revenue won, average first response and the top agent (most revenue);
- a **Needs attention** list: customers waiting for a reply, overdue tasks, deals past their expected close date and deals stuck in their stage.

Each person subscribes for themselves in **Report settings**:

1. Under **My summaries → Weekly report**, turn on **Send it to me**.
2. Choose the day and the time (default: Monday at 08:00), your time zone and the language (default: your profile language; Arabic, English, French or Turkish).
3. Choose the channels: **In the app (bell)**, **Email**, **WhatsApp to my number** and/or **Mobile push** (WABEK mobile app).
4. For WhatsApp, enter **your own** WhatsApp number in international format, then click **Save**.

**Preview last week** shows the email and WhatsApp versions built from last week's numbers, without sending anything. Under each subscription you see when it was last sent and, for each channel that did not get it, why: for example no phone signed in to the app, or no approved template outside the 24-hour window.

The weekly report is available to the account owner and to members with access to the reports section. If the hour is missed, the report is still sent later the same day, never twice.

### Weekly report on WhatsApp

The report is sent from the account's number (the one chosen in Report settings, otherwise the first connected number) to your number, and counts against your plan's message limit like any other message.

- **WhatsApp Web numbers** send the full text.
- **Cloud API numbers** send the full text inside the 24-hour window. Outside it, only an approved template can be sent: create a **Utility** template in WhatsApp Manager (or with the template assistant), then the owner or an admin enters its name and language code in **Report settings → WhatsApp templates (Cloud API)**. Without a template, the WhatsApp message is skipped and the subscription shows why.

The template body must use exactly six variables, in this order:

| Variable | Value |
|---|---|
| `{{1}}` | Period (for example "7–13 Dec 2026") |
| `{{2}}` | New leads |
| `{{3}}` | Deals won |
| `{{4}}` | Revenue (with currency) |
| `{{5}}` | Average first response |
| `{{6}}` | Top agent |

Suggested body:

```
Your weekly sales report for {{1}}:
New leads: {{2}}
Deals won: {{3}}
Revenue: {{4}}
Average first response: {{5}}
Top agent: {{6}}
Open WABEK for the details.
```

The template version does not include the "Needs attention" list.

## 4. Morning brief

**CRM → My day** shows what you have today:

| Figure | Meaning |
|---|---|
| **Tasks** | Your open tasks due today, plus overdue ones |
| **Overdue** | Tasks past their due time |
| **Appointments** | Today's appointments of the staff member linked to you (**Appointments → Staff → Team member**); the account owner also sees those without a linked team member |
| **Hot leads** | Your contacts with a lead score at or above the hot lead score (default 60) that are not customers yet |
| **Waiting for a reply** | Your open conversations whose last message is from the customer and older than the waiting time (default 60 minutes) |

The owner and admins see the **team brief**: the team's totals (including unassigned conversations waiting for a reply) and up to **three suggested actions**, chosen by fixed rules, strongest first — reply to waiting customers (or reassign them when one person holds most of them), clear overdue tasks, follow up hot leads, move deals stuck in their stage, update deals past their expected close date, and help a member far behind their goal. When nothing is urgent, it says so.

To receive it every morning, open the subscription from **My day** (or **Report settings → My summaries → Morning brief**), turn on **Send it to me** and choose the time, the language and the channels: **In the app (bell)**, **Mobile push** and/or **WhatsApp to my number** (there is no email version). Every active member can subscribe.

### Morning brief on WhatsApp

The same rules as for the weekly report apply (the account's number, your own number, a template outside the 24-hour window on Cloud API). The template body uses six variables, in this order:

| Variable | Value |
|---|---|
| `{{1}}` | Your name |
| `{{2}}` | Tasks (today + overdue) |
| `{{3}}` | Overdue tasks |
| `{{4}}` | Appointments today |
| `{{5}}` | Hot leads |
| `{{6}}` | Waiting for a reply |

Suggested body:

```
Good morning {{1}}! Here is your day:
Tasks: {{2}} ({{3}} overdue)
Appointments: {{4}}
Hot leads: {{5}}
Waiting for a reply: {{6}}
Have a great day.
```

For the owner and admins, the numbers are the team totals. The suggested actions are only in the text version.

## 5. Goals, leaderboard and commissions

Open **CRM → Goals & commissions**.

### Goals

A goal is for **one member** or the **whole team**, on one measure:

| Measure | Counts |
|---|---|
| Revenue | Value of deals won (by close date), in the report currency |
| Deals won | Number of deals won |
| New deals | Deals created |
| Messages sent | Messages a person sent from the inbox |
| Conversations | Different customers a person replied to |

A revenue goal keeps the currency it was set in. If you change the report currency later, the target is converted for the comparison. Without an exchange rate between the two, the goal stays in its own currency and counts only the deals in it; the card says so.

Only replies a person typed count as messages and conversations, not automatic texts. Deals count for their owner (deals without an owner count for the account owner). The period is this week, month, quarter or year, or custom dates (up to a year).

Each goal shows the progress in %, the share **expected by today** (the part of the period already passed), the projected result and its pace: **Reached**, **Ahead** (10 points or more above the expected share), **On track** (within 10 points), **Behind**, **Missed** or **Not started**. The team brief warns about a member who is 20 points or more behind.

### Leaderboard

Ranks the active members by revenue, deals won, new deals, messages sent or conversations over the period you choose. Equal values share a place.

### Commissions

A **commission plan** applies to the members it names; a plan that names nobody applies to everyone else.

| Type | How it is computed |
|---|---|
| **Percent of won value** | Rate % of each won deal |
| **Tiers** — *Each part at its own rate* (marginal) | Each part of the period's won total earns its own tier's rate, like tax brackets |
| **Tiers** — *Reached tier applies to all* (flat) | The tier reached by the period's total applies to the whole total |
| **Per product** | Items of the deal's accepted quote that match a product **by name** earn that product's rate (or a fixed amount per unit); the rest of the deal value earns the plan's default rate |

Example with the tiers "from 0: 2%" and "from 10,000: 5%" and 15,000 won in the month: marginal = 10,000 × 2% + 5,000 × 5% = **450**; flat = 15,000 × 5% = **750**. Tier commission is spread over the deals in proportion to their value.

For **per product**, the newest accepted quote of the deal is used, and names are compared ignoring case and extra spaces.

The **statement** lists a member's won deals of a calendar month (this month or last month, in the account's time zone) with the rule and the commission of each, the total and the effective rate. Deals in a currency without an exchange rate are left out, and a notice counts them. Every member can see their own statement. People who left the team or are suspended stay in the list, marked as inactive, for the months in which they won deals or were paid.

The owner or an admin clicks **Mark as paid** to record a payout of the deals that are still open (and can undo it). A deal is paid once: deals won after a payout stay under **Still to pay** and go into the next payout, and paid deals keep the numbers they were paid with. With tiers, the open deals earn what the month's total earns on top of the part already paid.

## 6. Report settings

The owner and admins set, for the whole account:

| Setting | Description |
|---|---|
| Report currency | Three-letter code. Default: the Commerce base currency |
| WhatsApp number | The number that sends weekly reports and briefs |
| Weekly report template / Morning brief template | Name and language code (for example `en`, `ar` or `en_US`) of the approved Cloud API templates |
| Waiting time | Minutes after which a customer counts as "waiting for a reply" (5–10,080, default 60) |
| Hot lead score | Lead score from which a contact counts as a hot lead (1–100, default 60) |

On the Business plan, the **BI connectors** card shows the addresses of the JSON / CSV datasets and of the OData feed. See [Reports API for BI tools](/docs/api/reports).

## Team access

In **Settings → Team**, the section **Sales reports, dashboards, goals and commissions** can be hidden, view-only or editable for each member. The **Marketing** and **Support** presets include view access.

| Action | Who |
|---|---|
| Open sales reports, dashboards, goals, the leaderboard and any member's statement | View access |
| Create dashboards, goals and commission plans | Edit access |
| Change report settings, mark statements as paid, choose the default dashboard per role, edit other people's shared dashboards | Owner or admin |
| Weekly report | Owner, or members with view access |
| Morning brief, **My day**, your own commission statement | Every active member |

See [Team and roles](/docs/guides/team-roles).

## API

Send your sales data to Looker Studio, Power BI or Excel: [Reports API for BI tools](/docs/api/reports).
