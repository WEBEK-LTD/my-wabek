---
title: "Quick setup and industry templates"
description: "The 5-minute setup guide, ready-made industry templates, lifecycle wording and sample data you can remove in one click."
section: guides
order: 15
slug: guides/setup-and-templates
---

# Quick setup and industry templates

## The setup guide

New accounts open the **setup guide** right after sign-up. You can reopen it any time from **Home → Setup guide**. It has five steps:

1. **Your industry** — used to suggest the right template.
2. **Connect a number** — opens **Numbers**, where you connect the WhatsApp Cloud API or link WhatsApp Web with a QR code.
3. **Import contacts** — opens the contact importer (CSV or Excel).
4. **Invite your team** — opens **Team**.
5. **Pick a template** — previews and applies the template for your industry.

A step counts as done when the thing really exists in your account (a connected number, at least one contact, a team member, an installed template). You can skip any step and come back later. The home page shows your progress until every step is done or you hide the checklist.

Only the account owner or a team admin can change the setup. Other team members can see it.

## Sample data

On the **Import contacts** step you can add a few sample contacts and deals to try the CRM before your own data is in.

- Every sample contact's name ends with "(sample)" in your language, and sample deals show a **Sample** badge on the board.
- Sample contacts are opted out and use the reserved `+999` prefix, so no campaign, automation or reply can ever message them.
- **Remove sample data** (in the setup guide or on the home page) deletes all of it in one click. Your own contacts and deals are never touched.

## Industry templates

**CRM → Industry templates** has ready-made setups for real estate, clinics, courses and education, restaurants, car dealers, gyms, online stores, agencies and salons. A template can add:

| What | Where it goes |
|---|---|
| A pipeline with stages | **CRM → Pipelines** |
| Contact fields (e.g. budget, property type) | Custom fields of your contacts |
| Lifecycle wording (e.g. "Inquiry" instead of "Lead") | Shown wherever the lifecycle stage appears |
| Suggested tags | Used by the template's automations |
| Quick replies | **Automation → Quick replies** |
| WhatsApp message templates | Opened in the **template assistant** for review and Meta approval |
| Keyword automations | **Automation → Flows**, installed **paused** |
| Appointment services | **CRM → Appointments → Services** (when your plan includes appointments) |
| Help articles | **CRM → Knowledge base**, as **drafts** |

### Preview first

**Preview** shows every item and what applying will do with it:

- **New** — it will be created.
- **Exists — kept as is** — you already have something with the same name (a pipeline, a field key, a quick-reply shortcut, a service or an article title). It is not changed or duplicated.
- **Saved** — kept with the template: tags, message templates, and automations when your plan does not include automations yet. Apply the template again after upgrading to install them.
- **Skipped** — your plan does not include it, or a plan limit (pipelines, custom fields, articles) is reached.

Pick the language of the template (English, Arabic, French or Turkish) before applying. Once installed, the template keeps that language.

### Apply again safely

Applying twice never creates duplicates. If you deleted something the template created, applying again recreates only that item.

### Uninstall

**Uninstall** removes only what the template created **and** you have not used or changed:

- a pipeline is removed only if it has no deals;
- a field only if no contact has a value in it;
- a quick reply, automation or article only if it is unchanged (and the automation never ran and is still paused, the article still a draft);
- a service only if it has no appointments.

Everything else stays, as do all contacts, deals and your lifecycle wording. The result tells you how many items were removed and how many were kept.

## Plans

Industry templates and the setup guide are available on every plan. What a template can add depends on your plan: for example, appointment services need a plan with appointments, and automations need a plan with automation flows.

Developers can list, preview and apply templates with the [Industry templates API](/docs/api/templates).
