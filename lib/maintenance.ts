import { getSetting } from './settings'

/**
 * Maintenance mode (Admin → Settings → General). While it is on, customers
 * cannot sign in, sign up or use the dashboard and the mobile app: their requests
 * get 503 with the code `maintenance`. Admins, support sessions, API keys,
 * webhooks, background jobs, the public site and links sent to customers go on.
 * Read at most every 30 seconds; when the setting cannot be read the platform
 * stays open.
 */
export async function maintenanceOn(): Promise<boolean> {
  const v = await getSetting('maintenance_mode', false, 30_000)
  return v === true || v === 'true'
}

const TEXT: Record<string, string> = {
  en: 'We are doing maintenance. Please try again in a few minutes.',
  ar: 'نُجري صيانة حاليًا. حاول مرة أخرى بعد بضع دقائق.',
  fr: 'Maintenance en cours. Réessayez dans quelques minutes.',
  tr: 'Bakım yapıyoruz. Lütfen birkaç dakika sonra tekrar deneyin.',
}

export function maintenanceError(lang: string | null | undefined) {
  return { error: TEXT[lang || ''] || TEXT.en, code: 'maintenance' as const }
}
