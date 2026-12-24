---
title: "Test sandbox"
description: "Run a journey, automation flow or chatbot against a simulated contact: nothing is sent, the clock can be fast-forwarded, and runs can be saved as test cases."
section: guides
order: 16
slug: guides/sandbox
---

# Test sandbox

**CRM → Test sandbox** runs a journey, an automation flow or a chatbot against a made-up contact in a phone-like chat. **Nothing is sent and nothing is written** — tags, deals, tasks and webhooks are shown as notes in the chat instead of happening.

> **Note:** The sandbox is included in the **Pro** and **Business** plans. The journey builder's own **Test** panel works wherever journeys are available.

## Run a test

1. Pick what to test: a journey (its current **draft**, so you can test before publishing), an automation flow or a chatbot.
2. Adjust the **Contact** tab: name, phone (it sets the time zone and country rules), email, lifecycle stage, tags, custom fields (`city=Riyadh`) and the segments the contact is in.
3. Type a reply as the contact, add an **event** (order paid, deal won, form submitted, tag added, API event) or **fast-forward** the clock (+1 hour, +1 day, +1 week, or straight to the next scheduled step).

For journeys, **Apply quiet hours & caps** uses your real sending rules, so you can see a message postponed to the morning or by a frequency cap.

## Step by step

Every reply, event and fast-forward is a step. Use the slider (or the arrows) to go back to any step: the chat, the **Trace** (each step entered, branch taken, wait, skip or postponement, with the reason) and the **Variables** (journey variables and the contact's fields) show the state at that moment. In the builder, hovering a trace line highlights the step on the canvas.

## Checks and saved tests

In **Checks**, add what must be true at the end of the run: a message contains a text, no message contains a text, a step is (or is never) reached, the journey ends as converted / completed / exited, the contact has (or does not have) a tag, a field equals a value, or at least / at most N messages (0 to 500). Each check shows pass or fail and the actual value.

**Save as test** keeps the contact, the script, the checks, the **Apply quiet hours & caps** switch and the time of day of the run, so a test gives the same answer whenever you run it. Run saved tests again after every change from the **Saved tests** tab.

## Test on your own phone

**Send to my phone** sends one real WhatsApp message of a step — filled in with the test contact — to the number in **Settings → Profile**, and to nobody else. Test sends are limited per day by your plan (Pro 20, Business 100) and to 5 a minute. On the WhatsApp Cloud API, send any message to your business number first so the 24-hour window is open.

## What is simulated

- **Journeys** run through exactly the same engine as live journeys, with simulated actions and a virtual clock.
- **Automation flows** and **chatbots** use their engines' own rules (trigger matching, conditions, buttons, `{{variables}}`, delays). In the sandbox only the selected flow or bot runs, as if it were the only one.
