import type { ReactNode } from 'react'
import {
  ShieldCheckIcon, CodeBracketIcon, MegaphoneIcon, LifebuoyIcon, EyeIcon, AdjustmentsHorizontalIcon, CheckIcon,
} from '@heroicons/react/24/outline'
import { Badge, cn } from '@/components/ui'
import {
  PERM_GROUPS, PERM_PRESETS, PRESET_MAPS,
  type PermGroup, type PermLevel, type PermPreset, type PermissionMap,
} from '@/lib/team-permissions'

export type PermissionsValue = { preset: PermPreset; areas: PermissionMap }

const PRESET_ICONS: Record<PermPreset, typeof EyeIcon> = {
  admin: ShieldCheckIcon, developer: CodeBracketIcon, marketing: MegaphoneIcon,
  support: LifebuoyIcon, viewer: EyeIcon, custom: AdjustmentsHorizontalIcon,
}
const LEVELS: PermLevel[] = ['none', 'view', 'edit']

export const presetValue = (preset: Exclude<PermPreset, 'custom'>): PermissionsValue => ({ preset, areas: { ...PRESET_MAPS[preset] } })

/** Which template a set of levels matches (or 'custom'). */
function matchPreset(areas: PermissionMap): PermPreset {
  for (const p of PERM_PRESETS) {
    if (p === 'custom') continue
    if (PERM_GROUPS.every(g => PRESET_MAPS[p][g] === areas[g])) return p
  }
  return 'custom'
}

export type NumberOption = { id: string; display_name?: string | null; phone_number?: string | null; connected?: boolean }
type T = (key: string, vars?: Record<string, unknown>) => string

/** The numbers a member may use. `value`: null = all numbers, [] = none. */
export function NumberPicker({ t, numbers, value, onAll, onToggle, className }: {
  t: T; numbers: NumberOption[]; value: string[] | null; onAll: () => void; onToggle: (id: string) => void; className?: string
}) {
  const pill = (key: string, on: boolean, onClick: () => void, label: ReactNode) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn('inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition',
        on ? 'border-transparent bg-brand-gradient text-[#04282C]' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink')}
    >
      {on && <CheckIcon className="h-3 w-3" aria-hidden="true" />}
      {label}
    </button>
  )
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)} role="group" aria-label={t('permNumbers')}>
      {pill('all', !value, () => { if (value) onAll() }, t('allNumbers'))}
      {numbers.map(n => pill(n.id, !!value?.includes(n.id), () => onToggle(n.id), <>
        {n.display_name ? <bdi>{n.display_name}</bdi> : n.phone_number === 'pending' ? t('pendingNumber') : <span dir="ltr">{n.phone_number}</span>}
        {n.connected === false && <span className="font-normal opacity-80">· {t('notConnected')}</span>}
      </>))}
      {value?.length === 0 && <Badge tone="warning">{t('noNumbers')}</Badge>}
    </div>
  )
}

export default function PermissionsEditor({ value, onChange, t, numbers, selectedNumbers, onNumbersChange }: {
  value: PermissionsValue
  onChange: (v: PermissionsValue) => void
  t: T
  /** Owner's numbers: the member can be limited to some of them. */
  numbers: NumberOption[]
  /** null = all numbers. */
  selectedNumbers: string[] | null
  onNumbersChange: (ids: string[] | null) => void
}) {
  const isAdmin = value.preset === 'admin'
  const setLevel = (g: PermGroup, l: PermLevel) => {
    const areas = { ...value.areas, [g]: l }
    onChange({ preset: matchPreset(areas), areas })
  }
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">{t('permTemplate')}</legend>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
          {PERM_PRESETS.map(p => {
            const Icon = PRESET_ICONS[p]
            const selected = value.preset === p
            return (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => (p === 'custom' ? onChange({ ...value, preset: 'custom' }) : onChange(presetValue(p)))}
                className={cn('rounded-card border p-3 text-start transition', selected ? 'border-brand-teal bg-chip/40 shadow-ring' : 'border-line hover:border-line-strong')}
              >
                <span className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface-3 text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                  <span className="text-sm font-semibold text-ink">{t(`preset_${p}`)}</span>
                </span>
                <span className="mt-2 block text-xs leading-relaxed text-muted">{t(`presetDesc_${p}`)}</span>
              </button>
            )
          })}
        </div>
      </fieldset>

      <fieldset disabled={isAdmin} className={cn(isAdmin && 'opacity-60')}>
        <legend className="mb-2 text-sm font-medium text-ink">{t('permSections')}</legend>
        <div className="divide-y divide-line-soft rounded-card border border-line">
          {PERM_GROUPS.map(g => (
            <div key={g} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span id={`perm-${g}`} className="text-sm text-body">{t(`group_${g}`)}</span>
              <div className="inline-flex rounded-full border border-line bg-surface-2 p-0.5" role="radiogroup" aria-labelledby={`perm-${g}`}>
                {LEVELS.map(l => {
                  const on = value.areas[g] === l
                  return (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setLevel(g, l)}
                      className={cn('rounded-full px-3 py-1 text-xs font-medium transition',
                        on ? (l === 'none' ? 'bg-surface-3 text-ink' : l === 'view' ? 'bg-chip text-chip-ink' : 'bg-brand-gradient text-[#04282C]') : 'text-muted hover:text-ink')}
                    >
                      {t(`level_${l}`)}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">{t('ownerOnlyNote')}</p>
      </fieldset>

      {(numbers.length > 0 || selectedNumbers) && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('permNumbers')}</legend>
          <NumberPicker t={t} numbers={numbers} value={selectedNumbers} onAll={() => onNumbersChange(null)}
            onToggle={id => onNumbersChange(selectedNumbers?.includes(id) ? selectedNumbers.filter(x => x !== id) : [...(selectedNumbers || []), id])} />
          <p className="mt-2 text-xs text-muted">{t(selectedNumbers?.length === 0 ? 'noNumbersHint' : 'permNumbersHint')}</p>
        </fieldset>
      )}
    </div>
  )
}
