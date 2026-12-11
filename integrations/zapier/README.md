# WABEK for Zapier

Zapier Platform CLI app (not published, not installed in this repository).

* Auth: the account's WABEK API key (Settings → API keys) with the `hooks`
  permission, plus `contacts:write`, `crm:write` and `send` for the actions.
  Sent as `X-API-Key`. Connection test: `GET /api/v1/hooks/me`.
* Triggers: REST hooks. Subscribe `POST /api/v1/hooks`
  `{ event, target_url, source: "zapier" }`, unsubscribe
  `DELETE /api/v1/hooks/{id}`, sample / poll `GET /api/v1/hooks/samples?event=`.
  Deliveries are `{ event, created_at, data }`; `perform` flattens them the
  same way as the samples (`lib/automation-hooks/catalog.ts` flattenEventData).
* Actions: the existing public endpoints (`/api/v1/contacts`,
  `/api/v1/crm/deals`, `/api/v1/crm/tasks`, `/api/v1/send`).

Publish (owner, once): `npm i -g zapier-platform-cli && cd integrations/zapier && npm i && zapier login && zapier register "WABEK" && zapier push`.
Run the offline unit test: `npm test` (no network, no Zapier account).
