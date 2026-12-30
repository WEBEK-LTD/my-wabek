// What a team member may open: a role, then one level per section, then their numbers.
// The roles and sections come from the server (lib/team-catalog.ts there).
import React from 'react'
import { Pressable, View } from 'react-native'
import { useWT, type WorkKey } from '@/i18n/work'
import { LEVELS, withLevel, withPreset, type Access, type Catalog, type Level, type TeamAnswer } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { T } from '@/components/ui'
import { OptionChips, Panel } from '@/components/GrowthKit'
import { Icon } from '@/components/Icon'
import { usePhone } from '@/lib/usePhone'

/** `numbers`: null = every number, also those linked later. */
export function AccessEditor({ catalog, value, onChange, instances, numbers, onNumbers }: {
  catalog: Catalog
  value: Access
  onChange: (v: Access) => void
  instances: TeamAnswer['instances']
  numbers: string[] | null
  onNumbers: (v: string[] | null) => void
}) {
  const wt = useWT()
  const { phoneText } = usePhone()
  const all = value.preset === 'admin'
  return (
    <>
      <Panel title={wt('wk_tm_template')}>
        <View style={{ gap: 8 }} accessibilityRole="radiogroup">
          {catalog.presets.map(p => {
            const on = p.key === value.preset
            return (
              <Pressable key={p.key} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${p.label}, ${p.desc}`} onPress={() => onChange(withPreset(p.key, value, catalog))}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: on ? 1.5 : 1, borderColor: on ? C.teal : C.line, backgroundColor: on ? C.chip : C.surface }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="semibold" size={14}>{p.label}</T>
                  <T size={12} color={C.muted}>{p.desc}</T>
                </View>
                {on ? <Icon name="check" size={18} color={C.teal} /> : null}
              </Pressable>
            )
          })}
        </View>
      </Panel>
      {all ? null : (
        <Panel title={wt('wk_tm_sections')}>
          <View>
            {catalog.groups.map((g, i) => (
              <View key={g.key} style={{ paddingVertical: 10, gap: 8, borderBottomWidth: i === catalog.groups.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <T size={13.5}>{g.label}</T>
                <Levels label={g.label} value={value.areas[g.key] || 'none'} onChange={l => onChange(withLevel(g.key, l, value, catalog))} />
              </View>
            ))}
          </View>
        </Panel>
      )}
      <View style={{ paddingHorizontal: 20 }}><T size={12} color={C.muted}>{wt('wk_tm_owner_only')}</T></View>
      {instances.length ? (
        <Panel title={wt('wk_tm_numbers')}>
          <OptionChips multi value={numbers ? numbers : ['all']} onChange={k => {
            if (k === 'all') onNumbers(null)
            else onNumbers(numbers?.includes(k) ? numbers.filter(x => x !== k) : [...(numbers || []), k])
          }} items={[{ key: 'all', label: wt('wk_tm_all_numbers') }, ...instances.map(n => ({
            key: n.id,
            label: (n.display_name || (n.phone_number === 'pending' ? wt('wk_tm_number_new') : phoneText(n.phone_number)) || '—') + (n.connected ? '' : ` · ${wt('wk_tm_number_off')}`),
          }))]} />
          <T size={12} color={numbers && !numbers.length ? C.warning : C.muted}>{wt(numbers && !numbers.length ? 'wk_tm_no_numbers' : 'wk_tm_numbers_hint')}</T>
        </Panel>
      ) : null}
    </>
  )
}

function Levels({ label, value, onChange }: { label: string; value: Level; onChange: (l: Level) => void }) {
  const wt = useWT()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: C.bg }}>
      {LEVELS.map(l => {
        const on = l === value
        return (
          <Pressable key={l} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(l)}
            style={{ flex: 1, minHeight: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? (l === 'none' ? C.surface : l === 'view' ? C.chip : C.deep) : 'transparent', borderWidth: on && l === 'none' ? 1 : 0, borderColor: C.line }}>
            <T w={on ? 'semibold' : 'regular'} size={12.5} color={on ? (l === 'edit' ? C.onDeep : l === 'view' ? C.chipInk : C.ink) : C.muted}>{wt(`wk_tm_l_${l}` as WorkKey)}</T>
          </Pressable>
        )
      })}
    </View>
  )
}
