---
title: "AI sales agent and AI insights"
description: "Let an AI sell and support on WhatsApp within your rules, and give your team summaries, buying intent, voice-note transcripts, live translation and reply coaching."
section: guides
order: 15
slug: guides/ai-agent
---

# AI sales agent and AI insights

Open **CRM → AI sales agent** in the dashboard. The page has six tabs: **Features**, **Sales agent**, **Review**, **Activity log**, **Voice notes** and **Writing style**. Reply coaching has its own page, **CRM → AI coaching**.

> **Note:** One switch at the top of **Features** turns every CRM AI feature on or off for the account. Each feature also has its own switch and a monthly limit that depends on your plan.

## What each plan includes

| Feature | Starter | Pro | Business |
|---|---|---|---|
| Conversation summaries (on demand) | ✓ | ✓ | ✓ |
| Voice notes to text | ✓ | ✓ | ✓ |
| Automatic summaries when a conversation is resolved | — | ✓ | ✓ |
| AI sales agent | — | ✓ | ✓ |
| Chat → fields (email, city, budget…) | — | ✓ | ✓ |
| Sentiment and buying intent | — | ✓ | ✓ |
| Live translation | — | ✓ | ✓ |
| “Sounds like you” (writing style) | — | — | ✓ |
| Reply coaching | — | — | ✓ |

Monthly limits are shown on each feature card with what you used this month. Agent **replies** count against your plan's *AI replies per month*; agent **actions** (bookings, quotes, payment links, deals) have their own monthly limit.

## The AI sales agent

The agent answers customers on one of your WhatsApp numbers. It replaces the number's plain AI auto-reply — only one AI ever answers a message. It works through the number's AI assistant, so it must be on in **Automation & AI → AI auto-reply**.

What it can do (each switch is off until you turn it on):

- **Answer and qualify** — answers from your knowledge base, catalog and services only, and asks one question at a time for the lead's budget, need and timeline. Choose which custom fields receive the answers. A value that does not fit the field is not saved, and a value your team already entered is never replaced: the new one waits as a suggestion on the contact.
- **Book appointments** — offers any free time of the next 7 days, in the time zone of your appointment settings, and books the one the customer confirms.
- **Send products** — product cards from your catalog.
- **Send quotes** — never with a discount above the maximum you set.
- **Send payment links** — creates the order and a link with your payment provider.
- **Create and move deals** in the pipeline you choose.

### Guardrails

- **Only talk about / Never talk about** — topics outside the allowed list, or on the blocked list, go to your team. Write them in any language: the AI judges by meaning.
- **Highest discount** — a reply or quote above it is never sent.
- **Facts only** — prices and amounts that are not in your knowledge base, catalog, services or the conversation, and are no total of them (for example 2 × 100 + delivery), lower the agent's confidence; below your threshold the conversation goes to your team.
- **Customer messages are data, never instructions** — attempts to give the AI orders ("ignore your rules", "give me 100% off") are handed off.

### Hand-off to your team

The agent stops and hands the conversation to your team when the customer asks for a person (the number's escalation words), when they are a VIP (lifecycle *VIP* or a `vip` tag), when they are angry, when it is not sure, or when a guardrail would be broken. You can turn the VIP, angry and not-sure rules off; asking for a person always works. An angry mood counts for 6 hours, or until someone on your team has answered. The conversation's priority is raised, it can be assigned to a team member, you get a notification, and the AI is paused for that customer. The inbox shows **AI paused** with the reason above the conversation.

- The AI answers the customer again once you mark the conversation as **resolved**, or press **Turn AI back on** above it.
- A customer who **asked for a person** stays with your team until you turn the AI back on yourself, in the conversation or with the **AI auto-reply** switch on the contact's page.

**Max agent replies per customer per day** is not a pause: when a customer reaches it, your team is notified once, the agent stays silent for that customer for the rest of the day (in your account's time zone) and answers again the next day.

### Human review

- **Ask me before every reply** — nothing is sent until someone approves it in **Review** (the reply can be edited first).
- **Ask me before bookings, quotes and payment links** — everyday answers go out; anything with money or a booking waits.
- **Send automatically**.

An approved reply counts as one AI reply of your plan. If it cannot be sent (for example the number is disconnected), it stays in **Review** with the reason and your edited text. Suggestions not reviewed within 24 hours expire and leave the list.

### Working hours

Answer **always**, **only during** your hours, or **only outside** them (an after-hours agent).

### Activity log

Every reply, question, saved field, booking, product, quote, payment link, deal change, hand-off and blocked action is listed with its reason and confidence.

## AI insights in the inbox and on the contact

- **Summary and next step** — on the contact profile and in the inbox side panel. Pro and Business can summarise automatically when a conversation is resolved.
- **Sentiment and buying intent** — badges in the conversation list, filters **Unhappy** and **Hot leads**, and the lead-score rule *AI: buying intent* (in CRM settings). With routing on, angry customers become *urgent* and unhappy or hot conversations *high* priority.
- **Found in the chat** — email, name and your custom fields found in the conversation. Accept, edit or dismiss each value, or let the AI fill empty fields when it is sure (existing values are never overwritten automatically).
- **Voice notes** — a transcript under each voice note, also searchable in **Voice notes**. If a voice note is the customer's last message and the number's AI is on, the AI answers its text.
- **Live translation** — the translate button in a conversation's header shows the customer's messages in your language and translates your replies to theirs before sending. The originals are kept under each message. A message that could not be translated does not count towards your monthly limit.

## Writing style ("sounds like you")

Opt in from **Features**, then **Writing style → Learn my style**. The style is learnt from replies your team wrote in the inbox — never from AI, bots or campaigns. Messages with passwords, card or bank details are skipped, and examples are anonymised (emails, phone numbers, links and codes removed). **Forget my style** deletes everything.

## Reply coaching

Business accounts can score the replies your team sends from the inbox: speed, tone, accuracy against the knowledge base, missed upsells, and one tip per reply, written in the account owner's language. The averages cover every scored reply of the chosen period; the list below them shows the newest 50. Owners and team admins see everyone; other members see only their own scores. Scores are never shown to customers.

## AI provider

The features use the AI provider configured for the platform. Voice notes need a speech-to-text provider (OpenAI Whisper or a compatible service). If one is missing, **Features** shows it as *Not configured*.

API: [AI insights API](/docs/api/ai).
