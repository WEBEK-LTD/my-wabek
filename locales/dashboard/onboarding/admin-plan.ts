// components/onboarding/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Onboarding & lead capture',
    allow_industry_templates: 'Industry templates', allow_industry_templates_desc: 'One-click packs: pipelines, fields, replies, starter articles',
    allow_lead_forms: 'Website lead forms', allow_lead_forms_desc: 'Embeddable forms that create contacts and deals',
    allow_wa_button: 'Floating WhatsApp button', allow_wa_button_desc: 'Website button with greeting, page rules and UTM capture',
    allow_chat_widget: 'Website chat widget', allow_chat_widget_desc: 'Answers from the knowledge base, hands off to WhatsApp',
    allow_wa_flows: 'WhatsApp Flows', allow_wa_flows_desc: 'Booking and quote forms inside WhatsApp (Cloud API)',
    max_lead_forms: 'Active lead forms', max_wa_flows: 'WhatsApp Flows',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'الإعداد وجذب العملاء',
    allow_industry_templates: 'قوالب القطاعات', allow_industry_templates_desc: 'حزم بنقرة واحدة: مسارات وحقول وردود ومقالات أولية',
    allow_lead_forms: 'نماذج الموقع', allow_lead_forms_desc: 'نماذج قابلة للتضمين تنشئ جهات اتصال وصفقات',
    allow_wa_button: 'زر واتساب العائم', allow_wa_button_desc: 'زر للموقع مع رسالة ترحيب وقواعد للصفحات والتقاط UTM',
    allow_chat_widget: 'دردشة الموقع', allow_chat_widget_desc: 'تجيب من قاعدة المعرفة ثم تنقل المحادثة إلى واتساب',
    allow_wa_flows: 'نماذج واتساب التفاعلية', allow_wa_flows_desc: 'نماذج الحجز وطلب عرض السعر داخل واتساب (Cloud API)',
    max_lead_forms: 'نماذج الموقع النشطة', max_wa_flows: 'نماذج واتساب التفاعلية',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Démarrage et capture de prospects',
    allow_industry_templates: 'Modèles par secteur', allow_industry_templates_desc: 'Packs en un clic : pipelines, champs, réponses, articles de départ',
    allow_lead_forms: 'Formulaires de site', allow_lead_forms_desc: 'Formulaires intégrables qui créent contacts et affaires',
    allow_wa_button: 'Bouton WhatsApp flottant', allow_wa_button_desc: 'Bouton de site avec message d’accueil, règles par page et UTM',
    allow_chat_widget: 'Chat du site web', allow_chat_widget_desc: 'Répond depuis la base de connaissances puis passe sur WhatsApp',
    allow_wa_flows: 'WhatsApp Flows', allow_wa_flows_desc: 'Formulaires de réservation et de devis dans WhatsApp (Cloud API)',
    max_lead_forms: 'Formulaires actifs', max_wa_flows: 'WhatsApp Flows',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Kurulum ve potansiyel müşteri toplama',
    allow_industry_templates: 'Sektör şablonları', allow_industry_templates_desc: 'Tek tıkla paketler: süreçler, alanlar, yanıtlar, başlangıç makaleleri',
    allow_lead_forms: 'Web sitesi formları', allow_lead_forms_desc: 'Kişi ve fırsat oluşturan gömülebilir formlar',
    allow_wa_button: 'Kayan WhatsApp butonu', allow_wa_button_desc: 'Karşılama mesajı, sayfa kuralları ve UTM yakalamalı site butonu',
    allow_chat_widget: 'Web sitesi sohbeti', allow_chat_widget_desc: 'Bilgi bankasından yanıtlar, ardından WhatsApp’a aktarır',
    allow_wa_flows: 'WhatsApp Flows', allow_wa_flows_desc: 'WhatsApp içinde randevu ve teklif formları (Cloud API)',
    max_lead_forms: 'Aktif formlar', max_wa_flows: 'WhatsApp Flows',
    unlimited: 'Sınırsız',
  },
})
