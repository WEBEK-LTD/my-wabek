import { Platform } from 'react-native'
import * as Crypto from 'expo-crypto'
import { getItem, setItem } from './storage'

/** A stable per-install id so "trust this device" works across sign-ins. */
export async function deviceFingerprint(): Promise<string> {
  const k = 'wabek_device_id'
  let id = await getItem(k)
  if (!id) {
    id = Crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    await setItem(k, id)
  }
  return `${Platform.OS}-${id}`
}

/** Credentials of the sign-in waiting for its code (memory only, never stored) — used to resend the code. */
export const pendingLogin: { email: string; password: string } = { email: '', password: '' }

/** The sign-up waiting for its email code (memory only) — posting it again re-sends the code. */
/** "Asia/Riyadh"; undefined when the phone does not say. */
export function deviceTimeZone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined } catch { return undefined }
}

export const pendingRegistration: { name: string; email: string; password: string; phone: string; timezone?: string } = { name: '', email: '', password: '', phone: '' }
