// Dashboards (#40): visibility and edit rules. Server-only.
import { MAX_WIDGETS, allowedWidgets, cleanRoles, sanitizeWidgets, type Widget } from './core/widgets'
import { check, isManager, people, soft, str, type Ctx } from './server'

export interface DashboardRow {
  id: string; user_id: string; name: string; description: string | null; visibility: 'private' | 'team'
  default_roles: string[]; widgets: unknown; position: number; created_by: string | null; created_at: string; updated_at: string
}

/** Team dashboards + the person's own private ones. */
export const canSee = (ctx: Pick<Ctx, 'personId'>, d: DashboardRow) => d.visibility === 'team' || d.created_by === ctx.personId
/** A private dashboard of somebody else (or of somebody who is gone): the owner and admins may only delete it. */
export const canOnlyDelete = (ctx: Pick<Ctx, 'personId' | 'role'>, d: DashboardRow) => !canSee(ctx, d) && isManager(ctx)
/** The creator, or the owner / an admin for team dashboards. */
export const canEdit = (ctx: Pick<Ctx, 'personId' | 'role'>, d: DashboardRow) =>
  d.created_by === ctx.personId || (d.visibility === 'team' && isManager(ctx))

export function out(ctx: Ctx, d: DashboardRow) {
  const widgets = allowedWidgets(sanitizeWidgets(d.widgets), true)
  return {
    id: d.id, name: d.name, description: d.description, visibility: d.visibility, default_roles: d.default_roles || [],
    widgets, position: d.position, created_by: d.created_by, updated_at: d.updated_at,
    mine: d.created_by === ctx.personId, can_edit: canEdit(ctx, d),
  }
}

export async function listDashboards(ctx: Ctx): Promise<{ all: DashboardRow[]; visible: DashboardRow[] }> {
  const all = (check(await ctx.db.from('report_dashboards').select('*').eq('user_id', ctx.ownerId).order('position').order('created_at')) || []) as DashboardRow[]
  return { all, visible: all.filter(d => canSee(ctx, d)) }
}

/** What a manager learns about private dashboards of others, which count toward the plan: name, creator and date. */
export async function othersPrivate(ctx: Ctx, all: DashboardRow[]): Promise<{ id: string; name: string; creator: string | null; created_at: string }[]> {
  const rows = all.filter(d => canOnlyDelete(ctx, d))
  if (!rows.length) return []
  const names = new Map((await people(ctx.db, ctx.ownerId)).map(p => [p.id, p.name]))
  const gone = Array.from(new Set(rows.map(d => d.created_by).filter((x): x is string => !!x && !names.has(x)))).slice(0, 200)
  if (gone.length) for (const u of soft(await ctx.db.from('users').select('id, name, email').in('id', gone), [] as { id: string; name: string | null; email: string | null }[])) names.set(u.id, u.name || u.email || '—')
  return rows.map(d => ({ id: d.id, name: d.name, creator: names.get(d.created_by || '') || null, created_at: d.created_at }))
}

/** Validated patch from a request body (only the keys present). `cur`: the saved dashboard, when there is one. */
export function patchFrom(ctx: Ctx, b: Record<string, unknown>, cur?: DashboardRow): { patch: Record<string, unknown>; error?: string } {
  const patch: Record<string, unknown> = {}
  if ('name' in b) { const n = str(b.name, 80); if (!n) return { patch, error: 'invalid_name' }; patch.name = n }
  if ('description' in b) patch.description = str(b.description, 300) || null
  if ('visibility' in b) {
    patch.visibility = b.visibility === 'team' ? 'team' : 'private'
    // It would vanish for whoever saves it.
    if (patch.visibility === 'private' && cur && cur.created_by !== ctx.personId) return { patch, error: 'not_creator' }
  }
  if ('default_roles' in b) {
    // Only the owner / an admin decide what each role opens first.
    if (ctx.role !== 'owner' && ctx.role !== 'admin') return { patch, error: 'forbidden_roles' }
    patch.default_roles = cleanRoles(b.default_roles)
  }
  if ('widgets' in b) {
    if (Array.isArray(b.widgets) && b.widgets.length > MAX_WIDGETS) return { patch, error: 'too_many_widgets' }
    const ws = sanitizeWidgets(b.widgets)
    // Widgets the plan no longer includes stay, locked: only new ones are refused.
    const saved = new Map(sanitizeWidgets(cur?.widgets).map(w => [w.id, w.metric]))
    const ok = new Set(allowedWidgets(ws, ctx.access.advanced).map(w => w.id))
    patch.widgets = ws.filter((w: Widget) => ok.has(w.id) || saved.get(w.id) === w.metric)
  }
  if ('position' in b && Number.isInteger(b.position)) patch.position = Math.max(0, Math.min(10000, Number(b.position)))
  return { patch }
}

/** A role's default dashboard is only meaningful on a team dashboard: clear the role on the others. */
export async function claimRoles(ctx: Ctx, id: string, roles: string[]) {
  if (!roles.length) return
  const rows = check(await ctx.db.from('report_dashboards').select('id, default_roles').eq('user_id', ctx.ownerId).neq('id', id)) as { id: string; default_roles: string[] }[]
  for (const r of rows || []) {
    const keep = (r.default_roles || []).filter(x => !roles.includes(x))
    if (keep.length !== (r.default_roles || []).length) await ctx.db.from('report_dashboards').update({ default_roles: keep }).eq('id', r.id).eq('user_id', ctx.ownerId)
  }
}
