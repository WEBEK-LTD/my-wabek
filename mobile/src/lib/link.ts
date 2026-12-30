// What the phone does without the app being open (modules/wabek-link): replies from a
// notification, and the session of the watch app. Both follow the app's own session.
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { linkAvailable, setLinkSession } from '../../modules/wabek-link'
import { translate, type Key } from '@/i18n'
import { API_URL } from './api'
import { getItem, KEYS } from './storage'

/** `code` of POST /api/mobile/chats → why the reply was not sent. */
const PROBLEMS: Record<string, Key> = {
  outside_window: 'reply_window', number_offline: 'reply_offline', number_removed: 'reply_offline', opted_out: 'reply_opted_out',
  limit: 'reply_limit', unknown: 'reply_unknown', failed: 'reply_failed',
}

/** After signing in or out, a new token, another language. */
export async function syncLink(): Promise<void> {
  if (!linkAvailable) return
  try {
    const token = await getItem(KEYS.token)
    const lang = (await getItem(KEYS.lang)) === 'ar' ? 'ar' : 'en'
    if (!token) return void setLinkSession(null)
    setLinkSession({ token, api: API_URL, lang, problems: Object.fromEntries(Object.entries(PROBLEMS).map(([k, v]) => [k, translate(lang, v)])) })
  } catch {
    /* the phone refused to store it: replying opens the app as before */
  }
}

/** The "Reply" button of a message notification; false when this phone cannot have it. */
export async function registerReplyButton(lang: 'en' | 'ar'): Promise<boolean> {
  if (!linkAvailable || Platform.OS === 'web') return false
  try {
    await Notifications.setNotificationCategoryAsync('message', [{
      identifier: 'reply',
      buttonTitle: translate(lang, 'reply_button'),
      textInput: { submitButtonTitle: translate(lang, 'reply_send'), placeholder: translate(lang, 'reply_placeholder') },
      options: { opensAppToForeground: false, isAuthenticationRequired: true },
    }])
    return true
  } catch {
    return false
  }
}
