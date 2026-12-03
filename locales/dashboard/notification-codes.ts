// Texts of notifications stored with a code (lib/notification-codes.ts →
// lib/notification-text.ts). Keys: `<code>_title` / `<code>_body`.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    login_verified_title: 'New sign-in verified',
    login_verified_body: 'Sign-in from {device} ({ip})',
    gift_redeemed_title: 'Gift code redeemed',
    gift_redeemed_body: '{plan} plan activated for {days} days',
    payment_failed_title: 'Payment failed',
    payment_failed_body: 'We could not collect your subscription payment ({amount}). Update your card in Billing to keep your plan.',
    reseller_client_payment_failed_title: 'A client payment failed',
    reseller_client_payment_failed_body: 'The subscription payment of {client} ({amount}) failed on your Stripe account.',
  },
  ar: {
    login_verified_title: 'تم التحقق من تسجيل دخول جديد',
    login_verified_body: 'تسجيل دخول من {device} ‏({ip})',
    gift_redeemed_title: 'تم استبدال رمز الهدية',
    gift_redeemed_body: 'تم تفعيل باقة {plan} لمدة {days} يومًا',
    payment_failed_title: 'فشل الدفع',
    payment_failed_body: 'تعذّر تحصيل دفعة اشتراكك ({amount}). حدّث بطاقتك من صفحة الفوترة للحفاظ على باقتك.',
    reseller_client_payment_failed_title: 'فشلت دفعة أحد العملاء',
    reseller_client_payment_failed_body: 'فشلت دفعة اشتراك {client} ‏({amount}) على حسابك في Stripe.',
  },
  fr: {
    login_verified_title: 'Nouvelle connexion vérifiée',
    login_verified_body: 'Connexion depuis {device} ({ip})',
    gift_redeemed_title: 'Code cadeau utilisé',
    gift_redeemed_body: 'Forfait {plan} activé pour {days} jours',
    payment_failed_title: 'Échec du paiement',
    payment_failed_body: 'Le paiement de votre abonnement ({amount}) n’a pas pu être prélevé. Mettez à jour votre carte dans Facturation pour conserver votre forfait.',
    reseller_client_payment_failed_title: 'Le paiement d’un client a échoué',
    reseller_client_payment_failed_body: 'Le paiement de l’abonnement de {client} ({amount}) a échoué sur votre compte Stripe.',
  },
  tr: {
    login_verified_title: 'Yeni giriş doğrulandı',
    login_verified_body: '{device} üzerinden giriş ({ip})',
    gift_redeemed_title: 'Hediye kodu kullanıldı',
    gift_redeemed_body: '{plan} paketi {days} gün için etkinleştirildi',
    payment_failed_title: 'Ödeme başarısız',
    payment_failed_body: 'Abonelik ödemeniz ({amount}) tahsil edilemedi. Paketinizi korumak için Faturalandırma bölümünden kartınızı güncelleyin.',
    reseller_client_payment_failed_title: 'Bir müşteri ödemesi başarısız oldu',
    reseller_client_payment_failed_body: '{client} adlı müşterinin abonelik ödemesi ({amount}) Stripe hesabınızda başarısız oldu.',
  },
})
