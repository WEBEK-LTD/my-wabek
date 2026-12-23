---
title: "WhatsApp groups and Channels"
description: "Read your WhatsApp groups in their own inbox, post to several groups safely, add consenting members to contacts, and publish to your WhatsApp Channels."
section: guides
order: 15
slug: guides/whatsapp-groups
---

# WhatsApp groups and Channels

**CRM → WhatsApp groups** works with numbers linked by **QR code** (WhatsApp Web). It has four tabs:

| Tab | What it does |
|---|---|
| **Group inbox** | Messages members write in your groups, kept apart from customer chats. Reply to the group from here. |
| **Groups** | Every group the number is in: members, whether the number is an admin, who can post, and whether messages are kept. |
| **Sends** | One message to several groups, with its progress. |
| **Channels** | Post updates to WhatsApp Channels the number owns or administers. |

> **Note:** Groups and Channels are included from the **Starter** plan. Numbers connected through the Cloud API cannot read or post in groups.

## Getting started

1. Connect a number with a QR code under **Integrations → WhatsApp numbers**.
2. Open **CRM → WhatsApp groups** and press **Sync groups**. New group messages also add their group on their own.

Group messages never reach the shared inbox, never create contacts on their own, and bots and AI never answer in groups. On a plan without groups they are not kept at all.

## Sending to several groups

Press **Send to groups**, choose up to 50 groups, write the message and optionally attach a file. To keep your number safe:

- groups are served **one at a time, 8–15 seconds apart**;
- a number sends at most **200 group messages a day** (sends and replies together). What is left continues the next day;
- groups where only admins can post are offered only when your number is an admin there.

A number works on one send at a time: a second one waits until the first has finished. If a message could not be delivered, the **Sends** tab says why. You can stop a send that is still going there too.

## Adding members to contacts

On the **Groups** tab, press **Members** on a group. You see how many members there are, how many are already contacts, and how many hide their number (those cannot be added).

You must tick **These members agreed to be contacted by my business**. Only add people who gave you permission — for example, members who answered "yes" when you asked in the group. You can write how they agreed.

New contacts are tagged `group: <group name>`. The consent (group, who exported, when, your note) is saved on each contact as the custom field `wa_group_consent`, and every export is logged. Tick **Also tag members who are already contacts** to tag existing contacts too. Your plan's contact limit applies.

## Channels

Paste the channel link (**WhatsApp → the channel → Share → Copy link**) on the **Channels** tab. WABEK reads its name, followers and your number's role. Posting is possible when the number is the channel's **owner** or an **admin**; text, images and videos are supported.

## Team access

Team members need the **Channels** section (view to read, edit to send). Adding members to contacts also needs edit rights on **Contacts**. Members limited to some numbers only see those numbers.
