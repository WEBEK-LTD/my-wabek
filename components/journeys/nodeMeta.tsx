// Journey nodes on the canvas: icon, accent and a one-line summary per type.
import {
  ArrowRightStartOnRectangleIcon, BeakerIcon, BoltIcon, BriefcaseIcon, CalendarDaysIcon, ChatBubbleLeftEllipsisIcon, ClipboardDocumentCheckIcon,
  ClockIcon, CodeBracketIcon, CursorArrowRaysIcon, DocumentTextIcon, EnvelopeIcon, FlagIcon, FunnelIcon, GlobeAltIcon, HandRaisedIcon,
  InboxArrowDownIcon, LinkIcon, PencilSquareIcon, PlayCircleIcon, QueueListIcon, ScaleIcon, ShoppingBagIcon, SignalIcon, SparklesIcon,
  TagIcon, UserGroupIcon, UserPlusIcon, ArrowsRightLeftIcon, ChatBubbleBottomCenterTextIcon, CameraIcon, BanknotesIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import { abVariants, getNodeType } from '@/lib/journeys/registry'
import type { JNode, PaletteGroup } from '@/lib/journeys/types'
import type messages from '@/locales/dashboard/journeys/nodes'

export type NodeKey = keyof typeof messages.en

export const NODE_ICON: Record<string, React.ElementType> = {
  'trigger.segment_entered': UserGroupIcon, 'trigger.form_submitted': DocumentTextIcon, 'trigger.deal_stage': BriefcaseIcon, 'trigger.order_paid': BanknotesIcon,
  'trigger.tag_added': TagIcon, 'trigger.date_field': CalendarDaysIcon, 'trigger.api_event': CodeBracketIcon, 'trigger.manual': UserPlusIcon,
  'wait.duration': ClockIcon, 'wait.window': CalendarDaysIcon, 'wait.event': InboxArrowDownIcon,
  'cond.field': FunnelIcon, 'cond.segment': UserGroupIcon, 'cond.reply': ChatBubbleBottomCenterTextIcon, 'cond.ab_split': ScaleIcon,
  'act.wa_text': ChatBubbleLeftEllipsisIcon, 'act.wa_template': DocumentTextIcon, 'act.wa_products': ShoppingBagIcon, 'act.email': EnvelopeIcon, 'act.sms': SignalIcon,
  'act.instagram': CameraIcon, 'act.create_task': ClipboardDocumentCheckIcon, 'act.create_deal': BriefcaseIcon, 'act.update_field': PencilSquareIcon,
  'act.add_tag': TagIcon, 'act.remove_tag': TagIcon, 'act.set_lifecycle': ArrowsRightLeftIcon, 'act.handoff': HandRaisedIcon, 'act.webhook': GlobeAltIcon,
  'act.sequence': QueueListIcon, 'act.run_flow': PlayCircleIcon, goal: FlagIcon, exit: ArrowRightStartOnRectangleIcon,
}
export const GROUP_ICON: Record<PaletteGroup, React.ElementType> = {
  triggers: BoltIcon, timing: ClockIcon, logic: FunnelIcon, messaging: ChatBubbleLeftEllipsisIcon, crm: BriefcaseIcon, integrations: LinkIcon, outcome: FlagIcon,
}
/** Accent per group: the icon tile and the node's top border. */
export const GROUP_ACCENT: Record<PaletteGroup, { tile: string; bar: string; mini: string }> = {
  triggers: { tile: 'bg-[#E6F7F8] text-[#0E7C83] dark:bg-[#0E3A3D] dark:text-[#7FDDE2]', bar: 'bg-[#12B5BE]', mini: '#12B5BE' },
  timing: { tile: 'bg-[#FFF4E0] text-[#9A5B00] dark:bg-[#3A2A0E] dark:text-[#F5C36B]', bar: 'bg-[#F0A020]', mini: '#F0A020' },
  logic: { tile: 'bg-[#EFEAFE] text-[#5B3FC4] dark:bg-[#2A2350] dark:text-[#B9A8FF]', bar: 'bg-[#7C5CFA]', mini: '#7C5CFA' },
  messaging: { tile: 'bg-[#E8F8EA] text-[#1E7A35] dark:bg-[#123A1E] dark:text-[#8BE07A]', bar: 'bg-[#25D366]', mini: '#25D366' },
  crm: { tile: 'bg-[#E8F0FE] text-[#2453C5] dark:bg-[#172A52] dark:text-[#93B4FF]', bar: 'bg-[#3B72F0]', mini: '#3B72F0' },
  integrations: { tile: 'bg-[#F1F3F5] text-[#3D4852] dark:bg-[#252C33] dark:text-[#C3CCD5]', bar: 'bg-[#64748B]', mini: '#64748B' },
  outcome: { tile: 'bg-[#FDECEF] text-[#B4233F] dark:bg-[#43161F] dark:text-[#FF9DB0]', bar: 'bg-[#E5486A]', mini: '#E5486A' },
}
export const FALLBACK_ICON = SparklesIcon
export { BeakerIcon, CursorArrowRaysIcon, XCircleIcon }

export const typeKey = (type: string) => type.replace(/\./g, '_') as NodeKey

/** Label for a node type (built-in from the locale file; plugged-in types bring their own). */
export function typeLabel(type: string, t: (k: NodeKey, v?: Record<string, string | number>) => string, lang: string): string {
  const k = typeKey(type)
  const own = getNodeType(type)?.labels
  if (own) return own[lang as 'en'] || own.en || type
  const s = t(k)
  return s === k ? t('unknown') : s
}

export interface PickLists {
  segments?: Array<{ id: string; name: string }>
  pipelines?: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>
  products?: Array<{ id: string; name: string }>
  flows?: Array<{ id: string; name: string }>
  landing_pages?: Array<{ id: string; title: string }>
  lead_forms?: Array<{ id: string; name: string }>
  sequences?: Array<{ id: string; name: string }>
}

/** One-line description of what a configured node does (shown on the canvas card). */
export function nodeSummary(n: JNode, t: (k: NodeKey, v?: Record<string, string | number>) => string, lists: PickLists): string {
  const c = n.config || {}
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const unit = (u: unknown) => t(u === 'minutes' ? 'unit_minutes' : u === 'hours' ? 'unit_hours' : 'unit_days')
  const find = <T extends { id: string },>(list: T[] | undefined, id: unknown) => list?.find(x => x.id === id)
  switch (n.type) {
    case 'trigger.segment_entered': case 'cond.segment': return find(lists.segments, c.segment_id)?.name || t('sum_empty')
    case 'trigger.form_submitted': return c.form_id ? find(lists.lead_forms, c.form_id)?.name || t('sum_empty') : c.page_id ? find(lists.landing_pages, c.page_id)?.title || t('sum_empty') : t('f_any_page')
    case 'trigger.deal_stage': {
      for (const p of lists.pipelines || []) { const st = p.stages.find(x => x.id === c.stage_id); if (st) return `${p.name} · ${st.name}` }
      return t('sum_empty')
    }
    case 'trigger.order_paid': return Number(c.min_total) > 0 ? `≥ ${Number(c.min_total)}` : t('sum_any')
    case 'trigger.tag_added': case 'act.add_tag': case 'act.remove_tag': return s(c.tag) ? `#${s(c.tag)}` : t('sum_empty')
    case 'trigger.date_field': return s(c.field) ? `${s(c.field)} · ${c.time || ''}${Number(c.offset_days) ? ` · ${t('sum_offset', { n: Number(c.offset_days) })}` : ''}` : t('sum_empty')
    case 'trigger.api_event': return s(c.event) || t('sum_empty')
    case 'wait.duration': return Number(c.amount) > 0 ? t('sum_wait', { n: Number(c.amount), unit: unit(c.unit) }) : t('sum_empty')
    case 'wait.window': {
      const days = Array.isArray(c.days) ? (c.days as number[]) : []
      const d = days.length === 7 ? t('sum_any') : days.map(x => t(`dow_${x}` as NodeKey)).join(' ')
      return t('sum_window', { days: d, start: String(c.start || ''), end: String(c.end || '') })
    }
    case 'wait.event': {
      const ev = t(`ev_${String(c.event || 'reply')}` as NodeKey)
      return t('sum_event', { event: ev, n: Number(c.timeout_amount) || 0, unit: unit(c.timeout_unit) })
    }
    case 'cond.field': return s(c.field) ? `${s(c.field).replace(/^var\./, '')} ${t(`op_${String(c.op)}` as NodeKey)} ${s(c.value)}`.trim() : t('sum_empty')
    case 'cond.reply': return `${t(`op_${String(c.op)}` as NodeKey)} ${s(c.value)}`.trim()
    case 'cond.ab_split': return abVariants(c).map(v => `${v.key.toUpperCase()} ${v.weight}%`).join(' · ')
    case 'act.wa_text': case 'act.sms': case 'act.instagram': return s(c.text) || t('sum_empty')
    case 'act.email': return s(c.subject) || t('sum_empty')
    case 'act.wa_template': return s(c.name) || t('sum_empty')
    case 'act.wa_products': return Array.isArray(c.product_ids) && c.product_ids.length ? t('sum_products', { n: c.product_ids.length }) : t('sum_empty')
    case 'act.create_task': return s(c.title) || t('sum_empty')
    case 'act.create_deal': return s(c.title) || t('sum_empty')
    case 'act.update_field': return s(c.field) ? `${s(c.field).replace(/^var\./, '')} = ${s(c.value)}` : t('sum_empty')
    case 'act.set_lifecycle': return t(`lc_${String(c.stage)}` as NodeKey)
    case 'act.handoff': return t(c.to === 'ai' ? 'to_ai' : 'to_human')
    case 'act.webhook': { const u = s(c.url); try { return u ? new URL(u).host : t('sum_empty') } catch { return u || t('sum_empty') } }
    case 'act.sequence': return find(lists.sequences, c.sequence_id)?.name || t('sum_empty')
    case 'act.run_flow': return find(lists.flows, c.flow_id)?.name || t('sum_empty')
    case 'goal': return t(`goal_${String(c.goal || 'order_paid')}` as NodeKey) + (s(c.value) ? ` · ${s(c.value)}` : '')
    default: return ''
  }
}

/** Label of an output handle. */
export function handleLabel(h: string, t: (k: NodeKey, v?: Record<string, string | number>) => string): string {
  if (h === 'next') return ''
  if (h === 'yes') return t('h_yes')
  if (h === 'no') return t('h_no')
  if (h === 'event') return t('h_event')
  if (h === 'timeout') return t('h_timeout')
  return t('h_variant', { k: h.toUpperCase() })
}

export function groupOf(type: string): PaletteGroup {
  return getNodeType(type)?.group || 'integrations'
}
