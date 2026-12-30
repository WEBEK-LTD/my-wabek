// What the phone app's team screens need to show and change a member's access: the
// templates and sections with their texts. They come from here, so the app follows the web
// when a section is added, without a new build.
import { PERM_GROUPS, PERM_PRESETS, PRESET_MAPS, type PermissionMap } from './team-permissions'
import { translate } from './i18n-local'
import texts from '@/locales/dashboard/team'

export interface TeamCatalog {
  presets: { key: string; label: string; desc: string; areas: PermissionMap | null }[]
  groups: { key: string; label: string }[]
}

export function teamCatalog(lang: string): TeamCatalog {
  const t = (key: string) => translate(texts, lang, key as keyof typeof texts.en)
  return {
    presets: PERM_PRESETS.map(p => ({ key: p, label: t(`preset_${p}`), desc: t(`presetDesc_${p}`), areas: p === 'custom' ? null : PRESET_MAPS[p] })),
    groups: PERM_GROUPS.map(g => ({ key: g, label: t(`group_${g}`) })),
  }
}
