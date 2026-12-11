/**
 * Runs the SEO Doctor scan against a local build (no database):
 *
 *   npx next build && npx next start -p 3100 &
 *   SEO_AUDIT_ALLOW_LOCAL=1 npx tsx scripts/seo/doctor-local.ts http://localhost:3100 [out.json]
 *
 * Uses the same crawl and checks as the admin Doctor and the daily cron. With
 * no database, the settings checks run on empty settings (or on the JSON file
 * named by SEO_DOCTOR_SETTINGS, shaped like { seo, webmaster, brand, pages, trackedKeywords }).
 */
import fs from 'node:fs'
import { crawlTargets, finishScan, planTargets, probeSite } from '../../lib/seo/doctor/scan'
import type { DoctorSettings } from '../../lib/seo/doctor/checks'

async function main() {
  const origin = (process.argv[2] || 'http://localhost:3100').replace(/\/+$/, '')
  const out = process.argv[3]
  const siteUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const settings: DoctorSettings = process.env.SEO_DOCTOR_SETTINGS ? JSON.parse(fs.readFileSync(process.env.SEO_DOCTOR_SETTINGS, 'utf8')) : {}
  const targets = planTargets()
  const started = new Date().toISOString()
  const t0 = Date.now()
  const pages = await crawlTargets(origin, targets, Date.now() + 10 * 60 * 1000, 8)
  const probes = await probeSite(origin, siteUrl, pages, Date.now() + 5 * 60 * 1000)
  const scan = finishScan({ id: 'local', trigger: 'manual', origin, siteUrl, startedAt: started, pages, probes, settings })
  const byCheck: Record<string, number> = {}
  for (const i of scan.issues) byCheck[`${i.severity}:${i.check}`] = (byCheck[`${i.severity}:${i.check}`] || 0) + 1
  console.log(JSON.stringify({ origin, urls: targets.length, seconds: Math.round((Date.now() - t0) / 1000), score: scan.score, counts: scan.counts, byCheck }, null, 2))
  if (out) fs.writeFileSync(out, JSON.stringify(scan, null, 2))
}

main().catch(e => { console.error(e); process.exit(1) })
