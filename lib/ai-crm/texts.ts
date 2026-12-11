// Fixed WhatsApp texts the AI agent may send itself (no model involved).
export const CUSTOMER_TEXTS = {
  handoff: {
    en: 'Thanks for your message! A member of our team will reply to you shortly.',
    ar: 'شكرًا لرسالتك! سيرد عليك أحد أفراد فريقنا قريبًا.',
    fr: 'Merci pour votre message ! Un membre de notre équipe vous répondra très vite.',
    tr: 'Mesajınız için teşekkürler! Ekibimizden biri kısa süre içinde size dönecek.',
  },
} as const

export type CustomerTextKey = keyof typeof CUSTOMER_TEXTS

export function customerText(key: CustomerTextKey, lang: string | null | undefined): string {
  const l = String(lang || '').slice(0, 2) as keyof (typeof CUSTOMER_TEXTS)[CustomerTextKey]
  return CUSTOMER_TEXTS[key][l] || CUSTOMER_TEXTS[key].en
}
