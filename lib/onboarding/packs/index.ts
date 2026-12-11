// Registry of the industry template packs (#46). Static data, safe on the client.
import type { IndustryPack, PackId, PackLang } from './types'
import { PACK_IDS } from './types'
import real_estate from './real_estate'
import clinic from './clinic'
import education from './education'
import restaurant from './restaurant'
import car_dealer from './car_dealer'
import gym from './gym'
import online_store from './online_store'
import agency from './agency'
import salon from './salon'

export const PACKS: Record<PackId, IndustryPack> = {
  real_estate, clinic, education, restaurant, car_dealer, gym, online_store, agency, salon,
}

export const PACK_LIST: IndustryPack[] = PACK_IDS.map(id => PACKS[id])

/** Card summary of a pack in one language (counts of what it brings). */
export function packSummary(p: IndustryPack, lang: PackLang) {
  return {
    id: p.id, version: p.version, icon: p.icon, accent: p.accent, name: p.name[lang], description: p.description[lang],
    counts: {
      pipelines: p.pipelines.length, stages: p.pipelines.reduce((n, x) => n + x.stages.length, 0), fields: p.fields.length,
      tags: p.tags.length, quick_replies: p.quickReplies.length, message_templates: p.messageTemplates.length,
      automations: p.automations.length, services: p.services.length, articles: p.articles.length,
    },
  }
}
export type PackSummary = ReturnType<typeof packSummary>

export const packLang = (v: unknown, fallback: PackLang = 'en'): PackLang => (v === 'en' || v === 'ar' || v === 'fr' || v === 'tr' ? v : fallback)
