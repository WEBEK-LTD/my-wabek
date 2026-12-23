// One language switch for every page: this device and, for a signed-in person,
// the profile (which wins over the device, hooks/useTranslation.ts).
import axios from 'axios'
import { rememberLangChosen, setStoredLang, whenLangLoaded } from './i18n'
import { useAuthStore } from './store'

/** Switches once the dictionary is loaded (right away when it already is). */
export function changeLanguage(code: string, done?: () => void): void {
  whenLangLoaded(code, () => {
    setStoredLang(code)
    rememberLangChosen()
    done?.()
    window.dispatchEvent(new CustomEvent('langchange', { detail: code }))
    const { user, setUser } = useAuthStore.getState()
    if (!user) return
    setUser({ ...user, language: code })
    axios.put('/api/settings/profile', { language: code }).catch(() => {})
  })
}
