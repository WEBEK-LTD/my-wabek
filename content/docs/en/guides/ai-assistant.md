---
title: "AI assistant"
description: "Turn on AI auto-replies per number, write instructions, and hand conversations over to a human."
seo_description: "Let AI answer your WhatsApp customers: turn on auto-replies for each number, write good instructions, test the answers and hand the chat over to your team."
section: guides
order: 6
slug: guides/ai-assistant
---

# AI assistant

The **AI Auto-Reply** page turns on an assistant that replies to customers automatically, based on your instructions and the conversation history.

> **Note:** The number of monthly AI replies depends on your plan. If your plan includes no replies (value 0), the assistant does not run.

## Turning it on

1. Open **AI Auto-Reply**.
2. Choose the number under **Choose a WhatsApp number**. Settings are separate for each number.
3. Enable the assistant and fill in the settings:

| Setting | Description |
|---|---|
| Company or brand name | Your business name, used in the default instructions |
| System instructions | The instructions the assistant follows: who you are, what it answers, what it declines |
| Maximum reply length | Maximum reply length |
| Creativity | Lower values give more consistent replies, higher values more varied ones |
| Escalation words | Words that stop the assistant and notify you (default: `agent,human,انسان,موظف,بشري`). If you remove every word, no word hands a chat over |
| When your team replies | How long a customer waits for your team before the assistant answers again (default: 1 hour) |

4. Save.

If you write no instructions, the assistant acts as a polite general support assistant and replies in the customer's language.

## Writing good instructions

```
You are a customer service assistant for "Example Store". Reply briefly, in the customer's language.
Opening hours: Sunday to Thursday, 9 am to 5 pm.
Do not promise prices or discounts. If asked about a specific order, ask for the order number
and tell the customer that a member of staff will follow up.
```

## Handing over to a human

When the customer types one of the escalation keywords:

1. The assistant stops replying to that customer. The inbox shows **AI paused** above the conversation, and the contact's page shows **Auto-reply paused**.
2. You get a "Customer requested human agent" notification linking to the inbox.

To turn the assistant back on for that customer, press **Turn AI back on** in the conversation, or use the **AI auto-reply** switch on the contact's page. The same switch turns the assistant off for one customer.

## When your team replies

The assistant answers until somebody on your team replies to the customer, and then it stops in that conversation. It answers again only if the customer waits for the time you chose (1 hour by default) without a reply from your team. From then on it keeps answering until your team writes again.

- Replies from the dashboard and from the WABEK app count. On numbers linked with a QR code, replies typed in WhatsApp on the phone count too and appear in the inbox, for customers who are already in your contacts (a photo or file is noted without the file itself).
- Campaigns, automatic notifications and messages sent through the API do not stop it.
- While it waits, the inbox shows **AI paused · Your team is replying** above the conversation. Press **Turn AI back on** to let it answer at once. It also answers again once you mark the conversation as resolved.

## Testing

Type a sample question in the test chat next to the settings to see the reply before going live. It uses the settings on the page, even before you save them.

## When does the assistant reply?

The assistant replies only if the [chatbot](/docs/guides/chatbot) did not handle the message. On Cloud API numbers it replies inside the 24-hour window because the customer just messaged you.

> **Warning:** The assistant generates replies automatically and can make mistakes. Review conversations regularly, and never put confidential information in its instructions.
