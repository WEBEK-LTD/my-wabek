// The approved templates for the automatic messages of one settings page
// (kinds: lib/wa-message-kinds.ts; card: components/whatsapp/OfficialTemplates.tsx).
//   GET /api/whatsapp/message-templates?area=delivery → AreaTemplates
//   PUT /api/whatsapp/message-templates?area=delivery { kinds: [{ kind, template_name, language, variables? }] } → { kinds }
//       An empty template_name removes the choice; kinds that are not sent stay as they are.
import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan, requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { requireScheduling } from '@/lib/appointments/server'
import { requireCrm, supportLevelOk } from '@/lib/crm-support/server'
import { isManager, requireDelivery } from '@/lib/delivery/server'
import { requireField } from '@/lib/field-team/server'
import { connectorAuth } from '@/lib/integrations/api'
import { isMissingDbObject } from '@/lib/db-compat'
import { getAllowedInstances } from '@/lib/inbox-access'
import { supabaseAdmin } from '@/lib/supabase'
import { getMessageTemplates, metaErrorText } from '@/lib/whatsapp'
import { resolveProvider } from '@/lib/wa-smart-send'
import { AREAS, MESSAGE_KINDS, kindsOf, templateOption, templateProblem, type Area, type AreaTemplates, type MessageKind } from '@/lib/wa-message-kinds'
import { loadKindTemplates, saveKindTemplates, updateKindVariables, type KindTemplate } from '@/lib/wa-message-templates'

export const config = { maxDuration: 26 }

/** The rights and plan check of the settings page the card is on; answers the request itself when refused. */
async function guard(req: NextApiRequest, res: NextApiResponse, area: Area): Promise<{ user: JWTPayload; canEdit: boolean } | null> {
  switch (area) {
    case 'delivery': {
      const ctx = await requireDelivery(req, res)
      return ctx && { user: ctx.user, canEdit: isManager(ctx.user) }
    }
    case 'support':
    case 'helpdesk':
    case 'contracts': {
      const ctx = await requireCrm(req, res, area === 'support' ? 'allow_warranties' : area === 'helpdesk' ? 'allow_helpdesk' : 'allow_esign')
      return ctx && { user: ctx.user, canEdit: supportLevelOk(ctx.user, 'edit') }
    }
    case 'kiosk': {
      const ctx = await requireField(req, res, 'kiosk')
      return ctx && { user: ctx.user, canEdit: memberCan(ctx.user, 'field_team', 'PUT') }
    }
    case 'stores': {
      const user = await connectorAuth(req, res)
      return user && { user, canEdit: memberCan(user, 'connectors', 'PUT') }
    }
    case 'wix': {
      const user = await requireMemberAccess(req, res, 'integrations')
      return user && { user, canEdit: memberCan(user, 'integrations', 'PUT') }
    }
    default: { // appointments, events and queue are features of the same section
      const ctx = await requireScheduling(req, res, area)
      return ctx && { user: ctx.user, canEdit: memberCan(ctx.user, 'appointments', 'PUT') }
    }
  }
}

interface NumberRow { id: string; instance_type: string; display_name: string | null; phone_number: string | null; waba_id: string | null; access_token: string | null; status: string | null }
const isConnected = (n: NumberRow) => ['connected', 'active', 'open', 'ready'].includes(String(n.status))

