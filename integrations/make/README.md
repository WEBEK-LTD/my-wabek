# WABEK for Make (custom app)

Definition files for a Make custom app (Make → Custom apps → Create app, then
paste each component). Not published.

| Component | File |
|---|---|
| Base | `base.imljson` |
| Connection `wabek` (API key + address) | `connections/wabek.parameters.imljson`, `connections/wabek.api.imljson` |
| Webhook `wabek_event` (dedicated, attached) | `webhooks/wabek_event.*.imljson` |
| Instant trigger "Watch events" | `modules/watch_events.json` |
| Actions | `modules/upsertContact.json`, `createDeal.json`, `createTask.json`, `sendMessage.json` |

Attach = `POST /api/v1/hooks { event, target_url: webhook.url, source: "make" }`
(stores the returned id as `externalHookId`), detach =
`DELETE /api/v1/hooks/{externalHookId}`. The API key needs the `hooks`
permission (and `contacts:write` / `crm:write` / `send` for the actions).

verify: IML function names (`merge`, `omit`) and the webhook component split
(`api` / `attach` / `detach` / `parameters`) follow Make's Custom Apps docs;
check them in the Make app editor when creating the app.
