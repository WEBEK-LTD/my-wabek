import { useEffect, useState } from 'react'
import { useLangT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'

const KEY = 'wabek_help_lang'
const known = (v: string | null) => (v && /^(en|ar|fr|tr)$/.test(v) ? v : null)

/**
 * Texts of the public help centre. It opens in the language of the business
 * (`fallback`), not in the site's own default: the reader has never chosen
 * anything here. What they pick on the page, or `?lang=` in the link, is kept.
 */
export function useHelpT(fallback: string) {
  const [picked, setPicked] = useState<string | null>(null)
  const setLang = (l: string) => {
    setPicked(l)
    try { localStorage.setItem(KEY, l) } catch { /* storage blocked: for this page only */ }
  }
  useEffect(() => {
    const fromLink = known(new URLSearchParams(window.location.search).get('lang'))
    if (fromLink) return setLang(fromLink)
    try { setPicked(known(localStorage.getItem(KEY))) } catch { /* storage blocked */ }
  }, [])
  const lang = picked || fallback
  const tools = useLangT(messages, lang)
  // The document follows the page (screen readers, hyphenation, spell checking).
  useEffect(() => {
    const el = document.documentElement
    const apply = () => { el.lang = lang; el.dir = lang === 'ar' ? 'rtl' : 'ltr' }
    apply()
    // The site shell sets its own language once after mounting.
    const id = setTimeout(apply, 0)
    return () => clearTimeout(id)
  }, [lang])
  return { ...tools, setLang }
}

export type HelpT = ReturnType<typeof useHelpT>
