// The email about the release as the admin composer starts with it: subject,
// opening text and button per language. The feature list is added when it is sent.
import { translate } from '../i18n-local'
import { RELEASE } from './release'
import messages from '@/locales/dashboard/whats-new'

const LANGS = ['en', 'ar', 'fr', 'tr'] as const

export function releaseDraft(brand: string, siteUrl: string) {
  const each = (key: 'mail_subject' | 'mail_intro' | 'mail_cta') =>
    Object.fromEntries(LANGS.map(l => [l, translate(messages, l, key, { brand })])) as Record<(typeof LANGS)[number], string>
  return {
    release: RELEASE.id, subject: each('mail_subject'), body: each('mail_intro'),
    buttonOn: true, buttonUrl: `${siteUrl.replace(/\/+$/, '')}/dashboard`, buttonLabel: each('mail_cta'),
  }
}
