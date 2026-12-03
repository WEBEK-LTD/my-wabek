// Public site dictionary: SEO head (breadcrumbs) and the cookie consent banner (components/seo/**). See lib/i18n-local.ts.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    crumb_home: 'Home',
    crumb_blog: 'Blog',
    crumb_legal: 'Legal',
    consent_title: 'Cookies',
    consent_body: 'We use analytics cookies to understand how the site is used and to improve it. You can accept or decline them.',
    consent_accept: 'Accept',
    consent_decline: 'Decline',
    consent_privacy: 'Privacy policy',
  },
  ar: {
    crumb_home: 'الرئيسية',
    crumb_blog: 'المدونة',
    crumb_legal: 'القانونية',
    consent_title: 'ملفات تعريف الارتباط',
    consent_body: 'نستخدم ملفات تعريف ارتباط تحليلية لفهم طريقة استخدام الموقع وتحسينه. يمكنك قبولها أو رفضها.',
    consent_accept: 'قبول',
    consent_decline: 'رفض',
    consent_privacy: 'سياسة الخصوصية',
  },
  fr: {
    crumb_home: 'Accueil',
    crumb_blog: 'Blog',
    crumb_legal: 'Mentions légales',
    consent_title: 'Cookies',
    consent_body: 'Nous utilisons des cookies de mesure d’audience pour comprendre l’utilisation du site et l’améliorer. Vous pouvez les accepter ou les refuser.',
    consent_accept: 'Accepter',
    consent_decline: 'Refuser',
    consent_privacy: 'Politique de confidentialité',
  },
  tr: {
    crumb_home: 'Ana sayfa',
    crumb_blog: 'Blog',
    crumb_legal: 'Yasal',
    consent_title: 'Çerezler',
    consent_body: 'Sitenin nasıl kullanıldığını anlamak ve geliştirmek için analiz çerezleri kullanıyoruz. Bunları kabul edebilir veya reddedebilirsiniz.',
    consent_accept: 'Kabul et',
    consent_decline: 'Reddet',
    consent_privacy: 'Gizlilik politikası',
  },
})
