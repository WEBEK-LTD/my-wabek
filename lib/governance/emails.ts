// The governance emails (agency workspace invitation, IP allow-list recovery
// link, support access, changed SSO settings) in the account's language.
// Plain, escaped HTML sent through lib/email.ts (nothing is sent when SMTP is
// not configured).
import { sendEmail, appBaseUrl, normalizeEmailLang, type EmailLang } from '../email'
import { escapeHtml } from '../security'

type GovEmail = 'invite' | 'recovery' | 'support' | 'sso'

const TEXT: Record<GovEmail, Record<EmailLang, { subject: string; body: string; button: string; foot: string }>> = {
  invite: {
    en: { subject: '{agency} asks for access to your WABEK workspace', body: '{agency} ({email}) would like to manage your WABEK workspace as your agency. You choose the access level, and you can remove it at any time from Settings → Workspaces.', button: 'Review the request', foot: 'If you do not know this agency, ignore this email. Nothing changes until you accept.' },
    ar: { subject: '{agency} تطلب الوصول إلى مساحة عملك في WABEK', body: 'ترغب {agency} ({email}) في إدارة مساحة عملك في WABEK بصفتها وكالتك. أنت تحدد مستوى الوصول، ويمكنك إلغاؤه في أي وقت من الإعدادات ← مساحات العمل.', button: 'مراجعة الطلب', foot: 'إذا لم تكن تعرف هذه الوكالة فتجاهل هذه الرسالة. لن يتغير شيء حتى توافق.' },
    fr: { subject: '{agency} demande l’accès à votre espace WABEK', body: '{agency} ({email}) souhaite gérer votre espace WABEK en tant qu’agence. Vous choisissez le niveau d’accès et pouvez le retirer à tout moment dans Paramètres → Espaces de travail.', button: 'Voir la demande', foot: 'Si vous ne connaissez pas cette agence, ignorez cet e-mail. Rien ne change tant que vous n’acceptez pas.' },
    tr: { subject: '{agency} WABEK çalışma alanınıza erişim istiyor', body: '{agency} ({email}) WABEK çalışma alanınızı ajansınız olarak yönetmek istiyor. Erişim düzeyini siz seçersiniz ve Ayarlar → Çalışma alanları bölümünden istediğiniz zaman kaldırabilirsiniz.', button: 'İsteği incele', foot: 'Bu ajansı tanımıyorsanız bu e-postayı yok sayın. Siz kabul edene kadar hiçbir şey değişmez.' },
  },
  // Admin "Log in as user" (lib/impersonation/server.ts).
  support: {
    en: { subject: 'WABEK support accessed your account', body: 'WABEK support accessed your account for: {reason}. The session is listed in Settings → Security as “Support access by WABEK”, where you can end it, and every change made is in your audit log.', button: 'Review your sessions', foot: 'Support never sees or changes your password, two-step verification, API key secrets, payment methods or subscription. If you did not expect this, reply to this email.' },
    ar: { subject: 'دعم WABEK دخل إلى حسابك', body: 'دخل دعم WABEK إلى حسابك من أجل: {reason}. تظهر الجلسة في الإعدادات ← الأمان باسم «وصول دعم WABEK» ويمكنك إنهاؤها من هناك، وكل تغيير يُجرى مسجَّل في سجل التدقيق.', button: 'مراجعة جلساتك', foot: 'لا يرى الدعم ولا يغيّر كلمة المرور أو التحقق بخطوتين أو أسرار مفاتيح API أو وسائل الدفع أو الاشتراك. إن لم تكن تتوقع ذلك فرُدّ على هذه الرسالة.' },
    fr: { subject: 'Le support WABEK a accédé à votre compte', body: 'Le support WABEK a accédé à votre compte pour : {reason}. La session apparaît dans Paramètres → Sécurité sous « Accès du support WABEK », où vous pouvez y mettre fin, et chaque modification figure dans votre journal d’audit.', button: 'Voir vos sessions', foot: 'Le support ne voit ni ne modifie jamais votre mot de passe, la validation en deux étapes, les secrets des clés API, vos moyens de paiement ou votre abonnement. Si vous ne vous y attendiez pas, répondez à cet e-mail.' },
    tr: { subject: 'WABEK destek ekibi hesabınıza erişti', body: 'WABEK destek ekibi hesabınıza şu nedenle erişti: {reason}. Oturum Ayarlar → Güvenlik bölümünde “WABEK destek erişimi” olarak listelenir ve oradan sonlandırabilirsiniz; yapılan her değişiklik denetim kaydınızdadır.', button: 'Oturumlarınızı inceleyin', foot: 'Destek ekibi parolanızı, iki adımlı doğrulamayı, API anahtarı gizli bilgilerini, ödeme yöntemlerinizi veya aboneliğinizi asla görmez ya da değiştirmez. Bunu beklemiyorsanız bu e-postayı yanıtlayın.' },
  },
  sso: {
    en: { subject: 'Your WABEK single sign-on settings were changed', body: 'The single sign-on (SSO) settings of your WABEK account were changed. Identity provider now: {issuer}. People in your account can sign in through it, so check that you made this change.', button: 'Review the settings', foot: 'If this was not you, change your password, sign out of all devices, then correct the single sign-on settings.' },
    ar: { subject: 'تغيّرت إعدادات الدخول الموحّد في WABEK', body: 'تغيّرت إعدادات الدخول الموحّد (SSO) في حسابك على WABEK. مزوّد الهوية الآن: {issuer}. يمكن الدخول إلى حسابك من خلاله، فتأكد أنك من أجرى هذا التغيير.', button: 'مراجعة الإعدادات', foot: 'إذا لم تكن أنت من أجرى التغيير فغيّر كلمة المرور، وسجّل الخروج من كل الأجهزة، ثم صحّح إعدادات الدخول الموحّد.' },
    fr: { subject: 'Vos réglages d’authentification unique WABEK ont changé', body: 'Les réglages d’authentification unique (SSO) de votre compte WABEK ont été modifiés. Fournisseur d’identité actuel : {issuer}. Il permet de se connecter à votre compte ; vérifiez que cette modification vient de vous.', button: 'Vérifier les réglages', foot: 'Si ce n’était pas vous, changez votre mot de passe, déconnectez tous les appareils, puis corrigez les réglages d’authentification unique.' },
    tr: { subject: 'WABEK çoklu oturum açma ayarlarınız değişti', body: 'WABEK hesabınızın çoklu oturum açma (SSO) ayarları değiştirildi. Geçerli kimlik sağlayıcı: {issuer}. Hesabınıza bu sağlayıcıyla giriş yapılabilir; değişikliği sizin yaptığınızdan emin olun.', button: 'Ayarları inceleyin', foot: 'Bu siz değilseniz şifrenizi değiştirin, tüm cihazlardan çıkış yapın, ardından çoklu oturum açma ayarlarını düzeltin.' },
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

export async function sendGovEmail(kind: GovEmail, to: string, url: string, vars: Record<string, string>, rawLang?: unknown): Promise<boolean> {
  const lang = normalizeEmailLang(rawLang)
  const t = TEXT[kind][lang]
  return sendEmail({ to, subject: fill(t.subject, vars), html: html(t, url, vars, lang), text: `${fill(t.body, vars)}\n\n${url}\n\n${fill(t.foot, vars)}` })
}

export const appUrl = (path: string) => `${appBaseUrl().replace(/\/$/, '')}${path}`
