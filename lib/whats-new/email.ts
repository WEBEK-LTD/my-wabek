// The "What's new" design of an email broadcast: same content as the notice in
// the dashboard. Subject, opening text and button come from the broadcast, so the
// admin can still edit them; the feature list comes from the release.
import { translate } from '../i18n-local'
import { escapeHtml } from '../security'
import { appBaseUrl, emailButton, emailDir, emailLayout, type EmailBrand, type EmailLang } from '../email'
import { RELEASE } from './release'
import messages from '@/locales/dashboard/whats-new'

const base = () => { const u = appBaseUrl(); return /^https:\/\//i.test(u) ? u : 'https://waabek.com' }
const art = (name: string) => `${base()}/brand/whats-new/${name}.png`

export function releaseEmailHtml(o: { lang: EmailLang; brand: EmailBrand; subject: string; introHtml: string; button: { url: string; label: string } | null; stopUrl: string | null }): string {
  const { lang, brand } = o
  const d = emailDir(lang)
  const t = (k: keyof typeof messages.en) => escapeHtml(translate(messages, lang, k, { brand: brand.name }))
  const gap = d.rtl ? 'padding:0 0 0 16px' : 'padding:0 16px 0 0'
  const heroHtml = `<p style="margin:36px 0 16px;font-family:${d.font};font-size:13px;line-height:1.4;font-weight:700;color:#8BE07A">${t('badge')}</p>
<h1 style="margin:0 0 12px;font-family:${d.font};font-size:32px;line-height:1.25;font-weight:800;color:#FFFFFF">${t('title')}</h1>
<p style="margin:0 0 22px;font-family:${d.font};font-size:16px;line-height:1.6;color:#B9D6D4">${t('sub')}</p>
<img src="${escapeHtml(art('hero'))}" width="520" alt="" style="display:block;width:100%;max-width:520px;height:auto;margin:0 auto;border:0">`
  const rows = RELEASE.items.map((it, i) => `<tr>
<td class="em-line" width="44" valign="top" style="${gap};padding-top:20px;padding-bottom:20px;${i ? 'border-top:1px solid #E2EBEB' : ''}"><img src="${escapeHtml(art(it.key))}" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border:0"></td>
<td class="em-line" valign="top" style="padding:20px 0;text-align:${d.align};${i ? 'border-top:1px solid #E2EBEB' : ''}">
<p class="em-ink" style="margin:0 0 4px;font-family:${d.font};font-size:17px;line-height:1.4;font-weight:700;color:#0B2427">${t(`${it.key}_t`)}</p>
<p class="em-text" style="margin:0;font-family:${d.font};font-size:15px;line-height:1.65;color:#3D5154">${t(`${it.key}_d`)}</p></td>
</tr>`).join('\n')
  const bodyHtml = `${o.introHtml}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${d.dir}" style="margin:6px 0 10px">${rows}</table>
<p class="em-text" style="margin:0 0 24px;font-family:${d.font};font-size:15px;line-height:1.65;color:#3D5154;text-align:${d.align}">${t('more')}</p>
${o.button ? emailButton(o.button.label, o.button.url, lang) : ''}`
  return emailLayout({ lang, brand, title: o.subject, preheader: translate(messages, lang, 'mail_pre', { brand: brand.name }), heroHtml, bodyHtml, stopUrl: o.stopUrl || undefined })
}

/** The feature list for mail programs that only show text. */
export const releaseEmailText = (lang: EmailLang, brand: string) => [
  ...RELEASE.items.map(it => `• ${translate(messages, lang, `${it.key}_t`, { brand })}\n  ${translate(messages, lang, `${it.key}_d`, { brand })}`),
  translate(messages, lang, 'more', { brand }),
].join('\n\n')
