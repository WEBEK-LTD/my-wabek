# WABEK voice & video service

A small Node service that runs **next to** the Next.js app (which is on Netlify
functions and can neither hold WebSockets nor run ffmpeg). It runs on WEBEK's own
WHM/cPanel server, next to the WhatsApp Web server, under
`https://wa.webek.org/voice` (see "Our own server"). Without it the app still works:

| Feature | Without this service | With it |
|---|---|---|
| AI phone bot (#122) | "Webhook" mode: the provider's speech recognition (Twilio `<Gather>` / Vonage `input`) and voices (or ElevenLabs audio) — one request per turn | "Real-time" mode per number: Twilio Media Streams / Vonage WebSocket, Deepgram streaming speech-to-text, ElevenLabs streaming voice, barge-in |
| Personalised videos (#123) | Avatar providers only (HeyGen, D-ID, Synthesia with the account's key) | Also **overlay templates**: the account's own base video + the customer's name / offer drawn with ffmpeg (Arabic shaped, RTL) |

All decisions (what the bot says, bookings, orders, handoff, quotas) stay in the
app: the service only moves audio and renders files. It calls the app's
`/api/voice/internal/*` and `/api/ai-videos/render-callback`; every request in
both directions is signed with `VOICE_SERVICE_SECRET`
(`x-vv-timestamp` + `x-vv-signature` = hex HMAC-SHA256 of `${timestamp}.${body}`,
5-minute window).

## Endpoints

| | Path | Caller |
|---|---|---|
| WS | `/twilio` | Twilio `<Connect><Stream url="wss://…/twilio">` (μ-law 8 kHz) |
| WS | `/vonage` | Vonage NCCO `connect` → `websocket` endpoint (L16 16 kHz) |
| POST | `/render` | the app's cron (signed) — `{ jobId, sourceUrl, uploadUrl, callbackUrl, overlay, rtl }` |
| GET | `/render/{jobId}` | the app's cron (signed) |
| GET | `/health` | Railway health check |

Overlay texts longer than the frame is wide are broken into at most 4 lines; the
font shrinks when a single word is too wide (`wrapText`, `fontSizes` in
`src/render.mjs`).

In real-time calls the silence timer (`SILENCE_MS`, `src/call.mjs`) is re-armed at
most once by noise without words, so a loud line still gets "are you there?".

Render jobs are kept in memory (6 h). After a restart the app's next poll gets
404 and marks the video failed (its quota is released); the account can retry it.

## Environment

| Variable | Required | Notes |
|---|---|---|
| `APP_URL` | yes | e.g. `https://waabek.com` (render callbacks must be on this origin) |
| `VOICE_SERVICE_SECRET` | yes | long random value (`openssl rand -hex 32`), **same value** in the app |
| `PORT` | no | default 8080 (Railway sets it) |
| `HOST` | no | address to listen on, default every interface (`127.0.0.1` behind a web server) |
| `RENDER_CONCURRENCY` | no | ffmpeg jobs at once, default 1 (raise with CPU) |
| `FONT_LATIN`, `FONT_ARABIC`, `FONT_FALLBACK` | no | override the overlay fonts |

In the **app**: `VOICE_SERVICE_URL=https://<service host>` and the same
`VOICE_SERVICE_SECRET` — either in **Admin → Settings → Platform keys** (stored
encrypted; the page can generate the secret and test `/health`) or as Netlify
env vars (the dashboard value wins). The app derives `wss://` from the URL.

Provider keys (Twilio, Vonage, Deepgram, ElevenLabs, HeyGen, D-ID, Synthesia)
are **the accounts' own**, saved in the dashboard; the service gets the
Deepgram / ElevenLabs keys per call from the signed session response and never
stores them.

## Our own server

GitHub → Actions → **WhatsApp Web server** → Run workflow → service `voice`
(`deploy/remote.sh`; a merge to main that changes this folder runs `install` by itself).

- `install` puts the code in `/opt/wabek-voice`, a fixed ffmpeg build in
  `/opt/wabek-ffmpeg` and the settings in `/etc/wabek-voice.env` (made once, with a new
  secret), starts the systemd service `wabek-voice` on 127.0.0.1:3102 and adds
  `/voice/…` to the web server of `wa.webek.org`. The WhatsApp Web server must be
  installed first (Node.js, address, certificate).
- It ends with `src/selfcheck.mjs`: health, signatures, both live-audio sockets through
  the public address, and a rendered video.
- `share-secret` prints `VOICE_SERVICE_SECRET` encrypted for the public key given in
  `seal_key`, to set the same value in the app without showing it.
- In the app: `VOICE_SERVICE_URL=https://wa.webek.org/voice`.

`fonts/NotoSansArabic-Bold.ttf` (SIL Open Font License) is the full font: the copy in
`public/fonts/pdf` lacks the mark positions, so hamza and vowel signs would touch the letters.

## Deploy on Railway (alternative, not done by CI)

1. New service → "Deploy from GitHub repo" → this repository, **Root directory
   `voice-service`** (it has its own `Dockerfile` and `railway.json`).
2. Variables: `APP_URL`, `VOICE_SERVICE_SECRET`.
3. Networking → generate a public domain (HTTPS; WebSockets work on it).
4. Put `VOICE_SERVICE_URL` + `VOICE_SERVICE_SECRET` in Admin → Platform keys
   (no redeploy needed), or in the Netlify site env and redeploy the app.
5. Size: 1 vCPU / 1 GB handles ~20 concurrent calls or one 1080p render at a
   time; renders are CPU-bound — scale `RENDER_CONCURRENCY` with vCPUs.

The image is Ubuntu 24.04 because its ffmpeg (6.1) is built with HarfBuzz and
FriBidi, which `drawtext` needs for Arabic. Fonts: Noto Sans (Latin), Noto Sans
Arabic (Arabic only), DejaVu Sans (mixed Arabic + Latin lines).

## Local test

```bash
cd voice-service && npm install && npm test   # the render test needs ffmpeg + fonts-noto-core
```

## verify (provider details to confirm against current docs)

- Deepgram live parameters / Arabic support of `nova-3` (`src/audio.mjs`).
- ElevenLabs streaming `output_format=ulaw_8000` / `pcm_16000` (`src/call.mjs`).
- Vonage WebSocket: first text frame with the `connect` headers, binary L16 frames, `{"action":"clear"}` for barge-in (`src/server.mjs`).
- Supabase signed upload URL accepting a raw `PUT` with `content-type` (`src/render.mjs`).
