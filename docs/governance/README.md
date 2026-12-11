# Governance (crm/governance) — developer notes

Roadmap #99 record access, #100 audit trail + consent, #101 login security,
#102 backups / restore / retention, #105 workspaces + agency mode.
Code: `lib/governance/*`, `pages/api/governance/*`, `pages/api/auth/sso/*`,
`pages/api/v1/governance/*`, `pages/dashboard/{record-access,audit-log,privacy,security,backups,workspaces}.tsx`,
`components/governance/*`. Migrations `240_governance_core.sql`, `241_governance_plans.sql`.

## Compatibility contract (auth paths)

Everything is **off by default** and fails **open** to the previous behaviour:

| Path | Change | When nothing is configured / tables missing |
|---|---|---|
| `lib/auth.ts signToken` | adds `sid` (session id) and `ws` (client workspace) claims only when given | old tokens (no sid) verify exactly as before |
| `lib/auth.ts issueSession` | inserts an `auth_sessions` row; optional `{ req, method, ws }` | table missing → token without sid |
| `lib/auth.ts getAuthUser` | (1) a sid whose row is revoked → 401 `session_revoked` (looked up in parallel with the user row, 15 s cache); (2) IP allow-list of the account (30 s cache); (3) `ws` claim + active `workspace_links` row → acts as a member of the client | unknown sid / lookup error → allowed; no settings row → allowed; no link → own account |
| `lib/auth.ts bumpTokenVersion` | also marks every session row revoked | no table → unchanged |
| `lib/auth-flows.ts requireSecondFactor` | sign-in guard (IP allow-list, "SSO required" for members) + 2FA enforced for members (`new_device` minimum) | defaults → identical |
| `lib/api-key-auth.ts authenticateApiKey` | IP allow-list for keys only when the owner ticked "also apply to API keys" | identical |
| `pages/api/mobile/session.ts` | the refreshed token keeps `sid` / `ws` | identical |

Settings only take effect while the account's plan includes them
(`effectiveSettings`): a downgrade switches enforcement off rather than
locking people out. Tests: `tests/governance/auth-compat.test.ts` (no
migration) and `tests/governance/auth-paths.test.ts` (migration applied), both
against an in-memory PostgREST (`tests/governance/fake-postgrest.ts`).
Run with `npm run test:governance`.

Lock-out protection: the IP allow-list cannot be saved if it would block the
person saving it; the owner is exempt by default; owners get an email
recovery link (`POST /api/governance/security/ip-recovery`, signed, 30 min);
"SSO required" never applies to the owner.

## Record scopes (#99)

`lib/governance/scope.ts` — `recordScopeFor(user)` / `apiRecordScope(auth)` →
`applyScope(query, scope, SCOPE_COLUMNS.x)` for lists and
`outOfScope(user, entity, id)` / `rowInScope` for detail endpoints (404).
Owners / team admins / accounts with the feature off → `{ mode: 'all' }`
without any query. Wired: CRM deals (dashboard + v1 incl. notes), CRM
customers list + contact 360 (index, timeline, score) + v1 contact, CRM tasks
(dashboard + v1), helpdesk tickets (dashboard list/counts/detail/comments +
v1), commerce orders (list/counts/detail). Not wired yet: appointments
(ownership is by staff, not by member), inbox contacts list
(`/api/contacts`), deal kanban stage counts.

## Audit / recycle bin hooks

`audit()` / `auditChange()` / `governDelete()` in `lib/governance/audit.ts`,
called from: CRM deals (create/update/delete, dashboard + v1), CRM contact
PATCH, contacts PUT/DELETE, CRM tasks PATCH/DELETE, tickets PATCH/DELETE, team
member role/permission changes and removal, contacts export, and every
governance endpoint (settings, consent, DSR, sessions, backups, restore,
retention, workspaces, SSO sign-in). Consent: `lib/opt-out.ts
onSubscriptionChanged` (STOP/START keywords, dashboard toggle, API).

## Environment / app settings

No new required env vars. Uses existing ones: `JWT_SECRET` (state signing),
`RESELLER_SECRETS_KEY` (encrypts the SSO client secret; falls back to a key
derived from the JWT secret), `NEXT_PUBLIC_APP_URL` (SSO redirect URI and
email links), SMTP settings (invitation / recovery emails), `CRON_SECRET`
(hourly `netlify/functions/governance-runner.mts` → `/api/cron/governance`).
SSO uses each account's own OIDC app (client id / secret entered in the
dashboard); the redirect URI to register is `<app>/api/auth/sso/callback`.

## Remaining path / next steps

- **SAML**: not built. `@node-saml/node-saml` would fit (maintained, XML
  signature validation) but adds an XML-DSig stack to the auth path; Google
  Workspace and Entra ID both offer OIDC, which is built. Next step: a
  `sso_protocol` column + SP metadata endpoint + ACS route reusing
  `finishSso`'s member matching.
- **SSO JIT provisioning / SCIM**: SSO only signs in existing members.
- **Full multi-workspace model (#105)**: delivered as linked separate
  accounts (each keeps its own data, numbers, plan and billing) with delegated
  access through the session's `ws` claim. A single login owning several
  workspaces natively would need a `workspaces` table, `workspace_id` on
  every tenant table (today all rows are scoped by `user_id` = owner) and a
  migration of all queries — too invasive for one PR. The `ws` claim and
  `workspace_links` are the seam for that later step. Agency users inside a
  client act as a member of the client (role from the link): owner-only pages
  (billing, team) stay the client's.
- **Session list** shows sessions issued after this deploy; older tokens are
  still ended by "log out everywhere" (token_version).
