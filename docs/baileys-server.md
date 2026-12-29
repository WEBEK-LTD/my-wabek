# WABEK Baileys Server

WhatsApp Web (QR) server for WABEK using Baileys 7 (Node.js 20 or newer). It runs on our own
cPanel/WHM server at `https://wa.webek.org`; Railway still works as a fallback.

## Directory

```
wabek-baileys/
├── server.js       ← HTTP API and WhatsApp connections
├── messages.js     ← What an incoming message says and who wrote it
├── package.json, package-lock.json
├── deploy/remote.sh ← Installs it on our server
├── railway.json
└── sessions/       ← Created at runtime, not committed
```

## Our own server

GitHub → Actions → **WhatsApp Web server** (`.github/workflows/wa-web-server.yml`). The secrets it
needs are listed at the top of that file. A push to `main` that touches `wabek-baileys/` runs
`install`; it restarts the server only if it was already running.

Moving from Railway (never run both at once: they push each other's numbers offline):

1. Run `install`. The log must say `DNS ok` and `SSL certificate ok`; the server is not started yet.
2. Railway → wabek-baileys → stop the service (do not delete it yet) and turn off its automatic deploys.
3. Run `start`. The log prints how many sessions are connected and the answer of `/health`.
4. Netlify → `WA_WEB_SERVER_URL` = `https://wa.webek.org`, then deploy the site again.
5. Send and receive a message from a real phone. A number that stays offline is linked again.

Going back: run `stop`, start the service on Railway, set the old `WA_WEB_SERVER_URL`, deploy again.

A failed send is answered with `detail` (WhatsApp's own reason); it is in the site's function log and,
in full, under `logs` here.

## Railway setup (fallback)

Set **Root Directory** to `/wabek-baileys` in Railway settings.

### Environment Variables

| Variable | Description |
|---|---|
| `SERVER_SECRET` | **Required.** Long random shared secret (must match `WA_WEB_SERVER_SECRET` in Netlify). If it is missing, short or still `change-this-secret` the server warns at startup and every hour. |
| `WABEK_EVENTS_URL` | e.g. `https://waabek.com/api/whatsapp/wa-web-events` |
| `WABEK_EVENTS_SECRET` | Same as `SERVER_SECRET` (default) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` | Optional. Session backup (`wa_sessions`; with `SESSIONS_DIR` set at most one copy every half hour per number) and inbound media upload to the `wa-media` bucket. |
| `UPLOAD_INBOUND_MEDIA` | Optional. `0` = always send inbound media to WABEK as `data:` URLs instead of uploading. |
| `CRON_SECRET` | Optional. Sent as `x-cron-secret` to the hourly AI review job; set it to WABEK's `CRON_SECRET` (falls back to `SERVER_SECRET`). |
| `CORS_ALLOWED_ORIGINS` | Optional, comma-separated. No browser origin is allowed by default (server-to-server API). |
| `PORT` | Set automatically by Railway and by `deploy/remote.sh` |

### Authentication

Every route except `/health` requires the `X-Secret: <SERVER_SECRET>` header
(compared in constant time). The `?secret=` query parameter is no longer
accepted — WABEK has always sent the header.

`GET /health` without the header returns only `{ "ok": true }`. With the header it also lists sessions.

### Media URLs

Before sending media, the server downloads the URL itself (https/http only,
every redirect hop re-checked, private/loopback/link-local addresses refused,
64MB cap) and passes the bytes to Baileys.

## Routes

| Method | Route | Description |
|---|---|---|
| GET | `/health` | Liveness (no auth); details with `X-Secret` |
| POST | `/instance/:id/qr` | Start instance, get QR |
| POST | `/instance/:id/send` | Send text OR any media |
| POST | `/instance/:id/send-media` | Send media (explicit alias) |
| POST | `/instance/:id/restore` | Restore a saved session |
| GET | `/instance/:id/status` | Instance status |
| POST | `/instance/:id/disconnect` | Disconnect and logout |
| DELETE | `/instance/:id` | Delete instance |
| GET | `/instances` | List all instances |
| GET | `/instance/:id/groups` | Groups the number is in (subject, size, admin, announce) — WABEK #109 |
| GET | `/instance/:id/groups/:jid` | One group's metadata and participants (`phoneJid`, `lid`, `admin`) |
| POST | `/instance/:id/newsletter/metadata` | WhatsApp Channel metadata by `{ jid }` or `{ invite }` |

Session storage (`sessions/<id>/` on disk, mirrored to `wa_sessions.creds`)
is unchanged: existing sessions restore without a new QR scan.

## Groups and Channels (WABEK #109)

- `message_received` events from a group (`from` ends with `@g.us`) also carry
  `isGroup: true`, `participant` (the sender's JID, possibly a `…@lid`) and
  `participantPn` (the sender's phone JID when WhatsApp shares it). Other
  events are unchanged.
- Sending to a group or a Channel uses `/instance/:id/send` with `to` set to
  the `…@g.us` / `…@newsletter` JID (no new route).
- These additions are backward compatible: a WABEK build without the groups
  feature ignores the extra fields.

## Media Types

| `mediaType` | caption | filename |
|---|---|---|
| `image` | ✅ | ❌ |
| `video` | ✅ | ❌ |
| `audio` | ❌ | ❌ |
| `ptt` | ❌ | ❌ |
| `document` | ✅ | ✅ |
| `sticker` | ❌ | ❌ |
