// Side-panel texts (en, ar, fr, tr). Chrome's own UI strings (name,
// description) are in static/_locales.
const en = {
  title: 'WABEK CRM', pair_title: 'Connect your WABEK account',
  pair_steps: 'In WABEK open Settings → Chrome extension, click “Pair a browser” and type the code shown there.',
  pair_code: 'Pairing code', pair_device: 'Name of this browser (optional)', pair_button: 'Connect',
  pair_server: 'Server', pair_server_hint: 'Only change this if your company uses its own WABEK address.',
  pair_never_password: 'You never type your password here. The code works once and expires after 10 minutes.',
  err_invalid_code: 'This code is wrong or has expired. Create a new one in WABEK.', err_device_limit: 'All paired browsers of your plan are in use. Sign one out in WABEK first.',
  err_plan_feature: 'Your WABEK plan does not include the Chrome extension.', err_rate_limited: 'Too many attempts. Try again in 15 minutes.',
  err_server: 'Enter an https:// address.', err_permission: 'Allow access to this server to continue.',
  err_network: 'Could not reach WABEK. Check your connection.', err_generic: 'Something went wrong. Try again.',
  err_forbidden: 'Your team role does not allow this.', unpaired: 'This browser was signed out. Connect it again.',
  open_wa: 'Open WhatsApp Web', open_wa_desc: 'The panel shows the customer of the chat you open on web.whatsapp.com.',
  no_chat: 'Open a chat', no_chat_desc: 'Choose a chat in WhatsApp Web to see the customer here.',
  group_chat: 'Group chat', group_chat_desc: 'Customer details are shown for one-to-one chats.',
  no_phone: 'Number not visible', no_phone_desc: 'WhatsApp hides the number of this saved contact. Type it to look the customer up.',
  phone_ph: '+966 50 123 4567', look_up: 'Look up',
  not_found: 'Not a contact yet', not_found_desc: 'This number is not in your WABEK contacts.', add_contact: 'Add to contacts',
  stage: 'Stage', score: 'Lead score', tags: 'Tags', no_tags: 'No tags', opted_out: 'Opted out of marketing',
  tab_overview: 'Customer', tab_activity: 'Activity', tab_replies: 'Replies',
  deals: 'Deals', no_deals: 'No deals yet.', new_deal: 'New deal', deal_title: 'Deal title', deal_value: 'Value', create: 'Create', cancel: 'Cancel',
  pipeline: 'Pipeline', move_to: 'Move to stage', won: 'Won', lost: 'Lost', open: 'Open',
  tasks: 'Tasks', no_tasks: 'No open tasks.', task_ph: 'Add a task…', due: 'Due', add: 'Add', overdue: 'Overdue',
  notes: 'Notes', no_notes: 'No notes yet.', note_ph: 'Write a note…', save: 'Save',
  orders: 'Orders', orders_count: '{n} orders', no_orders: 'No orders.',
  tickets: 'Tickets', tickets_open: '{n} open', no_tickets: 'No tickets.',
  appointments: 'Upcoming appointments', no_appointments: 'No upcoming appointments.',
  search_replies: 'Search replies', quick_reply: 'Quick reply', template: 'Template', insert: 'Insert', copy: 'Copy',
  inserted: 'Added to the message box — review it and press send.', copied: 'Copied', no_replies: 'No quick replies yet. Add them in WABEK → Quick replies.',
  no_access: 'Your team role does not include this section.', crm_off: 'The CRM is not part of your plan.',
  open_in_wabek: 'Open in WABEK', sign_out: 'Sign out', signed_in_as: 'Signed in as {name}', language: 'Language', loading: 'Loading…', retry: 'Retry',
  stage_lead: 'Lead', stage_qualified: 'Qualified', stage_customer: 'Customer', stage_repeat: 'Repeat customer', stage_vip: 'VIP', stage_at_risk: 'At risk',
}
type Dict = typeof en
const ar: Dict = {
  title: 'WABEK CRM', pair_title: 'اربط حسابك في WABEK',
  pair_steps: 'في WABEK افتح الإعدادات ← إضافة Chrome، واضغط «ربط متصفح»، ثم اكتب الرمز الظاهر هناك.',
  pair_code: 'رمز الربط', pair_device: 'اسم هذا المتصفح (اختياري)', pair_button: 'ربط',
  pair_server: 'الخادم', pair_server_hint: 'غيّره فقط إذا كانت شركتك تستخدم عنوان WABEK خاصًا بها.',
  pair_never_password: 'لا تكتب كلمة المرور هنا أبدًا. الرمز يعمل مرة واحدة وينتهي بعد 10 دقائق.',
  err_invalid_code: 'الرمز غير صحيح أو انتهت صلاحيته. أنشئ رمزًا جديدًا في WABEK.', err_device_limit: 'كل المتصفحات المسموحة في باقتك مستخدمة. أخرج أحدها من WABEK أولًا.',
  err_plan_feature: 'باقتك في WABEK لا تشمل إضافة Chrome.', err_rate_limited: 'محاولات كثيرة. حاول بعد 15 دقيقة.',
  err_server: 'اكتب عنوانًا يبدأ بـ https://', err_permission: 'اسمح بالوصول إلى هذا الخادم للمتابعة.',
  err_network: 'تعذّر الاتصال بـ WABEK. تحقق من الاتصال.', err_generic: 'حدث خطأ. حاول مرة أخرى.',
  err_forbidden: 'دورك في الفريق لا يسمح بذلك.', unpaired: 'تم إخراج هذا المتصفح. اربطه مرة أخرى.',
  open_wa: 'افتح واتساب ويب', open_wa_desc: 'تعرض اللوحة عميل المحادثة التي تفتحها في web.whatsapp.com.',
  no_chat: 'افتح محادثة', no_chat_desc: 'اختر محادثة في واتساب ويب لترى العميل هنا.',
  group_chat: 'محادثة جماعية', group_chat_desc: 'تظهر بيانات العميل في المحادثات الفردية فقط.',
  no_phone: 'الرقم غير ظاهر', no_phone_desc: 'واتساب يخفي رقم جهة الاتصال المحفوظة هذه. اكتب الرقم للبحث عن العميل.',
  phone_ph: '+966 50 123 4567', look_up: 'بحث',
  not_found: 'ليس جهة اتصال بعد', not_found_desc: 'هذا الرقم غير موجود في جهات اتصالك في WABEK.', add_contact: 'إضافة إلى جهات الاتصال',
  stage: 'المرحلة', score: 'تقييم العميل', tags: 'الوسوم', no_tags: 'لا وسوم', opted_out: 'ألغى الاشتراك في الرسائل التسويقية',
  tab_overview: 'العميل', tab_activity: 'النشاط', tab_replies: 'الردود',
  deals: 'الصفقات', no_deals: 'لا صفقات بعد.', new_deal: 'صفقة جديدة', deal_title: 'عنوان الصفقة', deal_value: 'القيمة', create: 'إنشاء', cancel: 'إلغاء',
  pipeline: 'مسار المبيعات', move_to: 'نقل إلى مرحلة', won: 'رابحة', lost: 'خاسرة', open: 'مفتوحة',
  tasks: 'المهام', no_tasks: 'لا مهام مفتوحة.', task_ph: 'أضف مهمة…', due: 'الموعد', add: 'إضافة', overdue: 'متأخرة',
  notes: 'الملاحظات', no_notes: 'لا ملاحظات بعد.', note_ph: 'اكتب ملاحظة…', save: 'حفظ',
  orders: 'الطلبات', orders_count: '{n} طلب', no_orders: 'لا طلبات.',
  tickets: 'التذاكر', tickets_open: '{n} مفتوحة', no_tickets: 'لا تذاكر.',
  appointments: 'المواعيد القادمة', no_appointments: 'لا مواعيد قادمة.',
  search_replies: 'ابحث في الردود', quick_reply: 'رد سريع', template: 'قالب', insert: 'إدراج', copy: 'نسخ',
  inserted: 'أُضيف إلى مربع الرسالة — راجعه ثم اضغط إرسال.', copied: 'تم النسخ', no_replies: 'لا ردود سريعة بعد. أضفها من WABEK ← الردود السريعة.',
  no_access: 'دورك في الفريق لا يشمل هذا القسم.', crm_off: 'إدارة العملاء ليست ضمن باقتك.',
  open_in_wabek: 'فتح في WABEK', sign_out: 'تسجيل الخروج', signed_in_as: 'مسجّل باسم {name}', language: 'اللغة', loading: 'جارٍ التحميل…', retry: 'إعادة المحاولة',
  stage_lead: 'عميل محتمل', stage_qualified: 'مؤهل', stage_customer: 'عميل', stage_repeat: 'عميل متكرر', stage_vip: 'مميز', stage_at_risk: 'معرّض للفقد',
}
const fr: Partial<Dict> = {
  pair_title: 'Connectez votre compte WABEK', pair_steps: 'Dans WABEK, ouvrez Paramètres → Extension Chrome, cliquez sur « Associer un navigateur » et saisissez le code affiché.',
  pair_code: 'Code d’association', pair_device: 'Nom de ce navigateur (facultatif)', pair_button: 'Connecter', pair_server: 'Serveur',
  pair_server_hint: 'À modifier seulement si votre entreprise utilise sa propre adresse WABEK.', pair_never_password: 'Vous ne saisissez jamais votre mot de passe ici. Le code ne sert qu’une fois et expire après 10 minutes.',
  err_invalid_code: 'Code incorrect ou expiré. Créez-en un nouveau dans WABEK.', err_device_limit: 'Tous les navigateurs de votre offre sont utilisés. Déconnectez-en un dans WABEK.',
  err_plan_feature: 'Votre offre WABEK n’inclut pas l’extension Chrome.', err_rate_limited: 'Trop de tentatives. Réessayez dans 15 minutes.',
  err_server: 'Saisissez une adresse https://', err_permission: 'Autorisez l’accès à ce serveur pour continuer.', err_network: 'Impossible de joindre WABEK.', err_generic: 'Une erreur est survenue. Réessayez.',
  err_forbidden: 'Votre rôle ne le permet pas.', unpaired: 'Ce navigateur a été déconnecté. Associez-le à nouveau.',
  open_wa: 'Ouvrez WhatsApp Web', open_wa_desc: 'Le panneau affiche le client de la discussion ouverte sur web.whatsapp.com.', no_chat: 'Ouvrez une discussion', no_chat_desc: 'Choisissez une discussion pour voir le client ici.',
  group_chat: 'Discussion de groupe', group_chat_desc: 'Les fiches client s’affichent pour les discussions individuelles.', no_phone: 'Numéro masqué', no_phone_desc: 'WhatsApp masque le numéro de ce contact enregistré. Saisissez-le pour rechercher le client.',
  look_up: 'Rechercher', not_found: 'Pas encore un contact', not_found_desc: 'Ce numéro n’est pas dans vos contacts WABEK.', add_contact: 'Ajouter aux contacts',
  stage: 'Étape', score: 'Score', tags: 'Étiquettes', no_tags: 'Aucune étiquette', opted_out: 'Désinscrit du marketing',
  tab_overview: 'Client', tab_activity: 'Activité', tab_replies: 'Réponses', deals: 'Affaires', no_deals: 'Aucune affaire.', new_deal: 'Nouvelle affaire', deal_title: 'Titre', deal_value: 'Montant', create: 'Créer', cancel: 'Annuler',
  pipeline: 'Pipeline', move_to: 'Déplacer vers', won: 'Gagnée', lost: 'Perdue', open: 'Ouverte', tasks: 'Tâches', no_tasks: 'Aucune tâche ouverte.', task_ph: 'Ajouter une tâche…', due: 'Échéance', add: 'Ajouter', overdue: 'En retard',
  notes: 'Notes', no_notes: 'Aucune note.', note_ph: 'Écrire une note…', save: 'Enregistrer', orders: 'Commandes', orders_count: '{n} commandes', no_orders: 'Aucune commande.',
  tickets: 'Tickets', tickets_open: '{n} ouverts', no_tickets: 'Aucun ticket.', appointments: 'Prochains rendez-vous', no_appointments: 'Aucun rendez-vous à venir.',
  search_replies: 'Rechercher', quick_reply: 'Réponse rapide', template: 'Modèle', insert: 'Insérer', copy: 'Copier', inserted: 'Ajouté à la zone de saisie — vérifiez puis envoyez.', copied: 'Copié',
  no_replies: 'Aucune réponse rapide. Ajoutez-en dans WABEK → Réponses rapides.', no_access: 'Votre rôle n’inclut pas cette section.', crm_off: 'Le CRM n’est pas inclus dans votre offre.',
  open_in_wabek: 'Ouvrir dans WABEK', sign_out: 'Se déconnecter', signed_in_as: 'Connecté : {name}', language: 'Langue', loading: 'Chargement…', retry: 'Réessayer',
  stage_lead: 'Prospect', stage_qualified: 'Qualifié', stage_customer: 'Client', stage_repeat: 'Client fidèle', stage_vip: 'VIP', stage_at_risk: 'À risque',
}
const tr: Partial<Dict> = {
  pair_title: 'WABEK hesabınızı bağlayın', pair_steps: 'WABEK’te Ayarlar → Chrome uzantısı’nı açın, “Tarayıcı eşle”ye tıklayın ve gösterilen kodu yazın.',
  pair_code: 'Eşleme kodu', pair_device: 'Bu tarayıcının adı (isteğe bağlı)', pair_button: 'Bağla', pair_server: 'Sunucu',
  pair_server_hint: 'Yalnızca şirketiniz kendi WABEK adresini kullanıyorsa değiştirin.', pair_never_password: 'Buraya asla şifrenizi yazmazsınız. Kod bir kez çalışır ve 10 dakikada sona erer.',
  err_invalid_code: 'Kod yanlış veya süresi dolmuş. WABEK’te yeni kod oluşturun.', err_device_limit: 'Paketinizdeki tüm tarayıcılar kullanımda. Önce WABEK’te birinden çıkış yapın.',
  err_plan_feature: 'WABEK paketiniz Chrome uzantısını içermiyor.', err_rate_limited: 'Çok fazla deneme. 15 dakika sonra tekrar deneyin.',
  err_server: 'https:// ile başlayan bir adres yazın.', err_permission: 'Devam etmek için bu sunucuya erişime izin verin.', err_network: 'WABEK’e ulaşılamadı.', err_generic: 'Bir hata oluştu. Tekrar deneyin.',
  err_forbidden: 'Ekip rolünüz buna izin vermiyor.', unpaired: 'Bu tarayıcının oturumu kapatıldı. Yeniden bağlayın.',
  open_wa: 'WhatsApp Web’i açın', open_wa_desc: 'Panel, web.whatsapp.com’da açtığınız sohbetin müşterisini gösterir.', no_chat: 'Bir sohbet açın', no_chat_desc: 'Müşteriyi burada görmek için bir sohbet seçin.',
  group_chat: 'Grup sohbeti', group_chat_desc: 'Müşteri bilgileri bire bir sohbetlerde gösterilir.', no_phone: 'Numara görünmüyor', no_phone_desc: 'WhatsApp bu kayıtlı kişinin numarasını gizliyor. Müşteriyi bulmak için numarayı yazın.',
  look_up: 'Ara', not_found: 'Henüz kişi değil', not_found_desc: 'Bu numara WABEK kişilerinizde yok.', add_contact: 'Kişilere ekle',
  stage: 'Aşama', score: 'Puan', tags: 'Etiketler', no_tags: 'Etiket yok', opted_out: 'Pazarlama mesajlarından çıktı',
  tab_overview: 'Müşteri', tab_activity: 'Etkinlik', tab_replies: 'Yanıtlar', deals: 'Fırsatlar', no_deals: 'Henüz fırsat yok.', new_deal: 'Yeni fırsat', deal_title: 'Başlık', deal_value: 'Tutar', create: 'Oluştur', cancel: 'İptal',
  pipeline: 'Satış hattı', move_to: 'Aşamaya taşı', won: 'Kazanıldı', lost: 'Kaybedildi', open: 'Açık', tasks: 'Görevler', no_tasks: 'Açık görev yok.', task_ph: 'Görev ekle…', due: 'Bitiş', add: 'Ekle', overdue: 'Gecikmiş',
  notes: 'Notlar', no_notes: 'Henüz not yok.', note_ph: 'Not yazın…', save: 'Kaydet', orders: 'Siparişler', orders_count: '{n} sipariş', no_orders: 'Sipariş yok.',
  tickets: 'Talepler', tickets_open: '{n} açık', no_tickets: 'Talep yok.', appointments: 'Yaklaşan randevular', no_appointments: 'Yaklaşan randevu yok.',
  search_replies: 'Yanıtlarda ara', quick_reply: 'Hızlı yanıt', template: 'Şablon', insert: 'Ekle', copy: 'Kopyala', inserted: 'Mesaj kutusuna eklendi — kontrol edip gönderin.', copied: 'Kopyalandı',
  no_replies: 'Henüz hızlı yanıt yok. WABEK → Hızlı yanıtlar’dan ekleyin.', no_access: 'Ekip rolünüz bu bölümü içermiyor.', crm_off: 'CRM paketinize dahil değil.',
  open_in_wabek: 'WABEK’te aç', sign_out: 'Çıkış yap', signed_in_as: '{name} olarak giriş yapıldı', language: 'Dil', loading: 'Yükleniyor…', retry: 'Tekrar dene',
  stage_lead: 'Aday', stage_qualified: 'Nitelikli', stage_customer: 'Müşteri', stage_repeat: 'Tekrar eden müşteri', stage_vip: 'VIP', stage_at_risk: 'Risk altında',
}
const DICTS: Record<string, Partial<Dict>> = { en, ar, fr, tr }
export const LANGS = [{ code: 'en', name: 'English' }, { code: 'ar', name: 'العربية' }, { code: 'fr', name: 'Français' }, { code: 'tr', name: 'Türkçe' }]
export type Key = keyof Dict

let lang = 'en'
export function setLang(l: string | null) {
  const ui = (l || chrome.i18n.getUILanguage() || 'en').slice(0, 2)
  lang = DICTS[ui] ? ui : 'en'
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
}
export const currentLang = () => lang
export function t(k: Key, vars?: Record<string, string | number>): string {
  const s = DICTS[lang][k] ?? en[k]
  return vars ? s.replace(/\{(\w+)\}/g, (m, v) => (vars[v] === undefined ? m : String(vars[v]))) : s
}
export const locale = () => (lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang)
