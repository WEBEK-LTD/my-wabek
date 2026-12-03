// Texts of notifications stored with a code (lib/notification-codes.ts →
// lib/notification-text.ts). Keys: `<code>_title` / `<code>_body`.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    login_verified_title: 'New sign-in verified',
    login_verified_body: 'Sign-in from {device} ({ip})',
    gift_redeemed_title: 'Gift code redeemed',
    gift_redeemed_body: '{plan} plan activated for {days} days',
  },
  ar: {
    login_verified_title: 'تم التحقق من تسجيل دخول جديد',
    login_verified_body: 'تسجيل دخول من {device} ‏({ip})',
    gift_redeemed_title: 'تم استبدال رمز الهدية',
    gift_redeemed_body: 'تم تفعيل باقة {plan} لمدة {days} يومًا',
  },
  fr: {
    login_verified_title: 'Nouvelle connexion vérifiée',
    login_verified_body: 'Connexion depuis {device} ({ip})',
    gift_redeemed_title: 'Code cadeau utilisé',
    gift_redeemed_body: 'Forfait {plan} activé pour {days} jours',
  },
  tr: {
    login_verified_title: 'Yeni giriş doğrulandı',
    login_verified_body: '{device} üzerinden giriş ({ip})',
    gift_redeemed_title: 'Hediye kodu kullanıldı',
    gift_redeemed_body: '{plan} paketi {days} gün için etkinleştirildi',
  },
})
