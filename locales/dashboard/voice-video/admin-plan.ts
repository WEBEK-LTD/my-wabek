// components/voice-video/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Voice & video',
    hint: 'Provider-backed: each account uses its own Twilio / Vonage / ElevenLabs / HeyGen keys and pays the provider. These quotas are hard caps.',
    allow_voice_bot: 'AI phone bot', allow_voice_bot_desc: 'Answers phone calls, books, takes orders, hands off',
    allow_ai_videos: 'Personalised AI videos', allow_ai_videos_desc: 'Videos with the customer’s name, sent on WhatsApp',
    max_voice_numbers: 'Phone numbers', max_voice_minutes_month: 'Bot minutes per month', max_ai_videos_month: 'Videos per month',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'الصوت والفيديو',
    hint: 'تعتمد على مزوّدين خارجيين: كل حساب يستخدم مفاتيحه الخاصة في Twilio / Vonage / ElevenLabs / HeyGen ويدفع للمزوّد مباشرة. هذه الحصص حدود قصوى.',
    allow_voice_bot: 'المساعد الهاتفي الذكي', allow_voice_bot_desc: 'يرد على المكالمات ويحجز المواعيد ويأخذ الطلبات ويحوّل إلى الفريق',
    allow_ai_videos: 'فيديوهات مخصّصة بالذكاء الاصطناعي', allow_ai_videos_desc: 'فيديوهات باسم العميل تُرسل عبر واتساب',
    max_voice_numbers: 'أرقام الهاتف', max_voice_minutes_month: 'دقائق المساعد شهريًا', max_ai_videos_month: 'الفيديوهات شهريًا',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Voix et vidéo',
    hint: 'Services tiers : chaque compte utilise ses propres clés Twilio / Vonage / ElevenLabs / HeyGen et paie le fournisseur. Ces quotas sont des plafonds stricts.',
    allow_voice_bot: 'Assistant téléphonique IA', allow_voice_bot_desc: 'Répond aux appels, prend des rendez-vous et des commandes, transfère',
    allow_ai_videos: 'Vidéos IA personnalisées', allow_ai_videos_desc: 'Vidéos au nom du client, envoyées sur WhatsApp',
    max_voice_numbers: 'Numéros de téléphone', max_voice_minutes_month: 'Minutes d’assistant par mois', max_ai_videos_month: 'Vidéos par mois',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Ses ve video',
    hint: 'Sağlayıcı tabanlı: her hesap kendi Twilio / Vonage / ElevenLabs / HeyGen anahtarlarını kullanır ve sağlayıcıya öder. Bu kotalar kesin sınırlardır.',
    allow_voice_bot: 'Yapay zekâ telefon asistanı', allow_voice_bot_desc: 'Aramaları yanıtlar, randevu ve sipariş alır, ekibe aktarır',
    allow_ai_videos: 'Kişiselleştirilmiş yapay zekâ videoları', allow_ai_videos_desc: 'Müşterinin adıyla videolar, WhatsApp ile gönderilir',
    max_voice_numbers: 'Telefon numaraları', max_voice_minutes_month: 'Aylık asistan dakikası', max_ai_videos_month: 'Aylık video',
    unlimited: 'Sınırsız',
  },
})
