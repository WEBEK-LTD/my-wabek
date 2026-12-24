// The "All pages" window must offer every page of a grouped section, once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DASHBOARD_SECTIONS } from '@/components/layout/nav'
import { NAV_GROUPS } from '@/components/layout/nav-groups'
import en from '@/lib/i18n/en'
import ar from '@/lib/i18n/ar'
import fr from '@/lib/i18n/fr'
import tr from '@/lib/i18n/tr'

for (const [id, groups] of Object.entries(NAV_GROUPS)) {
  test(`every page of "${id}" stands under exactly one heading`, () => {
    const section = DASHBOARD_SECTIONS.find(s => s.id === id)
    assert.ok(section)
    assert.deepEqual(groups.flatMap(g => g.hrefs).sort(), section.items.map(i => i.href).sort())
  })
  test(`the headings of "${id}" exist in every language`, () => {
    for (const words of [en, ar, fr, tr] as unknown as Record<string, string>[]) for (const g of groups) assert.ok(words[g.labelKey], g.labelKey)
  })
}
