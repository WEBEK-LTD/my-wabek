// Background jobs that stop are noticed by nobody: the scheduler asks, the host
// answers 503, and no line of our own code runs. So each watched job notes its
// last good run, and the hourly governance job tells the admins when a note is old.
import { supabaseAdmin } from './supabase'
import { insertCodedNotification } from './notification-codes'
import { renderEmail } from './email-templates'
import { appBaseUrl, sendEmail } from './email'
import { sendAdminPush } from './mobile-push'

/** Minutes without a good run that mean "three runs in a row failed"; for the backups, that one was missed. */
const WATCHED = { 'crm-jobs': 20, 'email-marketing': 20, 'db-backup': 13 * 60, 'db-backup-offsite': 30 * 60 } as const
/**
 * The database server writes these notes itself after a good backup (docs/database-server.md).
 * Losing them is worse than a late campaign, so the admins also get an email and a phone notice.
 */
const BACKUPS = {
  'db-backup': { code: 'backup_stalled', title: 'The database backup is not running', body: 'No successful backup on the database server for {hours} hours.' },
  'db-backup-offsite': { code: 'backup_offsite_stalled', title: 'The outside database copy is not running', body: 'No successful copy outside the database server for {hours} hours.' },
} as const
const isBackup = (job: WatchedJob): job is keyof typeof BACKUPS => job in BACKUPS
export type WatchedJob = keyof typeof WATCHED
const okKey = (job: string) => `job_ok_${job}`
const toldKey = (job: string) => `job_told_${job}`
const TELL_AGAIN_MS = 24 * 3600_000

const put = (key: string, value: unknown) =>
  supabaseAdmin().from('system_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })

/** Runs the job with its start, end and duration in the log. Errors go on to the caller. */
export async function watched<T>(job: WatchedJob, run: () => Promise<T>, good: (r: T) => boolean = () => true): Promise<T> {
  const started = Date.now()
  console.log(`[job ${job}] start`)
  try {
    const r = await run()
    const ms = Date.now() - started
    console.log(`[job ${job}] end after ${ms} ms${good(r) ? '' : ' with errors'}`)
    if (good(r)) {
      const { error } = await put(okKey(job), { at: new Date().toISOString(), ms })
      if (error) console.error(`[job ${job}] note failed:`, error.message)
    }
    return r
  } catch (e) {
    console.error(`[job ${job}] failed after ${Date.now() - started} ms:`, (e as Error)?.message)
    throw e
  }
}

/** Admins are told once a day about a job without a good run. A job that never ran here is not judged. */
export async function reportStalledJobs(now = Date.now()): Promise<string[]> {
  const db = supabaseAdmin()
  const jobs = Object.keys(WATCHED) as WatchedJob[]
  const { data, error } = await db.from('system_settings').select('key, value').in('key', jobs.flatMap(j => [okKey(j), toldKey(j)]))
  if (error) throw new Error(error.message)
  const at = (key: string) => Date.parse(String(((data || []).find(r => r.key === key)?.value as { at?: string } | undefined)?.at || ''))
  const stalled: string[] = []
  for (const job of jobs) {
    const last = at(okKey(job)), told = at(toldKey(job))
    if (!Number.isFinite(last) || now - last < WATCHED[job] * 60_000) continue
    if (Number.isFinite(told) && now - told < TELL_AGAIN_MS) continue
    const minutes = Math.round((now - last) / 60_000)
    const { error: noteErr } = await put(toldKey(job), { at: new Date(now).toISOString() })
    if (noteErr) throw new Error(noteErr.message) // without the note the admins would be told every hour
    const { data: admins } = await db.from('users').select('id').eq('role', 'admin').eq('is_active', true).limit(20)
    if (isBackup(job)) {
      const { code, title } = BACKUPS[job], hours = Math.floor(minutes / 60), body = BACKUPS[job].body.replace('{hours}', String(hours))
      await insertCodedNotification({ userId: (admins || []).map(a => a.id as string), type: 'error', code, params: { hours }, title, body, link: '/admin' })
      await sendAdminPush(code, { hours })
      try {
        const mail = await renderEmail('crm_alert', 'en', { name: 'WABEK team', alert_title: title, message: body, url: `${appBaseUrl()}/admin` })
        await sendEmail({ to: process.env.ADMIN_EMAIL || 'support@waabek.com', subject: mail.subject, html: mail.html, text: mail.text })
      } catch (e) {
        console.error(`[job ${job}] email failed:`, (e as Error)?.message)
      }
      stalled.push(job)
      continue
    }
    await Promise.all((admins || []).map(a => insertCodedNotification({
      userId: a.id as string, type: 'warning', code: 'job_stalled', params: { job, minutes },
      title: 'A background job is not running', body: `${job} has had no successful run for ${minutes} minutes. See the function logs.`, link: '/admin/logs',
    })))
    stalled.push(job)
  }
  return stalled
}
