// Public video page /v/[token] (seen by the account's customers).
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    title: 'A video for you', hi: 'Hi {name}!', for_you: 'This video was made for you.', from: 'From {business}',
    ai_label: 'AI-generated video', personal_label: 'Personal video', ai_note: 'This video was created with artificial intelligence.',
    not_found: 'This video is not available', not_found_desc: 'The link may be incorrect or the video was removed.', loading: 'Loading the video…',
  },
  ar: {
    title: 'فيديو خاص لك', hi: 'مرحبًا {name}!', for_you: 'صُنع هذا الفيديو خصيصًا لك.', from: 'من {business}',
    ai_label: 'فيديو مُنشأ بالذكاء الاصطناعي', personal_label: 'فيديو شخصي', ai_note: 'تم إنشاء هذا الفيديو باستخدام الذكاء الاصطناعي.',
    not_found: 'هذا الفيديو غير متاح', not_found_desc: 'قد يكون الرابط غير صحيح أو تمت إزالة الفيديو.', loading: 'جارٍ تحميل الفيديو…',
  },
  fr: {
    title: 'Une vidéo pour vous', hi: 'Bonjour {name} !', for_you: 'Cette vidéo a été faite pour vous.', from: 'De la part de {business}',
    ai_label: 'Vidéo générée par IA', personal_label: 'Vidéo personnelle', ai_note: 'Cette vidéo a été créée avec l’intelligence artificielle.',
    not_found: 'Cette vidéo n’est pas disponible', not_found_desc: 'Le lien est peut-être incorrect ou la vidéo a été retirée.', loading: 'Chargement de la vidéo…',
  },
  tr: {
    title: 'Size özel bir video', hi: 'Merhaba {name}!', for_you: 'Bu video sizin için hazırlandı.', from: '{business} tarafından',
    ai_label: 'Yapay zekâ ile oluşturulmuş video', personal_label: 'Kişisel video', ai_note: 'Bu video yapay zekâ kullanılarak oluşturuldu.',
    not_found: 'Bu video kullanılamıyor', not_found_desc: 'Bağlantı hatalı olabilir veya video kaldırılmış.', loading: 'Video yükleniyor…',
  },
})
