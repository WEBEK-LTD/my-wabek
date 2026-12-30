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

## Backups

| What | When | Where |
| --- | --- | --- |
| `wabek-db-backup.timer` | Every 6 hours, kept 14 days, one a week for 3 months | `/var/lib/wabek-db/backup` on the database server |
| `wabek-db-offsite.timer` | Daily at about 02:20 UTC, 14 daily and 8 weekly copies | Private bucket `wabek-backups` of the old Supabase project, encrypted |

The outside copy is a [restic](https://restic.net) repository with the database, the files and
the settings in it. Its password is in `/etc/wabek-db/offsite.password` and **nowhere else**:
the owner keeps a copy outside the server, because without it the outside copy cannot be opened.
It stops with an error above 900 MB. Look at the last run with `journalctl -u wabek-db-offsite`.

After each good run the server writes `job_ok_db-backup` or `job_ok_db-backup-offsite` to
`system_settings`. The hourly governance job tells the admins (dashboard, app and email) when a
note is older than 13 or 30 hours (`lib/job-watch.ts`). It cannot tell when the whole server is down.

### If the server is lost

1. On the new server install podman, restic and Node, and put the password in a file `pw`.
2. Download the whole `wabek-backups` bucket into a folder `repo`, keeping its folders
   (`mirror.js pull repo` from the branch `ops/db-server`, `db-server/offsite.sh`, does this
   with the Supabase service key).
3. `restic -r repo --password-file pw check --read-data`
4. `restic -r repo --password-file pw restore latest --tag files --target /` brings the settings
   and the files back; `restic -r repo --password-file pw dump --tag db latest /wabek.dump > wabek.dump`
   gives the database.
5. Start the services, then `pg_restore` the dump the way `db-server/copy.sh` does.
6. Point `db.webek.org` to the new server.

## The check from outside

Alerts from inside WABEK cannot be sent when the server itself is down. `netlify/functions/outside-watch.mts`
runs on Netlify every 5 minutes and asks the database (`/rest/v1/users`), the QR server (`/health`) and the
site (`/auth/login`). Two failed runs in a row → every admin gets a phone notice and an e-mail; a reminder every
6 hours; one more message when it answers again. It needs no database: the admins' phone tokens and addresses
are noted once an hour in Netlify Blobs (store `outside-watch`, private to the site). E-mail needs a working
`SMTP_PASS`. Log: Netlify → Logs → Functions → outside-watch.
