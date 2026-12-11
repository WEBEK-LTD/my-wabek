// Dashboards (#40): visibility and edit rules. Server-only.
import { allowedWidgets, cleanRoles, sanitizeWidgets, type Widget } from './core/widgets'
import { check, str, type Ctx } from './server'

export interface DashboardRow {
  id: string; user_id: string; name: string; description: string | null; visibility: 'private' | 'team'
  default_roles: string[]; widgets: unknown; position: number; created_by: string | null; created_at: string; updated_at: string
}

/** Team dashboards + the person's own private ones. */
export const canSee = (ctx: Pick<Ctx, 'personId'>, d: DashboardRow) => d.visibility === 'team' || d.created_by === ctx.personId
/** The creator, or the owner / an admin for team dashboards. */
export const canEdit = (ctx: Pick<Ctx, 'personId' | 'role'>, d: DashboardRow) =>
  d.created_by === ctx.personId || (d.visibility === 'team' && (ctx.role === 'owner' || ctx.role === 'admin'))

export function out(ctx: Ctx, d: DashboardRow) {
  const widgets = allowedWidgets(sanitizeWidgets(d.widgets), true)
  return {
    id: d.id, name: d.name, description: d.description, visibility: d.visibility, default_roles: d.default_roles || [],
    widgets, position: d.position, created_by: d.created_by, updated_at: d.updated_at,
    mine: d.created_by === ctx.personId, can_edit: canEdit(ctx, d),
  }
}

export async function listVisible(ctx: Ctx): Promise<DashboardRow[]> {
  const rows = check(await ctx.db.from('report_dashboards').select('*').eq('user_id', ctx.ownerId).order('position').order('created_at')) as DashboardRow[]
  return (rows || []).filter(d => canSee(ctx, d))
}

/** Validated patch from a request body (only the keys present). */
export function patchFrom(ctx: Ctx, b: Record<string, unknown>): { patch: Record<string, unknown>; error?: string } {
  const patch: Record<string, unknown> = {}
  if ('name' in b) { const n = str(b.name, 80); if (!n) return { patch, error: 'invalid_name' }; patch.name = n }
  if ('description' in b) patch.description = str(b.description, 300) || null
  if ('visibility' in b) patch.visibility = b.visibility === 'team' ? 'team' : 'private'
  if ('default_roles' in b) {
    // Only the owner / an admin decide what each role opens first.
    if (ctx.role !== 'owner' && ctx.role !== 'admin') return { patch, error: 'forbidden_roles' }
    patch.default_roles = cleanRoles(b.default_roles)
  }
  if ('widgets' in b) {
    const ws: Widget[] = allowedWidgets(sanitizeWidgets(b.widgets), ctx.access.advanced)
    patch.widgets = ws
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
