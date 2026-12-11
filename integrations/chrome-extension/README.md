# WABEK CRM — Chrome extension for WhatsApp Web (Manifest V3)

Side panel next to the chat open on web.whatsapp.com showing the WABEK
customer (matched by the chat's number): lifecycle stage, tags, lead score,
deals (create / move stage / won / lost), tasks (add / complete), notes,
orders / tickets / appointments summary, and quick replies + approved
template texts to insert.

## Rules this extension follows
- **Reads only the open chat's display name and number** — all page access is
  in `src/wa-selectors.ts` (ordered selector fallbacks, pure parsing,
  unit-tested in `tests/extension-portal/wa-selectors.test.ts`).
- **Never sends or automates anything** in WhatsApp Web. "Insert" puts text in
  the message box on click; the person reviews it and presses send.
- **No passwords.** Sign-in is a single-use pairing code (10 minutes) from the
  dashboard (`/dashboard/extension`), exchanged at `POST /api/extension/pair`
  for a scoped token `wbx_…` that only works on `/api/extension/*`. The token
  carries the person's own team permissions and ends when it is revoked, after
  90 days, or when the person logs out everywhere / changes password.

## Build
```bash
cd integrations/chrome-extension
npm ci
npm run typecheck
npm run build      # → dist/ and public/downloads/wabek-chrome-extension.zip
```
The build never publishes. To install for testing: chrome://extensions →
Developer mode → Load unpacked → `dist/` (or unzip the download).

## Files
- `src/wa-selectors.ts` — the only module that touches WhatsApp Web's DOM
- `src/content.ts` — reports the open chat; inserts reply text on request
- `src/background.ts` — opens the side panel; keeps the open chat per tab
- `src/sidepanel.ts`, `static/sidepanel.*` — the panel (en/ar/fr/tr, RTL, light/dark)
- `store/listing-en.md`, `store/listing-ar.md` — Chrome Web Store texts
