# White-label (branded) builds

A reseller on the Business plan requests their own copy of the app from
**Settings → Branded mobile app** on the web dashboard. The WABEK team builds it
from **Admin → Branded apps → Build**, which runs
`.github/workflows/mobile-brand-build.yml` with the request id.

## How a branded build differs

`app.config.js` reads `WABEK_BRAND`:

- **unset** – the WABEK app, exactly as before. `npm run brand:check` compares the
  resolved config with `default-config.snapshot.json` (also in `mobile-ci.yml`).
- **`WABEK_BRAND=<KEY>`** – loads `brands/<KEY>/brand.json` (+ `icon.png`,
  `splash.png`), validates it (`schema.js`) and applies it (`apply.js`): app
  name, slug, scheme, iOS bundle id / team, Android package, icon, adaptive
  icon, launch screen, notification colour, iOS usage texts, API base URL and
  `extra.brand`.

At runtime `src/lib/brand.ts` exposes `extra.brand`: the theme
(`src/lib/theme.ts`) swaps the brand tokens for the reseller's colours, every
translated string has “WABEK” replaced with the app name, App Store
subscriptions (IAP) are off, and API calls send `X-WABEK-Brand` /
`X-WABEK-Reseller`. The workflow copies the launch logo over
`assets/brand/logo.png` so the in-app logo is the reseller's.

`brands/` is git-ignored: the workflow writes it from
`/api/brand-apps/build-config`.

## brand.json (schema 1)

| Field | Meaning |
| --- | --- |
| `schema` | `1` |
| `key` | `A-Z0-9_`, also the GitHub secrets prefix `BRAND_<KEY>_*` |
| `name`, `shortName` | store name, name under the icon |
| `slug`, `scheme` | Expo slug, deep-link scheme |
| `ios.bundleIdentifier`, `ios.appleTeamId` | team id only for the reseller's own Apple account |
| `android.package` | Play package name |
| `colors.primary/accent/background` | `#RRGGBB` |
| `assets.icon/splash` | file names in the brand folder (1024×1024 PNG icon without transparency; square PNG launch logo) |
| `api.baseUrl`, `api.resellerId` | server the app signs in to; reseller account id |
| `push`, `signing` | names of the GitHub secrets used for push / signing (never values) |
| `store` | `option` (`own` / `wabek`), support email, privacy URL, listing texts |
| `features.iap` | `false` — branded apps never sell WABEK subscriptions |

See `example/brand.json`.
