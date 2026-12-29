# WABEK on its own database server

The site reads and writes through one client, `supabaseAdmin()` in `lib/supabase.ts`. Which
server it talks to is decided in `lib/db-server.ts`:

| Setting (Netlify) | Meaning |
| --- | --- |
| `WABEK_DB_URL` | Address of our own database server, for example `https://db.webek.org` |
| `WABEK_DB_KEY` | Its service key. Server only: never give it a `NEXT_PUBLIC_` name |

Both set: our own server. One or none: the Supabase project of the `SUPABASE_*` settings.
Removing the two and deploying again goes back to Supabase, but anything written to our
own server in the meantime stays there: copy it back first.

- **Google, Facebook and GitHub sign-in** stays with the Supabase project in both cases
  (`pages/api/auth/oauth/*`), so keep `NEXT_PUBLIC_SUPABASE_DATABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and do not pause that project.
- **The QR server** has its own `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` in
  `/etc/wabek-baileys.env`. Use the public address there too: it is part of the links of
  received files. Change it together with the site, never one without the other.

## Long requests

The web server in front of the database refuses addresses over 8 KB, and a request for a few
hundred ids is longer. `ownDbFetch` sends such a request as a POST with the filter in the
body, and `db-server/long-requests.js` on the database server turns it back into the original
request. Requests under 7,000 characters are not touched.
