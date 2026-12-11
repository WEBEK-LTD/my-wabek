// components/message-logs/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: { section: 'Message logs', allow_message_logs: 'Message logs', allow_message_logs_desc: 'API and system sends with delivery status and failure reasons' },
  ar: { section: 'سجل الرسائل', allow_message_logs: 'سجل الرسائل', allow_message_logs_desc: 'ما أُرسل عبر الـ API والنظام مع حالة التسليم وأسباب الفشل' },
  fr: { section: 'Journal des messages', allow_message_logs: 'Journal des messages', allow_message_logs_desc: 'Envois API et système avec statut de livraison et motifs d’échec' },
  tr: { section: 'Mesaj kayıtları', allow_message_logs: 'Mesaj kayıtları', allow_message_logs_desc: 'Teslim durumu ve hata nedenleriyle API ve sistem gönderimleri' },
})
