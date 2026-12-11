// components/governance/LoginSso.tsx (sign-in page: SSO + IP allow-list recovery)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    sso_button: 'Sign in with SSO', sso_title: 'Single sign-on', sso_desc: 'Enter your work email. We send you to your company’s sign-in page.',
    email: 'Work email', continue: 'Continue', cancel: 'Back', sso_not_set: 'Single sign-on is not set up for this email. Sign in with your password instead.', sso_down: 'Single sign-on is unavailable right now. Try again later.',
    locked: 'Blocked by your IP allow-list?', recovery_title: 'Turn off the IP allow-list', recovery_desc: 'Account owners: enter your email and we send a link (valid 30 minutes) that turns the allow-list off.',
    recovery_send: 'Send the link', recovery_sent: 'If this email belongs to an account owner with an allow-list, the link is on its way.', recovery_done: 'Your IP allow-list is off. You can sign in from any network now.',
  },
  ar: {
    sso_button: 'الدخول عبر SSO', sso_title: 'الدخول الموحّد', sso_desc: 'أدخل بريد العمل وسننقلك إلى صفحة تسجيل الدخول في شركتك.',
    email: 'بريد العمل', continue: 'متابعة', cancel: 'رجوع', sso_not_set: 'الدخول الموحّد غير مُعد لهذا البريد. سجّل الدخول بكلمة المرور.', sso_down: 'الدخول الموحّد غير متاح الآن. حاول لاحقًا.',
    locked: 'هل حظرتك قائمة عناوين IP؟', recovery_title: 'إيقاف قائمة عناوين IP', recovery_desc: 'لمالكي الحسابات: أدخل بريدك وسنرسل رابطًا (صالحًا 30 دقيقة) يوقف القائمة.',
    recovery_send: 'إرسال الرابط', recovery_sent: 'إذا كان هذا البريد لمالك حساب لديه قائمة عناوين، فالرابط في طريقه إليك.', recovery_done: 'تم إيقاف قائمة عناوين IP. يمكنك الدخول من أي شبكة الآن.',
  },
  fr: {
    sso_button: 'Se connecter avec le SSO', sso_title: 'Authentification unique', sso_desc: 'Saisissez votre e-mail professionnel : nous vous envoyons vers la page de connexion de votre entreprise.',
    email: 'E-mail professionnel', continue: 'Continuer', cancel: 'Retour', sso_not_set: 'Le SSO n’est pas configuré pour cet e-mail. Connectez-vous avec votre mot de passe.', sso_down: 'Le SSO est indisponible pour le moment. Réessayez plus tard.',
    locked: 'Bloqué par la liste d’IP autorisées ?', recovery_title: 'Désactiver la liste d’IP', recovery_desc: 'Propriétaires de compte : saisissez votre e-mail, nous envoyons un lien (valable 30 minutes) qui désactive la liste.',
    recovery_send: 'Envoyer le lien', recovery_sent: 'Si cet e-mail appartient à un propriétaire avec une liste active, le lien arrive.', recovery_done: 'La liste d’IP est désactivée. Vous pouvez vous connecter depuis n’importe quel réseau.',
  },
  tr: {
    sso_button: 'SSO ile giriş yap', sso_title: 'Çoklu oturum açma', sso_desc: 'İş e-postanızı girin; sizi şirketinizin giriş sayfasına yönlendirelim.',
    email: 'İş e-postası', continue: 'Devam', cancel: 'Geri', sso_not_set: 'Bu e-posta için SSO ayarlanmamış. Şifrenizle giriş yapın.', sso_down: 'SSO şu anda kullanılamıyor. Daha sonra tekrar deneyin.',
    locked: 'IP izin listesi mi engelledi?', recovery_title: 'IP izin listesini kapat', recovery_desc: 'Hesap sahipleri: e-postanızı girin; listeyi kapatan bir bağlantı (30 dakika geçerli) gönderelim.',
    recovery_send: 'Bağlantıyı gönder', recovery_sent: 'Bu e-posta izin listesi olan bir hesap sahibine aitse bağlantı yolda.', recovery_done: 'IP izin listeniz kapatıldı. Artık her ağdan giriş yapabilirsiniz.',
  },
})