/** The approved templates of the account's official numbers, one list for all their WhatsApp Business Accounts. */
async function approvedTemplates(user: JWTPayload): Promise<Pick<AreaTemplates, 'needed' | 'templates' | 'partial' | 'error'>> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('whatsapp_instances')
    .select('id, instance_type, display_name, phone_number, waba_id, access_token, status').eq('user_id', user.userId).order('created_at')
  if (error) throw error
  const official = ((data || []) as NumberRow[]).filter(n => resolveProvider(n) === 'cloud_api')
  if (!official.length) return { needed: false, templates: [], partial: false, error: null }

  // A disconnected number sends nothing, so its templates do not matter while another one is connected.
  const senders = official.some(isConnected) ? official.filter(isConnected) : official
  // Team members limited to some numbers (Team → Inboxes) only see those numbers' templates.
  const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
  const visible = senders.filter(n => !allowed || allowed.includes(n.id))
  const wabas = Array.from(new Set(visible.map(n => n.waba_id).filter((id): id is string => !!id)))
  const lists = await Promise.allSettled(wabas.map(id =>
    getMessageTemplates(id, String(visible.find(n => n.waba_id === id && n.access_token)?.access_token || ''))))

  const found = new Map<string, { option: ReturnType<typeof templateOption>; wabas: string[] }>()
  let problem = visible.some(n => !n.waba_id) ? 'no_waba_id' : null
  lists.forEach((list, i) => {
    if (list.status === 'rejected') { problem = metaErrorText(list.reason); return }
    if (!list.value.complete) problem = 'too_many'
    for (const raw of list.value.data as { name?: string; language?: string; status?: string }[]) {
      if (raw.status !== 'APPROVED') continue
      const key = `${raw.name}|${raw.language}`
      const known = found.get(key)
      if (known) known.wabas.push(wabas[i])
      else found.set(key, { option: templateOption(raw), wabas: [wabas[i]] })
    }
  })
  // A list that was not read to its end says nothing about what is missing in it.
  const read = wabas.filter((_, i) => { const l = lists[i]; return l.status === 'fulfilled' && l.value.complete })
  const templates = Array.from(found.values(), ({ option, wabas: on }) => ({
    ...option,
    only_on: read.every(id => on.includes(id)) ? null : visible.filter(n => n.waba_id && on.includes(n.waba_id)).map(n => n.phone_number || n.display_name || ''),
  })).sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language))
  return { needed: true, templates, partial: !!problem || visible.length < senders.length, error: problem }
}

const publicKinds = (area: Area, rows: KindTemplate[]): AreaTemplates['kinds'] => kindsOf(area).map(kind => {
  const row = rows.find(r => r.kind === kind)
  return { kind, params: MESSAGE_KINDS[kind].params, template_name: row?.template_name || null, language: row?.language || null }
})

/** Checks one entry of the PUT body; a string is the problem. */
function parseChoice(area: Area, raw: unknown): KindTemplate | string {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind = c.kind as MessageKind
  if (!kindsOf(area).includes(kind)) return 'Unknown kind of message'
  const name = typeof c.template_name === 'string' ? c.template_name.trim() : ''
  if (!name) return { kind, template_name: '', language: '', variables: null }
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return 'A template name has only small letters, digits and underscores'
  if (typeof c.language !== 'string' || !/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(c.language)) return 'Invalid template language'
  const { params, min = 0 } = MESSAGE_KINDS[kind]
  if (c.variables === undefined || c.variables === null) return { kind, template_name: name, language: c.language, variables: null }
  if (!Array.isArray(c.variables) || c.variables.some(v => typeof v !== 'string' || !/^[A-Za-z0-9_]{1,60}$/.test(v))) return 'Invalid template variables'
  if (c.variables.length < min || c.variables.length > params.length) return 'This template does not fit this message'
  return { kind, template_name: name, language: c.language, variables: c.variables as string[] }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const area = AREAS.find(a => a === req.query.area)
  if (!area) return res.status(400).json({ error: 'Unknown area', code: 'invalid_area' })
  const access = await guard(req, res, area)
  if (!access) return
  const { user, canEdit } = access

  try {
    if (req.method === 'PUT') {
      if (!canEdit) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
      const list: unknown = req.body?.kinds
      if (!Array.isArray(list) || !list.length || list.length > 50) return res.status(400).json({ error: 'kinds is required', code: 'invalid_kinds' })
      const choices = new Map<MessageKind, KindTemplate>()
      for (const raw of list) {
        const choice = parseChoice(area, raw)
        if (typeof choice === 'string') return res.status(400).json({ error: choice, code: 'invalid_template' })
        choices.set(choice.kind, choice)
      }
      await saveKindTemplates(user.userId, Array.from(choices.values()))
      return res.status(200).json({ kinds: publicKinds(area, await loadKindTemplates(user.userId, kindsOf(area))) })
    }

    const [rows, approved] = await Promise.all([loadKindTemplates(user.userId, kindsOf(area)), approvedTemplates(user)])
    // A template can be edited in Meta: WhatsApp refuses it when the values we send no longer match its variables.
    for (const r of rows) {
      const t = approved.templates.find(o => o.name === r.template_name && o.language === r.language)
      if (t && !templateProblem(r.kind, t) && JSON.stringify(t.variables) !== JSON.stringify(r.variables)) await updateKindVariables(user.userId, r, t.variables)
    }
    const answer: AreaTemplates = { ...approved, kinds: publicKinds(area, rows), can_edit: canEdit }
    return res.status(200).json(answer)
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'This feature is being set up. Try again shortly.', code: 'not_migrated' })
    console.error('[message-templates]', (e as Error)?.message || e)
    return res.status(500).json({ error: 'Something went wrong. Try again.' })
  }
}
