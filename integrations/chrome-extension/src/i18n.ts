// Language of the side panel. The texts are in texts.ts.
import { DICTS, type Key } from './texts'

export { DICTS, LANGS, type Key } from './texts'

let lang = 'en'
export function setLang(l: string | null) {
  const ui = (l || chrome.i18n.getUILanguage() || 'en').slice(0, 2)
  lang = DICTS[ui] ? ui : 'en'
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
}
export const currentLang = () => lang
export function t(k: Key, vars?: Record<string, string | number>): string {
  const s = DICTS[lang][k] ?? DICTS.en[k]!
  return vars ? s.replace(/\{(\w+)\}/g, (m, v) => (vars[v] === undefined ? m : String(vars[v]))) : s
}
export const locale = () => (lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang)
