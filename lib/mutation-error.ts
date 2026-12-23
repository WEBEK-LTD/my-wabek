// What the person reads when an action failed and its page says nothing itself:
// the reason the server gave, else "not saved, try again". The default of every
// useMutation (pages/_app.tsx); a mutation with its own onError never gets here.
import toast from 'react-hot-toast'

export async function reportMutationError(error: unknown): Promise<void> {
  const [{ apiCodeMessage }, { translate }, { getStoredLang }, dict] = await Promise.all([
    import('./api-error-text'), import('./i18n-local'), import('./i18n'), import('@/locales/dashboard/api-errors'),
  ])
  const lang = document.documentElement.lang || getStoredLang()
  const data = (error as { response?: { data?: Parameters<typeof apiCodeMessage>[0] } } | null)?.response?.data
  toast.error(apiCodeMessage(data, lang) || translate(dict.default, lang, 'action_failed'))
}
