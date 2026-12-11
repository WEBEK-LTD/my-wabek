// pages/dashboard/audit-log.tsx
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    page_title: 'Audit trail', title: 'Audit trail',
    description: 'Who changed what and when: CRM records, settings, permissions, exports and deletions, with the values before and after.',
    export_csv: 'Export CSV', export_locked: 'CSV export is on the Business plan',
    search_ph: 'Search people or details', search_aria: 'Search the audit trail',
    all_types: 'All records', all_actions: 'All actions', all_people: 'Everyone', from: 'From', to: 'To', clear: 'Clear filters',
    empty_title: 'Nothing recorded yet', empty_desc: 'Changes to deals, customers, tasks, tickets, settings and permissions appear here as they happen.',
    no_results: 'No matching events', no_results_desc: 'Try other filters.',
    field: 'Field', before: 'Before', after: 'After', show_changes: 'Show changes', hide_changes: 'Hide changes',
    no_details: 'No further details', from_ip: 'IP {ip}', events: '{n} events', empty_value: 'empty',
  },
  ar: {
    page_title: 'سجل التدقيق', title: 'سجل التدقيق',
    description: 'من غيّر ماذا ومتى: سجلات CRM والإعدادات والصلاحيات والتصدير والحذف، مع القيم قبل التغيير وبعده.',
    export_csv: 'تصدير CSV', export_locked: 'التصدير بصيغة CSV متاح في باقة الأعمال',
    search_ph: 'ابحث عن أشخاص أو تفاصيل', search_aria: 'البحث في سجل التدقيق',
    all_types: 'كل السجلات', all_actions: 'كل الإجراءات', all_people: 'الجميع', from: 'من', to: 'إلى', clear: 'مسح عوامل التصفية',
    empty_title: 'لم يُسجَّل شيء بعد', empty_desc: 'تظهر هنا التغييرات على الصفقات والعملاء والمهام والتذاكر والإعدادات والصلاحيات فور حدوثها.',
    no_results: 'لا أحداث مطابقة', no_results_desc: 'جرّب عوامل تصفية أخرى.',
    field: 'الحقل', before: 'قبل', after: 'بعد', show_changes: 'عرض التغييرات', hide_changes: 'إخفاء التغييرات',
    no_details: 'لا توجد تفاصيل إضافية', from_ip: 'IP {ip}', events: '{n} حدث', empty_value: 'فارغ',
  },
  fr: {
    page_title: 'Journal d’audit', title: 'Journal d’audit',
    description: 'Qui a modifié quoi et quand : dossiers CRM, paramètres, permissions, exports et suppressions, avec les valeurs avant et après.',
    export_csv: 'Exporter en CSV', export_locked: 'L’export CSV est inclus dans l’offre Business',
    search_ph: 'Rechercher une personne ou un détail', search_aria: 'Rechercher dans le journal',
    all_types: 'Tous les dossiers', all_actions: 'Toutes les actions', all_people: 'Tout le monde', from: 'Du', to: 'Au', clear: 'Effacer les filtres',
    empty_title: 'Rien d’enregistré pour l’instant', empty_desc: 'Les modifications des affaires, clients, tâches, tickets, paramètres et permissions apparaissent ici en temps réel.',
    no_results: 'Aucun événement correspondant', no_results_desc: 'Essayez d’autres filtres.',
    field: 'Champ', before: 'Avant', after: 'Après', show_changes: 'Voir les changements', hide_changes: 'Masquer les changements',
    no_details: 'Pas d’autres détails', from_ip: 'IP {ip}', events: '{n} événements', empty_value: 'vide',
  },
  tr: {
    page_title: 'Denetim kaydı', title: 'Denetim kaydı',
    description: 'Kim neyi ne zaman değiştirdi: CRM kayıtları, ayarlar, izinler, dışa aktarmalar ve silmeler; önceki ve sonraki değerlerle.',
    export_csv: 'CSV dışa aktar', export_locked: 'CSV dışa aktarma Business paketinde',
    search_ph: 'Kişi veya ayrıntı ara', search_aria: 'Denetim kaydında ara',
    all_types: 'Tüm kayıtlar', all_actions: 'Tüm işlemler', all_people: 'Herkes', from: 'Başlangıç', to: 'Bitiş', clear: 'Filtreleri temizle',
    empty_title: 'Henüz kayıt yok', empty_desc: 'Fırsat, müşteri, görev, talep, ayar ve izin değişiklikleri olduğu anda burada görünür.',
    no_results: 'Eşleşen olay yok', no_results_desc: 'Başka filtreler deneyin.',
    field: 'Alan', before: 'Önce', after: 'Sonra', show_changes: 'Değişiklikleri göster', hide_changes: 'Değişiklikleri gizle',
    no_details: 'Başka ayrıntı yok', from_ip: 'IP {ip}', events: '{n} olay', empty_value: 'boş',
  },
})
