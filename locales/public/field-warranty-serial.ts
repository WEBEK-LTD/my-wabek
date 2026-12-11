// Serial checks on the public warranty page (/warranty/<slug>) — field-team #118.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    serial_scanned: 'Serial from the label',
    err_serial_unknown: 'We could not find this serial number. Check the label on the box and try again.',
    err_serial_used: 'This serial number is already registered. If you bought this product new, contact the seller.',
    err_serial_void: 'This serial number is no longer valid. Please contact the seller.',
    notice_used: 'The product with this label is already registered.',
    notice_unknown: 'This label is not recognised. Make sure you bought an original product.',
  },
  ar: {
    serial_scanned: 'الرقم التسلسلي من الملصق',
    err_serial_unknown: 'لم نجد هذا الرقم التسلسلي. تحقّق من الملصق على العلبة وحاول مرة أخرى.',
    err_serial_used: 'هذا الرقم التسلسلي مسجَّل من قبل. إذا اشتريت المنتج جديدًا فتواصل مع البائع.',
    err_serial_void: 'هذا الرقم التسلسلي لم يعد صالحًا. يُرجى التواصل مع البائع.',
    notice_used: 'المنتج الذي يحمل هذا الملصق مسجَّل من قبل.',
    notice_unknown: 'هذا الملصق غير معروف. تأكّد من أنك اشتريت منتجًا أصليًا.',
  },
  fr: {
    serial_scanned: 'Numéro de série de l’étiquette',
    err_serial_unknown: 'Nous ne trouvons pas ce numéro de série. Vérifiez l’étiquette sur la boîte et réessayez.',
    err_serial_used: 'Ce numéro de série est déjà enregistré. Si vous avez acheté ce produit neuf, contactez le vendeur.',
    err_serial_void: 'Ce numéro de série n’est plus valide. Veuillez contacter le vendeur.',
    notice_used: 'Le produit portant cette étiquette est déjà enregistré.',
    notice_unknown: 'Cette étiquette n’est pas reconnue. Assurez-vous d’avoir acheté un produit authentique.',
  },
  tr: {
    serial_scanned: 'Etiketteki seri numarası',
    err_serial_unknown: 'Bu seri numarasını bulamadık. Kutudaki etiketi kontrol edip tekrar deneyin.',
    err_serial_used: 'Bu seri numarası zaten kayıtlı. Ürünü yeni aldıysanız satıcıyla iletişime geçin.',
    err_serial_void: 'Bu seri numarası artık geçerli değil. Lütfen satıcıyla iletişime geçin.',
    notice_used: 'Bu etiketi taşıyan ürün zaten kayıtlı.',
    notice_unknown: 'Bu etiket tanınmadı. Orijinal bir ürün aldığınızdan emin olun.',
  },
})
