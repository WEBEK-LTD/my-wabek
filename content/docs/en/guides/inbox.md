---
title: "Inbox and team"
description: "Receive and answer conversations, assign them to teammates, and organize them with statuses and priorities."
section: guides
order: 1
slug: guides/inbox
---

# Inbox and team

The **Live Chat** page is the shared inbox for all your numbers. Incoming messages arrive in real time, and your teammates can reply from here.

## Switching between numbers

If you have more than one number, each number has its own inbox. Pick the number from the inbox list at the top of the page. WABEK remembers the last inbox you opened.

## Replying to a conversation

1. Select the conversation from the list.
2. Type your reply, or insert a **quick reply** with the quick-replies button. See [Quick replies](/docs/guides/quick-replies).
3. To attach a file, click the attachment button. Pictures, videos and audio can be up to **16 MB**, documents up to **50 MB**. HEIC photos and MOV videos are not supported: save them as JPG or MP4 first.
4. Click **Send**.

If a message could not be delivered, the reason is written under it.

What you type, an internal note or a file you chose stays with its conversation: open another one, and it is still there when you come back.

> **Note:** On Cloud API numbers, if the customer is outside the 24-hour window, free text is not sent and you see "Outside 24h window — customer must message first". Wait for the customer to message you, or reach them with an approved template. See [24-hour window](/docs/getting-started/messaging-window).

### Sending an approved template

When the 24-hour window of a Cloud API number is closed, click **Templates** above the text field, choose a template, fill in its values, check the preview and send it.

- A template that starts with an image, a video or a document needs the file: choose it (JPG or PNG up to 5 MB, MP4 or PDF), or paste a public `https://` link to it.
- A variable in the header, and the end of a button's link when it changes with every message, each have their own field.
- Templates that need a map location, a code to copy, a form, catalog products or several cards stay in the list with the reason, but cannot be sent from the inbox.

### When the number is not connected

A reply goes out from the number the customer wrote to. If that number is disconnected or was removed, nothing is sent and a notice above the text box says so. Reconnect the number from the notice, or choose another of your numbers to send from. The customer then gets your message in the chat with that number, and the conversation continues there.

## What appears in a conversation

- Texts, photos, voice notes, files and locations appear as messages. A shared contact card or a poll appears as a short text, and the bots leave it to your team.
- Reactions, deleted messages, votes in a poll and missed calls add no message, and no bot answers them.
- When a customer edits a message, the new text replaces the old one and the message is marked **Edited**.
- **Hidden number:** WhatsApp can hide a customer's phone number. You can read and answer the chat as usual, but campaigns leave this contact out, because there is no number to send to. When WhatsApp shares the number, WABEK adds it to the contact by itself.

## Organizing conversations

| Property | Values |
|---|---|
| Status | `open`, `pending`, `resolved`, `spam` |
| Priority | `low`, `normal`, `high`, `urgent` |
| Assignee | The account owner, any team member, or a linked sub-account |
| Tags | Free-text list |
| Notes | Internal note up to 5,000 characters, never shown to the customer |

When a customer writes in a resolved or pending conversation, it becomes `open` again. Conversations marked `spam` stay there.

Two people can work on the same conversation: tags you both add are all kept, and if a colleague changed the note while you were writing, you see both versions and choose.

Use the status filter at the top of the list to show only open conversations (the default) or any other status.

## Working as a team

1. Invite teammates from the **Team** page. See [Team and roles](/docs/guides/team-roles).
2. For each member, choose which inboxes (numbers) they can access, or leave it empty to give access to all inboxes.
3. Assign each conversation to the member responsible for it.

**Team → Performance** tracks the messages each member has sent.

## Blocking a contact

On the contact's page, click **Block Contact**. Any send to a blocked contact from the inbox, campaigns, API endpoints and integrations is refused.
