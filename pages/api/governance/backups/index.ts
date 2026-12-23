import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, requireGov } from '@/lib/governance/server'
import { loadGov, saveGov } from '@/lib/governance/settings'
import { nextBackupAt, runBackup, settledBackup } from '@/lib/governance/backup'
import { audit, auditChange } from '@/lib/governance/audit'

export const config = { maxDuration: 26 }

/**
 * GET  /api/governance/backups → { backups, schedule: { backup_schedule, backup_keep, backup_next_at, recycle_bin_days } }
 * POST /api/governance/backups { format?: json|csv } → { backup }   (backup now)
 * PUT  /api/governance/backups { backup_schedule?: off|daily|weekly, backup_keep?, recycle_bin_days? }
 * Owner / team admin; plan allow_backups (Business).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_backups', adminOnly: true, methods: ['GET', 'POST', 'PUT'] })
  if (!c) return
  try {
    if (req.method === 'POST') {
      const b = bodyOf(req)
      const { data: recent, error } = await supabaseAdmin().from('account_backups').select('status, created_at')
        .eq('user_id', c.ownerId).eq('trigger', 'manual').gte('created_at', new Date(Date.now() - 3600_000).toISOString())
      if (error) return govFail(res, 'backups.recent', error)
      if ((recent || []).filter(r => settledBackup(r).status !== 'failed').length >= 3) return res.status(429).json({ error: 'You can make 3 backups per hour. Try again later.', code: 'rate_limited' })
      const backup = await runBackup(c.ownerId, { trigger: 'manual', format: b.format === 'csv' ? 'csv' : 'json', by: c.actorId })
      await audit(req, c.user, { action: 'create', entity_type: 'backup', entity_id: backup.id, summary: `${backup.format} backup: ${backup.status}` })
      return res.status(backup.status === 'ready' ? 201 : 500).json({ backup })
    }
    if (req.method === 'PUT') {
      const b = bodyOf(req)
      const patch: Record<string, unknown> = {}
      if (b.backup_schedule !== undefined) {
        if (!['off', 'daily', 'weekly'].includes(String(b.backup_schedule))) return res.status(400).json({ error: 'Invalid schedule', code: 'invalid_schedule' })
        patch.backup_schedule = b.backup_schedule
        patch.backup_next_at = b.backup_schedule === 'off' ? null : nextBackupAt(b.backup_schedule as 'daily' | 'weekly')
      }
      if (b.backup_keep !== undefined) {
        const n = Number(b.backup_keep)
        if (!Number.isInteger(n) || n < 1 || n > 30) return res.status(400).json({ error: 'Keep 1 to 30 backups', code: 'invalid_keep' })
        patch.backup_keep = n
      }
      if (b.recycle_bin_days !== undefined) {
        const n = Number(b.recycle_bin_days)
        if (!Number.isInteger(n) || n < 1 || n > 90) return res.status(400).json({ error: 'Keep deleted records 1 to 90 days', code: 'invalid_days' })
        patch.recycle_bin_days = n
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
      const before = (await loadGov(c.ownerId, { fresh: true })).raw
      const s = await saveGov(c.ownerId, patch)
      await auditChange(req, c.user, 'settings', 'backups', before as unknown as Record<string, unknown>, patch, { summary: 'backups' })
      return res.status(200).json({ schedule: { backup_schedule: s.backup_schedule, backup_keep: s.backup_keep, backup_next_at: s.backup_next_at, recycle_bin_days: s.recycle_bin_days } })
    }
    const [{ raw }, list] = await Promise.all([
      loadGov(c.ownerId, { fresh: true }),
      supabaseAdmin().from('account_backups').select('id, status, trigger, format, size_bytes, counts, error, created_by, created_at, finished_at')
        .eq('user_id', c.ownerId).order('created_at', { ascending: false }).limit(50),
    ])
    if (list.error) return govFail(res, 'backups.list', list.error)
    return res.status(200).json({
      backups: (list.data || []).map(settledBackup),
      schedule: { backup_schedule: raw.backup_schedule, backup_keep: raw.backup_keep, backup_next_at: raw.backup_next_at, recycle_bin_days: raw.recycle_bin_days },
    })
  } catch (e) {
    return govFail(res, 'backups', e)
  }
}
