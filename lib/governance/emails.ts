// The two governance emails (agency workspace invitation, IP allow-list
// recovery link) in the account's language. Plain, escaped HTML sent through
// lib/email.ts (nothing is sent when SMTP is not configured).
import { sendEmail, appBaseUrl, normalizeEmailLang, type EmailLang } from '../email'
import { escapeHtml } from '../security'

const TEXT: Record<'invite' | 'recovery', Record<EmailLang, { subject: string; body: string; button: string; foot: string }>> = {
  invite: {
    en: { subject: '{agency} asks for access to your WABEK workspace', body: '{agency} ({email}) would like to manage your WABEK workspace as your agency. You choose the access level, and you can remove it at any time from Settings → Workspaces.', button: 'Review the request', foot: 'If you do not know this agency, ignore this email. Nothing changes until you accept.' },
    ar: { subject: '{agency} تطلب الوصول إلى مساحة عملك في WABEK', body: 'ترغب {agency} ({email}) في إدارة مساحة عملك في WABEK بصفتها وكالتك. أنت تحدد مستوى الوصول، ويمكنك إلغاؤه في أي وقت من الإعدادات ← مساحات العمل.', button: 'مراجعة الطلب', foot: 'إذا لم تكن تعرف هذه الوكالة فتجاهل هذه الرسالة. لن يتغير شيء حتى توافق.' },
    fr: { subject: '{agency} demande l’accès à votre espace WABEK', body: '{agency} ({email}) souhaite gérer votre espace WABEK en tant qu’agence. Vous choisissez le niveau d’accès et pouvez le retirer à tout moment dans Paramètres → Espaces de travail.', button: 'Voir la demande', foot: 'Si vous ne connaissez pas cette agence, ignorez cet e-mail. Rien ne change tant que vous n’acceptez pas.' },
    tr: { subject: '{agency} WABEK çalışma alanınıza erişim istiyor', body: '{agency} ({email}) WABEK çalışma alanınızı ajansınız olarak yönetmek istiyor. Erişim düzeyini siz seçersiniz ve Ayarlar → Çalışma alanları bölümünden istediğiniz zaman kaldırabilirsiniz.', button: 'İsteği incele', foot: 'Bu ajansı tanımıyorsanız bu e-postayı yok sayın. Siz kabul edene kadar hiçbir şey değişmez.' },
  },
  recovery: {
    en: { subject: 'Turn off your IP allow-list', body: 'Someone asked to turn off the IP allow-list of your WABEK account so it can be used from any network again. Use the button within 30 minutes.', button: 'Turn off the allow-list', foot: 'If this was not you, ignore this email: your allow-list stays on.' },
    ar: { subject: 'إيقاف قائمة عناوين IP المسموح بها', body: 'طلب أحدهم إيقاف قائمة عناوين IP المسموح بها في حساب WABEK الخاص بك ليعمل من أي شبكة مجددًا. استخدم الزر خلال 30 دقيقة.', button: 'إيقاف القائمة', foot: 'إذا لم تكن أنت من طلب ذلك فتجاهل هذه الرسالة: ستبقى القائمة مفعّلة.' },
    fr: { subject: 'Désactiver votre liste d’IP autorisées', body: 'Quelqu’un a demandé de désactiver la liste d’adresses IP autorisées de votre compte WABEK pour l’utiliser à nouveau depuis n’importe quel réseau. Utilisez le bouton dans les 30 minutes.', button: 'Désactiver la liste', foot: 'Si ce n’était pas vous, ignorez cet e-mail : la liste reste active.' },
    tr: { subject: 'IP izin listenizi kapatın', body: 'Birisi WABEK hesabınızın IP izin listesini kapatıp hesabı yeniden her ağdan kullanılabilir yapmak istedi. Düğmeyi 30 dakika içinde kullanın.', button: 'İzin listesini kapat', foot: 'Bu siz değilseniz bu e-postayı yok sayın: izin listeniz açık kalır.' },
  },
}

function fill(s: string, vars: Record<string, string>): string {
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))
}

function html(t: { subject: string; body: string; button: string; foot: string }, url: string, vars: Record<string, string>, lang: EmailLang): string {
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const esc = (s: string) => escapeHtml(fill(s, vars))
  return `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;background:#f4f6f8;font-family:Segoe UI,Tahoma,Arial,sans-serif;color:#1f2937">
<div style="max-width:520px;margin:24px auto;background:#fff;border-radius:14px;padding:28px;text-align:${dir === 'rtl' ? 'right' : 'left'}">
<h1 style="font-size:18px;margin:0 0 12px">${esc(t.subject)}</h1>
<p style="font-size:14px;line-height:1.6;margin:0 0 20px">${esc(t.body)}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600;font-size:14px">${esc(t.button)}</a></p>
<p style="font-size:12px;color:#6b7280;margin:0">${esc(t.foot)}</p></div></body></html>`
}

export async function sendGovEmail(kind: 'invite' | 'recovery', to: string, url: string, vars: Record<string, string>, rawLang?: unknown): Promise<boolean> {
  const lang = normalizeEmailLang(rawLang)
  const t = TEXT[kind][lang]
  return sendEmail({ to, subject: fill(t.subject, vars), html: html(t, url, vars, lang), text: `${fill(t.body, vars)}\n\n${url}\n\n${fill(t.foot, vars)}` })
}

export const appUrl = (path: string) => `${appBaseUrl().replace(/\/$/, '')}${path}`
