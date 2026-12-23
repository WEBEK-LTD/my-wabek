// Editable email templates.
//
// Every email the platform sends is rendered here: renderEmail(key, lang, vars)
// → { subject, html, text }. Copy comes from the registry below (defaults in
// en / ar / fr / tr), with per-field admin overrides stored in system_settings
// under 'email_templates':
//
//   { [templateKey]: { [lang]: { subject?, heading?, body?, button_label? } } }
//
// Body syntax (deliberately small — no raw HTML; everything is escaped):
//   blank line            → new paragraph        single line break → <br>
//   **bold**              → bold                 [label](https://…) → link
//   lines starting "> "   → highlighted panel    lines starting "- " → bullet list
//   {{var}}               → variable (escaped). On a line of its own, {{code}}
//                           becomes a large code box and {{message}} a quote panel.
//   A line whose variables are all empty is dropped (e.g. "Device: {{device}}").
import { supabaseAdmin } from './supabase'
import { escapeHtml } from './security'
import {
  sendEmail, emailLayout, emailParagraph, emailCodeBox, emailPanel, emailList, emailLink, emailStrong,
  emailTextFooter, resolveEmailBrand, safeEmailUrl, normalizeEmailLang, appBaseUrl, EMAIL_LANGS,
  type EmailBrand, type EmailLang,
} from './email'

export { EMAIL_LANGS, normalizeEmailLang }
export type { EmailLang }

/* ── Types ────────────────────────────────────────────────────────────────── */

export type EmailTemplateGroup = 'account' | 'security' | 'team' | 'support' | 'status' | 'system'
export type EmailAudience = 'customer' | 'admin' | 'subscriber'

export interface EmailTemplateContent {
  subject: string
  heading?: string
  body: string
  button_label?: string
}
export type EmailTemplateField = keyof EmailTemplateContent
export const EMAIL_TEMPLATE_FIELDS: readonly EmailTemplateField[] = ['subject', 'heading', 'body', 'button_label']
export const EMAIL_FIELD_MAX: Record<EmailTemplateField, number> = { subject: 200, heading: 200, body: 10000, button_label: 60 }

/** How a variable renders. */
export type EmailVarKind = 'plain' | 'url' | 'code' | 'quote' | 'text'

interface VarDef {
  kind: EmailVarKind
  sample: string | Record<EmailLang, string>
}

export interface EmailTemplateDef {
  key: string
  group: EmailTemplateGroup
  audience: EmailAudience
  /** English description (the admin UI shows a translated one from its locale file). */
  description: string
  /** Template-specific variables; {{brand}}, {{site_url}} and {{support_email}} are always available. */
  vars: string[]
  /** Shows a CTA button (label from the template, link from {{url}}). */
  button: boolean
  defaults: Record<EmailLang, EmailTemplateContent>
}

export type EmailTemplateOverrides = Record<string, Partial<Record<EmailLang, Partial<EmailTemplateContent>>>>

export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

/* ── Variables ────────────────────────────────────────────────────────────── */

const site = () => appBaseUrl()

export const GLOBAL_EMAIL_VARS = ['brand', 'site_url', 'support_email'] as const

export const EMAIL_VARS: Record<string, VarDef> = {
  brand: { kind: 'plain', sample: 'WABEK' },
  site_url: { kind: 'url', sample: 'https://waabek.com' },
  support_email: { kind: 'plain', sample: 'support@waabek.com' },
  name: { kind: 'plain', sample: { en: 'Sarah', ar: 'سارة', fr: 'Camille', tr: 'Elif' } },
  email: { kind: 'plain', sample: 'sarah@example.com' },
  url: { kind: 'url', sample: 'https://waabek.com/dashboard' },
  code: { kind: 'code', sample: '482915' },
  expires_in: { kind: 'plain', sample: { en: '10 minutes', ar: '10 دقائق', fr: '10 minutes', tr: '10 dakika' } },
  device: { kind: 'plain', sample: 'Chrome on macOS' },
  inviter: { kind: 'plain', sample: { en: 'Omar Haddad', ar: 'عمر حداد', fr: 'Omar Haddad', tr: 'Omar Haddad' } },
  team: { kind: 'plain', sample: 'Acme Store' },
  ticket_number: { kind: 'plain', sample: '7301' },
  subject: { kind: 'plain', sample: { en: 'Campaign stuck in queue', ar: 'الحملة عالقة في قائمة الانتظار', fr: 'Campagne bloquée en file d’attente', tr: 'Kampanya kuyrukta bekliyor' } },
  message: {
    kind: 'quote',
    sample: {
      en: 'Thanks for the details. We restarted the sending queue and your campaign is going out now.\nLet us know if anything else looks off.',
      ar: 'شكرًا على التفاصيل. أعدنا تشغيل قائمة الإرسال، وحملتك قيد الإرسال الآن.\nأخبرنا إن لاحظت أي شيء آخر.',
      fr: 'Merci pour ces précisions. Nous avons relancé la file d’envoi et votre campagne part maintenant.\nN’hésitez pas à nous écrire si quelque chose vous semble anormal.',
      tr: 'Ayrıntılar için teşekkürler. Gönderim kuyruğunu yeniden başlattık, kampanyanız şu anda gönderiliyor.\nBaşka bir sorun görürseniz bize yazın.',
    },
  },
  incident_title: { kind: 'plain', sample: { en: 'Delayed message delivery', ar: 'تأخر في تسليم الرسائل', fr: 'Retard de distribution des messages', tr: 'Mesaj tesliminde gecikme' } },
  status: { kind: 'plain', sample: { en: 'Investigating', ar: 'قيد التحقيق', fr: 'Analyse en cours', tr: 'İnceleniyor' } },
  date: { kind: 'plain', sample: '2026-12-03' },
  duration: { kind: 'plain', sample: { en: '45 minutes', ar: '45 دقيقة', fr: '45 minutes', tr: '45 dakika' } },
  reply: {
    kind: 'text',
    sample: {
      en: 'Thanks for reaching out. The delay you noticed was caused by a temporary issue with our messaging provider, and it has now been fully resolved.\n\nAll queued messages were delivered.',
      ar: 'شكرًا لتواصلك. كان التأخير الذي لاحظته ناتجًا عن عطل مؤقت لدى مزوّد الرسائل، وقد تم حله بالكامل.\n\nتم تسليم جميع الرسائل المعلّقة.',
      fr: 'Merci de nous avoir écrit. Le retard constaté venait d’un incident temporaire chez notre fournisseur de messagerie ; il est désormais entièrement résolu.\n\nTous les messages en attente ont été distribués.',
      tr: 'Bize ulaştığınız için teşekkürler. Fark ettiğiniz gecikme, mesajlaşma sağlayıcımızdaki geçici bir sorundan kaynaklanıyordu ve tamamen giderildi.\n\nBekleyen tüm mesajlar teslim edildi.',
    },
  },
  original_subject: { kind: 'plain', sample: { en: 'Messages delayed', ar: 'تأخر الرسائل', fr: 'Messages retardés', tr: 'Mesajlar gecikiyor' } },
  alert_title: { kind: 'plain', sample: { en: 'Sara Ali is waiting for a reply', ar: 'سارة علي تنتظر الرد', fr: 'Camille Martin attend une réponse', tr: 'Elif Yılmaz yanıt bekliyor' } },
  task_title: { kind: 'plain', sample: { en: 'Call Sara about the renewal', ar: 'الاتصال بسارة بخصوص التجديد', fr: 'Appeler Camille pour le renouvellement', tr: 'Yenileme için Elif’i ara' } },
  due: { kind: 'plain', sample: { en: '12 Dec 2026, 10:00', ar: '12 ديسمبر 2026، 10:00', fr: '12 déc. 2026, 10:00', tr: '12 Ara 2026, 10:00' } },
  contact: { kind: 'plain', sample: { en: 'Sara Ali', ar: 'سارة علي', fr: 'Camille Martin', tr: 'Elif Yılmaz' } },
  period: { kind: 'plain', sample: { en: '7–13 Dec 2026', ar: '7–13 ديسمبر 2026', fr: '7–13 déc. 2026', tr: '7–13 Ara 2026' } },
  new_leads: { kind: 'plain', sample: '42' },
  deals_won: { kind: 'plain', sample: '9' },
  revenue: { kind: 'plain', sample: '$12,400' },
  response_time: { kind: 'plain', sample: { en: '14 min', ar: '14 دقيقة', fr: '14 min', tr: '14 dk' } },
  top_agent: { kind: 'plain', sample: { en: 'Sara Ali', ar: 'سارة علي', fr: 'Camille Martin', tr: 'Elif Yılmaz' } },
  issues: {
    kind: 'quote',
    sample: {
      en: '• 6 customers waiting for a reply\n• 3 overdue tasks',
      ar: '• 6 عملاء بانتظار الرد\n• 3 مهام متأخرة',
      fr: '• 6 clients attendent une réponse\n• 3 tâches en retard',
      tr: '• 6 müşteri yanıt bekliyor\n• 3 gecikmiş görev',
    },
  },
  plan: { kind: 'plain', sample: 'Business' },
  days_left: { kind: 'plain', sample: '4' },
  original_message: { kind: 'plain', sample: { en: 'Our messages have been delayed since this morning.', ar: 'رسائلنا متأخرة منذ صباح اليوم.', fr: 'Nos messages sont retardés depuis ce matin.', tr: 'Mesajlarımız bu sabahtan beri gecikiyor.' } },
}

/* ── Registry (default copy) ──────────────────────────────────────────────── */

const p = (...paras: string[]) => paras.join('\n\n')

const T: EmailTemplateDef[] = [
  /* ── Security ── */
  {
    key: 'password_reset', group: 'security', audience: 'customer', button: true,
    description: 'Password reset link (forgot password, when WhatsApp delivery is unavailable).',
    vars: ['name', 'url'],
    defaults: {
      en: {
        subject: 'Reset your {{brand}} password',
        heading: 'Reset your password',
        body: p(
          'Hi {{name}},',
          'We received a request to reset the password for your {{brand}} account. Click the button below to choose a new one.',
          'This link expires in **1 hour** and can only be used once. If you didn’t ask for a password reset, you can safely ignore this email — your password won’t change.',
        ),
        button_label: 'Reset password',
      },
      ar: {
        subject: 'إعادة تعيين كلمة المرور لحسابك في {{brand}}',
        heading: 'إعادة تعيين كلمة المرور',
        body: p(
          'مرحبًا {{name}}،',
          'تلقّينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك في {{brand}}. اضغط على الزر أدناه لاختيار كلمة مرور جديدة.',
          'تنتهي صلاحية هذا الرابط خلال **ساعة واحدة** ولا يمكن استخدامه إلا مرة واحدة. إذا لم تطلب إعادة تعيين كلمة المرور، فيمكنك تجاهل هذه الرسالة بأمان، ولن تتغيّر كلمة مرورك.',
        ),
        button_label: 'إعادة تعيين كلمة المرور',
      },
      fr: {
        subject: 'Réinitialisez votre mot de passe {{brand}}',
        heading: 'Réinitialisation du mot de passe',
        body: p(
          'Bonjour {{name}},',
          'Nous avons reçu une demande de réinitialisation du mot de passe de votre compte {{brand}}. Cliquez sur le bouton ci-dessous pour en choisir un nouveau.',
          'Ce lien expire dans **1 heure** et ne peut être utilisé qu’une seule fois. Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail : votre mot de passe restera inchangé.',
        ),
        button_label: 'Réinitialiser le mot de passe',
      },
      tr: {
        subject: '{{brand}} şifrenizi sıfırlayın',
        heading: 'Şifrenizi sıfırlayın',
        body: p(
          'Merhaba {{name}},',
          '{{brand}} hesabınızın şifresini sıfırlamak için bir talep aldık. Yeni bir şifre belirlemek için aşağıdaki düğmeye tıklayın.',
          'Bu bağlantı **1 saat** sonra geçerliliğini yitirir ve yalnızca bir kez kullanılabilir. Bu talebi siz yapmadıysanız bu e-postayı görmezden gelebilirsiniz; şifreniz değişmeyecektir.',
        ),
        button_label: 'Şifreyi sıfırla',
      },
    },
  },
  {
    key: 'verification_code', group: 'security', audience: 'customer', button: false,
    description: 'One-time code to verify a new account (registration), when WhatsApp delivery is unavailable.',
    vars: ['name', 'code', 'expires_in'],
    defaults: {
      en: {
        subject: '{{code}} is your {{brand}} verification code',
        heading: 'Verify your account',
        body: p(
          'Hi {{name}},',
          'Use the code below to finish setting up your {{brand}} account:',
          '{{code}}',
          'This code expires in **{{expires_in}}**. For your security, never share it with anyone — our team will never ask you for it.',
        ),
      },
      ar: {
        subject: '{{code}} هو رمز التحقق الخاص بك في {{brand}}',
        heading: 'تأكيد حسابك',
        body: p(
          'مرحبًا {{name}}،',
          'استخدم الرمز التالي لإكمال إعداد حسابك في {{brand}}:',
          '{{code}}',
          'تنتهي صلاحية هذا الرمز خلال **{{expires_in}}**. حفاظًا على أمان حسابك، لا تشارك هذا الرمز مع أي شخص؛ فريقنا لن يطلبه منك أبدًا.',
        ),
      },
      fr: {
        subject: '{{code}} est votre code de vérification {{brand}}',
        heading: 'Vérifiez votre compte',
        body: p(
          'Bonjour {{name}},',
          'Utilisez le code ci-dessous pour finaliser la création de votre compte {{brand}} :',
          '{{code}}',
          'Ce code expire dans **{{expires_in}}**. Pour votre sécurité, ne le communiquez à personne : notre équipe ne vous le demandera jamais.',
        ),
      },
      tr: {
        subject: '{{brand}} doğrulama kodunuz: {{code}}',
        heading: 'Hesabınızı doğrulayın',
        body: p(
          'Merhaba {{name}},',
          '{{brand}} hesabınızın kurulumunu tamamlamak için aşağıdaki kodu kullanın:',
          '{{code}}',
          'Bu kod **{{expires_in}}** sonra geçerliliğini yitirir. Güvenliğiniz için kodu kimseyle paylaşmayın; ekibimiz bu kodu sizden asla istemez.',
        ),
      },
    },
  },
  {
    key: 'login_code', group: 'security', audience: 'customer', button: false,
    description: 'Two-step sign-in code (2FA), when WhatsApp delivery is unavailable.',
    vars: ['name', 'code', 'expires_in', 'device'],
    defaults: {
      en: {
        subject: '{{code}} is your {{brand}} sign-in code',
        heading: 'Confirm it’s you',
        body: p(
          'Hi {{name}},',
          'Someone is trying to sign in to your {{brand}} account. If it’s you, enter this code to continue:',
          '{{code}}',
          '> **Device:** {{device}}\n> **Expires in:** {{expires_in}}',
          'If this wasn’t you, change your password immediately and contact our support team.',
        ),
      },
      ar: {
        subject: '{{code}} هو رمز تسجيل الدخول إلى {{brand}}',
        heading: 'تأكيد هويتك',
        body: p(
          'مرحبًا {{name}}،',
          'هناك محاولة لتسجيل الدخول إلى حسابك في {{brand}}. إذا كنت أنت، فأدخل الرمز التالي للمتابعة:',
          '{{code}}',
          '> **الجهاز:** {{device}}\n> **تنتهي الصلاحية خلال:** {{expires_in}}',
          'إذا لم تكن أنت من يحاول تسجيل الدخول، فغيّر كلمة المرور فورًا وتواصل مع فريق الدعم.',
        ),
      },
      fr: {
        subject: '{{code}} est votre code de connexion {{brand}}',
        heading: 'Confirmez votre identité',
        body: p(
          'Bonjour {{name}},',
          'Une tentative de connexion à votre compte {{brand}} est en cours. S’il s’agit bien de vous, saisissez ce code pour continuer :',
          '{{code}}',
          '> **Appareil :** {{device}}\n> **Expire dans :** {{expires_in}}',
          'Si ce n’est pas vous, changez immédiatement votre mot de passe et contactez notre équipe d’assistance.',
        ),
      },
      tr: {
        subject: '{{brand}} giriş kodunuz: {{code}}',
        heading: 'Giriş yapanın siz olduğunu doğrulayın',
        body: p(
          'Merhaba {{name}},',
          '{{brand}} hesabınıza giriş yapılmaya çalışılıyor. Bu sizseniz devam etmek için aşağıdaki kodu girin:',
          '{{code}}',
          '> **Cihaz:** {{device}}\n> **Geçerlilik süresi:** {{expires_in}}',
          'Bu giriş denemesini siz yapmadıysanız şifrenizi hemen değiştirin ve destek ekibimizle iletişime geçin.',
        ),
      },
    },
  },

  /* ── Account ── */
  {
    key: 'welcome', group: 'account', audience: 'customer', button: true,
    description: 'Welcome email for a new account.',
    vars: ['name', 'url'],
    defaults: {
      en: {
        subject: 'Welcome to {{brand}}',
        heading: 'Welcome aboard',
        body: p(
          'Hi {{name}},',
          'Your {{brand}} account is ready. Connect your WhatsApp number, import your contacts and run campaigns, chatbots and automated replies — all from one dashboard.',
          '- Connect your first WhatsApp number\n- Import or add your contacts\n- Launch your first campaign or chatbot',
          'If you have any questions, our support team is here to help. We’re glad to have you with us.',
        ),
        button_label: 'Go to dashboard',
      },
      ar: {
        subject: 'مرحبًا بك في {{brand}}',
        heading: 'أهلًا بك معنا',
        body: p(
          'مرحبًا {{name}}،',
          'حسابك في {{brand}} جاهز الآن. اربط رقم واتساب الخاص بك، واستورد جهات الاتصال، وأطلق الحملات وروبوتات المحادثة والردود التلقائية، كل ذلك من لوحة تحكم واحدة.',
          '- اربط أول رقم واتساب\n- استورد جهات الاتصال أو أضفها\n- أطلق أول حملة أو روبوت محادثة',
          'إذا كانت لديك أي أسئلة، ففريق الدعم جاهز لمساعدتك. يسعدنا انضمامك إلينا.',
        ),
        button_label: 'الانتقال إلى لوحة التحكم',
      },
      fr: {
        subject: 'Bienvenue sur {{brand}}',
        heading: 'Bienvenue à bord',
        body: p(
          'Bonjour {{name}},',
          'Votre compte {{brand}} est prêt. Connectez votre numéro WhatsApp, importez vos contacts et pilotez campagnes, chatbots et réponses automatiques depuis un seul tableau de bord.',
          '- Connectez votre premier numéro WhatsApp\n- Importez ou ajoutez vos contacts\n- Lancez votre première campagne ou votre premier chatbot',
          'Une question ? Notre équipe d’assistance est là pour vous aider. Nous sommes ravis de vous compter parmi nous.',
        ),
        button_label: 'Accéder au tableau de bord',
      },
      tr: {
        subject: '{{brand}} ailesine hoş geldiniz',
        heading: 'Aramıza hoş geldiniz',
        body: p(
          'Merhaba {{name}},',
          '{{brand}} hesabınız hazır. WhatsApp numaranızı bağlayın, kişilerinizi içe aktarın; kampanyaları, sohbet botlarını ve otomatik yanıtları tek bir panelden yönetin.',
          '- İlk WhatsApp numaranızı bağlayın\n- Kişilerinizi içe aktarın veya ekleyin\n- İlk kampanyanızı ya da sohbet botunuzu başlatın',
          'Sorularınız olursa destek ekibimiz size yardımcı olmaya hazır. Sizi aramızda görmekten mutluluk duyuyoruz.',
        ),
        button_label: 'Panele git',
      },
    },
  },

  {
    key: 'account_invite', group: 'account', audience: 'customer', button: true,
    description: 'Invitation to an account created for the recipient (sub-account): a link to set their password.',
    vars: ['name', 'inviter', 'url', 'expires_in'],
    defaults: {
      en: {
        subject: '{{inviter}} created a {{brand}} account for you',
        heading: 'Set your password',
        body: p(
          'Hi {{name}},',
          '**{{inviter}}** created a {{brand}} account for you, so you can manage your WhatsApp conversations, contacts and campaigns.',
          'Click the button below to choose your password and activate your account. You’ll sign in with this email address.',
          'This link expires in **{{expires_in}}** and can only be used once. If you weren’t expecting this, you can ignore this email.',
        ),
        button_label: 'Set your password',
      },
      ar: {
        subject: 'أنشأ لك {{inviter}} حسابًا في {{brand}}',
        heading: 'عيّن كلمة المرور',
        body: p(
          'مرحبًا {{name}}،',
          'أنشأ لك **{{inviter}}** حسابًا في {{brand}} لتدير منه محادثات واتساب وجهات الاتصال والحملات.',
          'اضغط على الزر أدناه لاختيار كلمة المرور وتفعيل حسابك. ستسجّل الدخول بعنوان البريد هذا.',
          'تنتهي صلاحية هذا الرابط خلال **{{expires_in}}** ولا يمكن استخدامه إلا مرة واحدة. إذا لم تكن تتوقع هذه الرسالة، فيمكنك تجاهلها.',
        ),
        button_label: 'تعيين كلمة المرور',
      },
      fr: {
        subject: '{{inviter}} vous a créé un compte {{brand}}',
        heading: 'Définissez votre mot de passe',
        body: p(
          'Bonjour {{name}},',
          '**{{inviter}}** vous a créé un compte {{brand}} pour gérer vos conversations WhatsApp, vos contacts et vos campagnes.',
          'Cliquez sur le bouton ci-dessous pour choisir votre mot de passe et activer votre compte. Vous vous connecterez avec cette adresse e-mail.',
          'Ce lien expire dans **{{expires_in}}** et ne peut être utilisé qu’une seule fois. Si vous ne vous y attendiez pas, vous pouvez ignorer cet e-mail.',
        ),
        button_label: 'Définir mon mot de passe',
      },
      tr: {
        subject: '{{inviter}} sizin için bir {{brand}} hesabı oluşturdu',
        heading: 'Şifrenizi belirleyin',
        body: p(
          'Merhaba {{name}},',
          '**{{inviter}}**, WhatsApp konuşmalarınızı, kişilerinizi ve kampanyalarınızı yönetebilmeniz için sizin adınıza bir {{brand}} hesabı oluşturdu.',
          'Şifrenizi seçip hesabınızı etkinleştirmek için aşağıdaki düğmeye tıklayın. Bu e-posta adresiyle giriş yapacaksınız.',
          'Bu bağlantı **{{expires_in}}** sonra geçerliliğini yitirir ve yalnızca bir kez kullanılabilir. Bunu beklemiyorsanız bu e-postayı görmezden gelebilirsiniz.',
        ),
        button_label: 'Şifremi belirle',
      },
    },
  },

  /* ── Team ── */
  {
    key: 'team_invite', group: 'team', audience: 'customer', button: true,
    description: 'Invitation to join a team (sent by the account owner from Settings → Team).',
    vars: ['inviter', 'team', 'url', 'expires_in'],
    defaults: {
      en: {
        subject: '{{inviter}} invited you to join their team on {{brand}}',
        heading: 'You’ve been invited',
        body: p(
          'Hi there,',
          '**{{inviter}}** has invited you to join their team on {{brand}} to work together on WhatsApp conversations, contacts and campaigns.',
          'Accept the invitation to set up your account and get started.',
          'This invitation expires in **{{expires_in}}**. If you weren’t expecting it, you can ignore this email.',
        ),
        button_label: 'Accept invitation',
      },
      ar: {
        subject: 'دعاك {{inviter}} للانضمام إلى فريقه على {{brand}}',
        heading: 'لديك دعوة للانضمام',
        body: p(
          'مرحبًا،',
          'دعاك **{{inviter}}** للانضمام إلى فريقه على {{brand}} للعمل معًا على محادثات واتساب وجهات الاتصال والحملات.',
          'اقبل الدعوة لإعداد حسابك والبدء.',
          'تنتهي صلاحية هذه الدعوة خلال **{{expires_in}}**. إذا لم تكن تتوقع هذه الدعوة، فيمكنك تجاهل هذه الرسالة.',
        ),
        button_label: 'قبول الدعوة',
      },
      fr: {
        subject: '{{inviter}} vous invite à rejoindre son équipe sur {{brand}}',
        heading: 'Vous avez reçu une invitation',
        body: p(
          'Bonjour,',
          '**{{inviter}}** vous invite à rejoindre son équipe sur {{brand}} pour collaborer sur les conversations WhatsApp, les contacts et les campagnes.',
          'Acceptez l’invitation pour configurer votre compte et commencer.',
          'Cette invitation expire dans **{{expires_in}}**. Si vous ne vous y attendiez pas, vous pouvez ignorer cet e-mail.',
        ),
        button_label: 'Accepter l’invitation',
      },
      tr: {
        subject: '{{inviter}} sizi {{brand}} üzerindeki ekibine davet etti',
        heading: 'Bir davetiniz var',
        body: p(
          'Merhaba,',
          '**{{inviter}}**, WhatsApp konuşmaları, kişiler ve kampanyalar üzerinde birlikte çalışmanız için sizi {{brand}} üzerindeki ekibine davet etti.',
          'Hesabınızı oluşturup başlamak için daveti kabul edin.',
          'Bu davet **{{expires_in}}** sonra geçerliliğini yitirir. Bu daveti beklemiyorsanız bu e-postayı görmezden gelebilirsiniz.',
        ),
        button_label: 'Daveti kabul et',
      },
    },
  },

  /* ── Support ── */
  {
    key: 'ticket_opened', group: 'support', audience: 'customer', button: true,
    description: 'Confirmation to the customer when they open a support ticket.',
    vars: ['name', 'ticket_number', 'subject', 'url'],
    defaults: {
      en: {
        subject: 'Ticket #{{ticket_number}} received — {{subject}}',
        heading: 'We’ve received your request',
        body: p(
          'Hi {{name}},',
          'Thanks for reaching out. Your support ticket has been created and our team will get back to you during business hours (9 AM – 6 PM, every day).',
          '> **Ticket:** #{{ticket_number}}\n> **Subject:** {{subject}}',
          'You can follow the conversation and add details at any time from your dashboard.',
        ),
        button_label: 'View ticket',
      },
      ar: {
        subject: 'استلمنا تذكرتك رقم {{ticket_number}} — {{subject}}',
        heading: 'استلمنا طلبك',
        body: p(
          'مرحبًا {{name}}،',
          'شكرًا لتواصلك معنا. تم إنشاء تذكرة الدعم الخاصة بك، وسيرد عليك فريقنا خلال ساعات العمل (من 9 صباحًا حتى 6 مساءً يوميًا).',
          '> **رقم التذكرة:** #{{ticket_number}}\n> **الموضوع:** {{subject}}',
          'يمكنك متابعة المحادثة وإضافة أي تفاصيل في أي وقت من لوحة التحكم.',
        ),
        button_label: 'عرض التذكرة',
      },
      fr: {
        subject: 'Ticket n°{{ticket_number}} reçu — {{subject}}',
        heading: 'Nous avons bien reçu votre demande',
        body: p(
          'Bonjour {{name}},',
          'Merci de nous avoir contactés. Votre ticket d’assistance a été créé et notre équipe vous répondra pendant les heures d’ouverture (de 9 h à 18 h, tous les jours).',
          '> **Ticket :** n°{{ticket_number}}\n> **Objet :** {{subject}}',
          'Vous pouvez suivre l’échange et ajouter des précisions à tout moment depuis votre tableau de bord.',
        ),
        button_label: 'Voir le ticket',
      },
      tr: {
        subject: '#{{ticket_number}} numaralı talebinizi aldık — {{subject}}',
        heading: 'Talebinizi aldık',
        body: p(
          'Merhaba {{name}},',
          'Bize ulaştığınız için teşekkür ederiz. Destek talebiniz oluşturuldu; ekibimiz çalışma saatleri içinde (her gün 09.00–18.00) size dönüş yapacak.',
          '> **Talep:** #{{ticket_number}}\n> **Konu:** {{subject}}',
          'Yazışmayı panelinizden takip edebilir, dilediğiniz zaman ek bilgi ekleyebilirsiniz.',
        ),
        button_label: 'Talebi görüntüle',
      },
    },
  },
  {
    key: 'ticket_reply', group: 'support', audience: 'customer', button: true,
    description: 'Sent to the customer when the support team replies to their ticket.',
    vars: ['name', 'ticket_number', 'subject', 'message', 'url'],
    defaults: {
      en: {
        subject: 'New reply on ticket #{{ticket_number}} — {{subject}}',
        heading: 'We replied to your ticket',
        body: p(
          'Hi {{name}},',
          'Our support team has replied to your ticket **#{{ticket_number}}** ({{subject}}):',
          '{{message}}',
          'You can reply or follow up from your dashboard.',
        ),
        button_label: 'Open ticket',
      },
      ar: {
        subject: 'رددنا على تذكرتك رقم {{ticket_number}} — {{subject}}',
        heading: 'رددنا على تذكرتك',
        body: p(
          'مرحبًا {{name}}،',
          'ردّ فريق الدعم على تذكرتك رقم **{{ticket_number}}** ({{subject}}):',
          '{{message}}',
          'يمكنك الرد أو متابعة التذكرة من لوحة التحكم.',
        ),
        button_label: 'فتح التذكرة',
      },
      fr: {
        subject: 'Nouvelle réponse à votre ticket n°{{ticket_number}} — {{subject}}',
        heading: 'Nous avons répondu à votre ticket',
        body: p(
          'Bonjour {{name}},',
          'Notre équipe d’assistance a répondu à votre ticket **n°{{ticket_number}}** ({{subject}}) :',
          '{{message}}',
          'Vous pouvez répondre ou suivre la demande depuis votre tableau de bord.',
        ),
        button_label: 'Ouvrir le ticket',
      },
      tr: {
        subject: '#{{ticket_number}} numaralı talebinize yanıt verildi — {{subject}}',
        heading: 'Talebinizi yanıtladık',
        body: p(
          'Merhaba {{name}},',
          'Destek ekibimiz **#{{ticket_number}}** numaralı talebinizi ({{subject}}) yanıtladı:',
          '{{message}}',
          'Yanıt vermek veya talebi takip etmek için panelinizi kullanabilirsiniz.',
        ),
        button_label: 'Talebi aç',
      },
    },
  },
  {
    key: 'ticket_admin_alert', group: 'support', audience: 'admin', button: true,
    description: 'Alert to the platform support inbox (ADMIN_EMAIL) when a customer opens a ticket.',
    vars: ['name', 'email', 'ticket_number', 'subject', 'message', 'url'],
    defaults: {
      en: {
        subject: 'New ticket #{{ticket_number}} from {{name}}',
        heading: 'New support ticket',
        body: p(
          'A new support ticket has been opened.',
          '> **From:** {{name}} ({{email}})\n> **Ticket:** #{{ticket_number}}\n> **Subject:** {{subject}}',
          '{{message}}',
        ),
        button_label: 'Open in admin',
      },
      ar: {
        subject: 'تذكرة جديدة رقم {{ticket_number}} من {{name}}',
        heading: 'تذكرة دعم جديدة',
        body: p(
          'تم فتح تذكرة دعم جديدة.',
          '> **من:** {{name}} ({{email}})\n> **رقم التذكرة:** #{{ticket_number}}\n> **الموضوع:** {{subject}}',
          '{{message}}',
        ),
        button_label: 'فتح في لوحة الإدارة',
      },
      fr: {
        subject: 'Nouveau ticket n°{{ticket_number}} de {{name}}',
        heading: 'Nouveau ticket d’assistance',
        body: p(
          'Un nouveau ticket d’assistance vient d’être ouvert.',
          '> **De :** {{name}} ({{email}})\n> **Ticket :** n°{{ticket_number}}\n> **Objet :** {{subject}}',
          '{{message}}',
        ),
        button_label: 'Ouvrir dans l’administration',
      },
      tr: {
        subject: '{{name}} tarafından yeni talep: #{{ticket_number}}',
        heading: 'Yeni destek talebi',
        body: p(
          'Yeni bir destek talebi açıldı.',
          '> **Gönderen:** {{name}} ({{email}})\n> **Talep:** #{{ticket_number}}\n> **Konu:** {{subject}}',
          '{{message}}',
        ),
        button_label: 'Yönetim panelinde aç',
      },
    },
  },

  /* ── Status page ── */
  {
    key: 'incident_created', group: 'status', audience: 'subscriber', button: true,
    description: 'Sent to status-page subscribers when a new incident is posted.',
    vars: ['incident_title', 'status', 'date', 'duration', 'url'],
    defaults: {
      en: {
        subject: '[{{brand}} status] {{status}}: {{incident_title}}',
        heading: 'Service incident',
        body: p(
          'We’re letting you know about an incident affecting {{brand}}.',
          '> **Incident:** {{incident_title}}\n> **Status:** {{status}}\n> **Date:** {{date}}\n> **Duration:** {{duration}}',
          'We’ll keep you updated as the situation evolves. Live updates are always available on our status page.',
          'You’re receiving this email because you subscribed to {{brand}} status updates.',
        ),
        button_label: 'View status page',
      },
      ar: {
        subject: '[حالة {{brand}}] {{status}}: {{incident_title}}',
        heading: 'إشعار بحادثة في الخدمة',
        body: p(
          'نودّ إعلامك بحادثة تؤثر في خدمات {{brand}}.',
          '> **الحادثة:** {{incident_title}}\n> **الحالة:** {{status}}\n> **التاريخ:** {{date}}\n> **المدة:** {{duration}}',
          'سنوافيك بالمستجدات أولًا بأول، ويمكنك متابعة التحديثات المباشرة على صفحة الحالة.',
          'تصلك هذه الرسالة لأنك اشتركت في تحديثات حالة خدمات {{brand}}.',
        ),
        button_label: 'عرض صفحة الحالة',
      },
      fr: {
        subject: '[Statut {{brand}}] {{status}} : {{incident_title}}',
        heading: 'Incident de service',
        body: p(
          'Nous vous informons d’un incident affectant {{brand}}.',
          '> **Incident :** {{incident_title}}\n> **Statut :** {{status}}\n> **Date :** {{date}}\n> **Durée :** {{duration}}',
          'Nous vous tiendrons informé de l’évolution de la situation. Les mises à jour en direct sont disponibles sur notre page de statut.',
          'Vous recevez cet e-mail car vous êtes abonné aux mises à jour de statut de {{brand}}.',
        ),
        button_label: 'Voir la page de statut',
      },
      tr: {
        subject: '[{{brand}} durum] {{status}}: {{incident_title}}',
        heading: 'Hizmet bildirimi',
        body: p(
          '{{brand}} hizmetlerini etkileyen bir sorun hakkında sizi bilgilendirmek istiyoruz.',
          '> **Olay:** {{incident_title}}\n> **Durum:** {{status}}\n> **Tarih:** {{date}}\n> **Süre:** {{duration}}',
          'Gelişmeler oldukça sizi bilgilendireceğiz. Anlık güncellemeleri durum sayfamızdan takip edebilirsiniz.',
          'Bu e-postayı {{brand}} durum güncellemelerine abone olduğunuz için alıyorsunuz.',
        ),
        button_label: 'Durum sayfasını görüntüle',
      },
    },
  },
  {
    key: 'incident_updated', group: 'status', audience: 'subscriber', button: true,
    description: 'Sent to status-page subscribers when an incident’s status changes.',
    vars: ['incident_title', 'status', 'date', 'duration', 'url'],
    defaults: {
      en: {
        subject: '[{{brand}} status] {{status}}: {{incident_title}}',
        heading: 'Incident update',
        body: p(
          'There’s an update on an incident affecting {{brand}}.',
          '> **Incident:** {{incident_title}}\n> **Status:** {{status}}\n> **Date:** {{date}}\n> **Duration:** {{duration}}',
          'Live updates are always available on our status page.',
          'You’re receiving this email because you subscribed to {{brand}} status updates.',
        ),
        button_label: 'View status page',
      },
      ar: {
        subject: '[حالة {{brand}}] {{status}}: {{incident_title}}',
        heading: 'تحديث بشأن حادثة',
        body: p(
          'لدينا تحديث بشأن حادثة تؤثر في خدمات {{brand}}.',
          '> **الحادثة:** {{incident_title}}\n> **الحالة:** {{status}}\n> **التاريخ:** {{date}}\n> **المدة:** {{duration}}',
          'يمكنك متابعة التحديثات المباشرة في أي وقت على صفحة الحالة.',
          'تصلك هذه الرسالة لأنك اشتركت في تحديثات حالة خدمات {{brand}}.',
        ),
        button_label: 'عرض صفحة الحالة',
      },
      fr: {
        subject: '[Statut {{brand}}] {{status}} : {{incident_title}}',
        heading: 'Mise à jour de l’incident',
        body: p(
          'Voici une mise à jour concernant un incident affectant {{brand}}.',
          '> **Incident :** {{incident_title}}\n> **Statut :** {{status}}\n> **Date :** {{date}}\n> **Durée :** {{duration}}',
          'Les mises à jour en direct sont toujours disponibles sur notre page de statut.',
          'Vous recevez cet e-mail car vous êtes abonné aux mises à jour de statut de {{brand}}.',
        ),
        button_label: 'Voir la page de statut',
      },
      tr: {
        subject: '[{{brand}} durum] {{status}}: {{incident_title}}',
        heading: 'Olay güncellemesi',
        body: p(
          '{{brand}} hizmetlerini etkileyen bir sorunla ilgili yeni bir güncelleme var.',
          '> **Olay:** {{incident_title}}\n> **Durum:** {{status}}\n> **Tarih:** {{date}}\n> **Süre:** {{duration}}',
          'Anlık güncellemeleri her zaman durum sayfamızdan takip edebilirsiniz.',
          'Bu e-postayı {{brand}} durum güncellemelerine abone olduğunuz için alıyorsunuz.',
        ),
        button_label: 'Durum sayfasını görüntüle',
      },
    },
  },
  {
    key: 'contact_reply', group: 'status', audience: 'customer', button: false,
    description: 'An admin’s reply to a message sent from the status-page contact form.',
    vars: ['name', 'reply', 'original_subject', 'original_message'],
    defaults: {
      en: {
        subject: 'Re: {{original_subject}}',
        heading: 'Reply to your message',
        body: p(
          'Hi {{name}},',
          '{{reply}}',
          '> **Your message:** {{original_subject}}\n> {{original_message}}',
          'Thank you for getting in touch with {{brand}}.',
        ),
      },
      ar: {
        subject: 'رد: {{original_subject}}',
        heading: 'رد على رسالتك',
        body: p(
          'مرحبًا {{name}}،',
          '{{reply}}',
          '> **رسالتك:** {{original_subject}}\n> {{original_message}}',
          'شكرًا لتواصلك مع {{brand}}.',
        ),
      },
      fr: {
        subject: 'Re : {{original_subject}}',
        heading: 'Réponse à votre message',
        body: p(
          'Bonjour {{name}},',
          '{{reply}}',
          '> **Votre message :** {{original_subject}}\n> {{original_message}}',
          'Merci d’avoir contacté {{brand}}.',
        ),
      },
      tr: {
        subject: 'Ynt: {{original_subject}}',
        heading: 'Mesajınıza yanıt',
        body: p(
          'Merhaba {{name}},',
          '{{reply}}',
          '> **Mesajınız:** {{original_subject}}\n> {{original_message}}',
          '{{brand}} ile iletişime geçtiğiniz için teşekkür ederiz.',
        ),
      },
    },
  },
  {
    key: 'contact_admin_alert', group: 'status', audience: 'admin', button: true,
    description: 'Alert to the platform support inbox (ADMIN_EMAIL) for a new status-page contact message.',
    vars: ['name', 'email', 'subject', 'message', 'url'],
    defaults: {
      en: {
        subject: 'New contact message: {{subject}}',
        heading: 'New message from the status page',
        body: p(
          '> **From:** {{name}} ({{email}})\n> **Subject:** {{subject}}',
          '{{message}}',
          'You can reply from the admin dashboard.',
        ),
        button_label: 'Open messages',
      },
      ar: {
        subject: 'رسالة تواصل جديدة: {{subject}}',
        heading: 'رسالة جديدة من صفحة الحالة',
        body: p(
          '> **من:** {{name}} ({{email}})\n> **الموضوع:** {{subject}}',
          '{{message}}',
          'يمكنك الرد من لوحة الإدارة.',
        ),
        button_label: 'فتح الرسائل',
      },
      fr: {
        subject: 'Nouveau message de contact : {{subject}}',
        heading: 'Nouveau message depuis la page de statut',
        body: p(
          '> **De :** {{name}} ({{email}})\n> **Objet :** {{subject}}',
          '{{message}}',
          'Vous pouvez répondre depuis le tableau de bord d’administration.',
        ),
        button_label: 'Ouvrir les messages',
      },
      tr: {
        subject: 'Yeni iletişim mesajı: {{subject}}',
        heading: 'Durum sayfasından yeni mesaj',
        body: p(
          '> **Gönderen:** {{name}} ({{email}})\n> **Konu:** {{subject}}',
          '{{message}}',
          'Yönetim panelinden yanıtlayabilirsiniz.',
        ),
        button_label: 'Mesajları aç',
      },
    },
  },
  {
    key: 'contact_reseller_alert', group: 'status', audience: 'customer', button: false,
    description: 'Sent to a reseller’s support address for a contact message written on the reseller’s own domain.',
    vars: ['name', 'email', 'subject', 'message'],
    defaults: {
      en: {
        subject: 'New message from {{name}}: {{subject}}',
        heading: 'New message from your website',
        body: p(
          '> **From:** {{name}} ({{email}})\n> **Subject:** {{subject}}',
          '{{message}}',
          'Somebody used the contact form on your own domain. Answer by writing to {{email}}.',
        ),
      },
      ar: {
        subject: 'رسالة جديدة من {{name}}: {{subject}}',
        heading: 'رسالة جديدة من موقعك',
        body: p(
          '> **من:** {{name}} ({{email}})\n> **الموضوع:** {{subject}}',
          '{{message}}',
          'كتبها زائر في نموذج التواصل على نطاقك الخاص. للرد عليه اكتب إلى {{email}}.',
        ),
      },
      fr: {
        subject: 'Nouveau message de {{name}} : {{subject}}',
        heading: 'Nouveau message depuis votre site',
        body: p(
          '> **De :** {{name}} ({{email}})\n> **Objet :** {{subject}}',
          '{{message}}',
          'Un visiteur a utilisé le formulaire de contact de votre propre domaine. Répondez-lui à l’adresse {{email}}.',
        ),
      },
      tr: {
        subject: '{{name}} adlı kişiden yeni mesaj: {{subject}}',
        heading: 'Web sitenizden yeni mesaj',
        body: p(
          '> **Gönderen:** {{name}} ({{email}})\n> **Konu:** {{subject}}',
          '{{message}}',
          'Bir ziyaretçi kendi alan adınızdaki iletişim formunu kullandı. Yanıtlamak için {{email}} adresine yazın.',
        ),
      },
    },
  },

  /* ── System ── */
  {
    key: 'smtp_test', group: 'system', audience: 'admin', button: false,
    description: 'Test email sent from Admin → Settings → Email (SMTP) to check the configuration.',
    vars: [],
    defaults: {
      en: {
        subject: '{{brand}} — SMTP test email',
        heading: 'Your email settings work',
        body: p(
          'This is a test email from {{brand}}.',
          'If you can read it, your SMTP configuration is set up correctly and the platform is able to deliver emails. No further action is needed.',
        ),
      },
      ar: {
        subject: '{{brand}} — رسالة اختبار SMTP',
        heading: 'إعدادات البريد تعمل بنجاح',
        body: p(
          'هذه رسالة اختبار من {{brand}}.',
          'إذا وصلتك هذه الرسالة، فإعدادات SMTP صحيحة والمنصة قادرة على إرسال رسائل البريد الإلكتروني. لا يلزم اتخاذ أي إجراء آخر.',
        ),
      },
      fr: {
        subject: '{{brand}} — e-mail de test SMTP',
        heading: 'Vos paramètres e-mail fonctionnent',
        body: p(
          'Ceci est un e-mail de test envoyé par {{brand}}.',
          'Si vous le lisez, votre configuration SMTP est correcte et la plateforme peut envoyer des e-mails. Aucune autre action n’est nécessaire.',
        ),
      },
      tr: {
        subject: '{{brand}} — SMTP test e-postası',
        heading: 'E-posta ayarlarınız çalışıyor',
        body: p(
          'Bu, {{brand}} tarafından gönderilen bir test e-postasıdır.',
          'Bu mesajı okuyabiliyorsanız SMTP yapılandırmanız doğru ve platform e-posta gönderebiliyor. Başka bir işlem yapmanıza gerek yok.',
        ),
      },
    },
  },
  /* ── CRM ── */
  {
    key: 'task_reminder', group: 'team', audience: 'customer', button: true,
    description: 'Reminder of a CRM task, sent to its assignee at the reminder time (CRM → My tasks).',
    vars: ['name', 'task_title', 'due', 'contact', 'url'],
    defaults: {
      en: {
        subject: 'Reminder: {{task_title}}',
        heading: 'Task reminder',
        body: p(
          'Hi {{name}},',
          'This is your reminder for the task **{{task_title}}**.',
          'Due: **{{due}}**\nCustomer: **{{contact}}**',
          'Open your tasks to mark it done or snooze it.',
        ),
        button_label: 'Open my tasks',
      },
      ar: {
        subject: 'تذكير: {{task_title}}',
        heading: 'تذكير بمهمة',
        body: p(
          'مرحبًا {{name}}،',
          'هذا تذكير بالمهمة **{{task_title}}**.',
          'موعد الاستحقاق: **{{due}}**\nالعميل: **{{contact}}**',
          'افتح مهامك لتحديدها كمنجزة أو لتأجيل التذكير.',
        ),
        button_label: 'فتح مهامي',
      },
      fr: {
        subject: 'Rappel : {{task_title}}',
        heading: 'Rappel de tâche',
        body: p(
          'Bonjour {{name}},',
          'Voici votre rappel pour la tâche **{{task_title}}**.',
          'Échéance : **{{due}}**\nClient : **{{contact}}**',
          'Ouvrez vos tâches pour la marquer comme terminée ou la reporter.',
        ),
        button_label: 'Ouvrir mes tâches',
      },
      tr: {
        subject: 'Hatırlatma: {{task_title}}',
        heading: 'Görev hatırlatması',
        body: p(
          'Merhaba {{name}},',
          '**{{task_title}}** görevi için hatırlatmanız.',
          'Son tarih: **{{due}}**\nMüşteri: **{{contact}}**',
          'Tamamlandı olarak işaretlemek veya ertelemek için görevlerinizi açın.',
        ),
        button_label: 'Görevlerimi aç',
      },
    },
  },
  {
    key: 'weekly_report', group: 'team', audience: 'customer', button: true,
    description: 'Weekly sales summary sent to the account owner / managers who opted in (CRM → Report settings).',
    vars: ['name', 'period', 'new_leads', 'deals_won', 'revenue', 'response_time', 'top_agent', 'issues', 'url'],
    defaults: {
      en: {
        subject: 'Your weekly report: {{period}}',
        heading: 'Your week at a glance',
        body: p(
          'Hi {{name}},',
          'Here is how {{period}} went:',
          '- New leads: **{{new_leads}}**\n- Deals won: **{{deals_won}}**\n- Revenue: **{{revenue}}**\n- Average first response: **{{response_time}}**\n- Top agent: **{{top_agent}}**',
          '**Needs attention**',
          '{{issues}}',
        ),
        button_label: 'Open sales reports',
      },
      ar: {
        subject: 'تقريرك الأسبوعي: {{period}}',
        heading: 'أسبوعك في لمحة',
        body: p(
          'مرحبًا {{name}}،',
          'هذا ملخص {{period}}:',
          '- عملاء محتملون جدد: **{{new_leads}}**\n- صفقات مربوحة: **{{deals_won}}**\n- الإيرادات: **{{revenue}}**\n- متوسط أول رد: **{{response_time}}**\n- أفضل موظف: **{{top_agent}}**',
          '**يحتاج إلى متابعة**',
          '{{issues}}',
        ),
        button_label: 'فتح تقارير المبيعات',
      },
      fr: {
        subject: 'Votre rapport hebdomadaire : {{period}}',
        heading: 'Votre semaine en un coup d’œil',
        body: p(
          'Bonjour {{name}},',
          'Voici le bilan de {{period}} :',
          '- Nouveaux prospects : **{{new_leads}}**\n- Affaires gagnées : **{{deals_won}}**\n- Chiffre d’affaires : **{{revenue}}**\n- Première réponse moyenne : **{{response_time}}**\n- Meilleur agent : **{{top_agent}}**',
          '**À surveiller**',
          '{{issues}}',
        ),
        button_label: 'Ouvrir les rapports de ventes',
      },
      tr: {
        subject: 'Haftalık raporunuz: {{period}}',
        heading: 'Haftanıza kısa bir bakış',
        body: p(
          'Merhaba {{name}},',
          '{{period}} özeti:',
          '- Yeni potansiyel müşteriler: **{{new_leads}}**\n- Kazanılan fırsatlar: **{{deals_won}}**\n- Gelir: **{{revenue}}**\n- Ortalama ilk yanıt: **{{response_time}}**\n- En iyi temsilci: **{{top_agent}}**',
          '**İlgilenilmesi gerekenler**',
          '{{issues}}',
        ),
        button_label: 'Satış raporlarını aç',
      },
    },
  },
  {
    key: 'crm_alert', group: 'team', audience: 'customer', button: true,
    description: 'CRM automation alert to one person: a "notify" action of an automation rule, a no-reply alert or its escalation (CRM → Automations, Assignment & alerts).',
    vars: ['name', 'alert_title', 'message', 'url'],
    defaults: {
      en: {
        subject: '{{alert_title}}',
        heading: '{{alert_title}}',
        body: p('Hi {{name}},', '{{message}}'),
        button_label: 'Open in WABEK',
      },
      ar: {
        subject: '{{alert_title}}',
        heading: '{{alert_title}}',
        body: p('مرحبًا {{name}}،', '{{message}}'),
        button_label: 'فتح في WABEK',
      },
      fr: {
        subject: '{{alert_title}}',
        heading: '{{alert_title}}',
        body: p('Bonjour {{name}},', '{{message}}'),
        button_label: 'Ouvrir dans WABEK',
      },
      tr: {
        subject: '{{alert_title}}',
        heading: '{{alert_title}}',
        body: p('Merhaba {{name}},', '{{message}}'),
        button_label: "WABEK'te aç",
      },
    },
  },

  /* ── Platform growth: full-plan trial (crm/platform-growth) ── */
  {
    key: 'trial_reminder', group: 'account', audience: 'customer', button: true,
    description: 'Reminder that the free full-plan trial ends soon (sent 4 days and 1 day before the end).',
    vars: ['name', 'plan', 'days_left', 'url'],
    defaults: {
      en: {
        subject: 'Your {{plan}} trial ends in {{days_left}} days',
        heading: 'Your trial ends soon',
        body: p(
          'Hi {{name}},',
          'Your free trial of the **{{plan}}** plan ends in **{{days_left}} days**.',
          'To keep every feature, choose a plan before the trial ends. If you do nothing, your account moves to the Free plan: nothing is deleted, but features outside Free are switched off and records above the Free limits become read-only.',
        ),
        button_label: 'Choose a plan',
      },
      ar: {
        subject: 'تنتهي تجربتك لخطة {{plan}} خلال {{days_left}} أيام',
        heading: 'تجربتك تنتهي قريبًا',
        body: p(
          'مرحبًا {{name}}،',
          'تنتهي تجربتك المجانية لخطة **{{plan}}** خلال **{{days_left}} أيام**.',
          'للاحتفاظ بكل الميزات، اختر خطة قبل انتهاء التجربة. إن لم تفعل شيئًا ينتقل حسابك إلى الخطة المجانية: لا يُحذف أي شيء، لكن الميزات غير المتاحة في الخطة المجانية تُعطَّل، وتصبح السجلات التي تتجاوز حدودها للقراءة فقط.',
        ),
        button_label: 'اختر خطة',
      },
      fr: {
        subject: 'Votre essai {{plan}} se termine dans {{days_left}} jours',
        heading: 'Votre essai se termine bientôt',
        body: p(
          'Bonjour {{name}},',
          'Votre essai gratuit du forfait **{{plan}}** se termine dans **{{days_left}} jours**.',
          'Pour garder toutes les fonctionnalités, choisissez un forfait avant la fin de l’essai. Sinon, votre compte passe au forfait Gratuit : rien n’est supprimé, mais les fonctionnalités hors forfait Gratuit sont désactivées et les éléments au-delà de ses limites passent en lecture seule.',
        ),
        button_label: 'Choisir un forfait',
      },
      tr: {
        subject: '{{plan}} denemeniz {{days_left}} gün içinde bitiyor',
        heading: 'Denemeniz yakında bitiyor',
        body: p(
          'Merhaba {{name}},',
          '**{{plan}}** planının ücretsiz denemesi **{{days_left}} gün** içinde bitiyor.',
          'Tüm özellikleri korumak için deneme bitmeden bir plan seçin. Hiçbir şey yapmazsanız hesabınız Ücretsiz plana geçer: hiçbir şey silinmez, ancak Ücretsiz plan dışındaki özellikler kapanır ve sınırların üzerindeki kayıtlar salt okunur olur.',
        ),
        button_label: 'Plan seçin',
      },
    },
  },
  {
    key: 'trial_ended', group: 'account', audience: 'customer', button: true,
    description: 'The free full-plan trial ended and the account moved to the Free plan.',
    vars: ['name', 'plan', 'url'],
    defaults: {
      en: {
        subject: 'Your {{plan}} trial has ended',
        heading: 'You are now on the Free plan',
        body: p(
          'Hi {{name}},',
          'Your free trial of the **{{plan}}** plan has ended and your account is now on the Free plan.',
          'Your data is safe — nothing was deleted. Features outside the Free plan are switched off and records above the Free limits are read-only until you upgrade.',
          'Upgrade at any time to pick up where you left off.',
        ),
        button_label: 'Upgrade my plan',
      },
      ar: {
        subject: 'انتهت تجربتك لخطة {{plan}}',
        heading: 'أنت الآن على الخطة المجانية',
        body: p(
          'مرحبًا {{name}}،',
          'انتهت تجربتك المجانية لخطة **{{plan}}** وانتقل حسابك إلى الخطة المجانية.',
          'بياناتك محفوظة ولم يُحذف أي شيء. الميزات غير المتاحة في الخطة المجانية معطّلة، والسجلات التي تتجاوز حدودها للقراءة فقط حتى ترقّي خطتك.',
          'رقِّ خطتك في أي وقت لتكمل من حيث توقفت.',
        ),
        button_label: 'ترقية خطتي',
      },
      fr: {
        subject: 'Votre essai {{plan}} est terminé',
        heading: 'Vous êtes maintenant sur le forfait Gratuit',
        body: p(
          'Bonjour {{name}},',
          'Votre essai gratuit du forfait **{{plan}}** est terminé et votre compte est passé au forfait Gratuit.',
          'Vos données sont en sécurité : rien n’a été supprimé. Les fonctionnalités hors forfait Gratuit sont désactivées et les éléments au-delà de ses limites sont en lecture seule jusqu’à votre passage à un forfait supérieur.',
          'Changez de forfait à tout moment pour reprendre là où vous en étiez.',
        ),
        button_label: 'Changer de forfait',
      },
      tr: {
        subject: '{{plan}} denemeniz sona erdi',
        heading: 'Artık Ücretsiz plandasınız',
        body: p(
          'Merhaba {{name}},',
          '**{{plan}}** planının ücretsiz denemesi sona erdi ve hesabınız Ücretsiz plana geçti.',
          'Verileriniz güvende, hiçbir şey silinmedi. Ücretsiz plan dışındaki özellikler kapalı ve sınırların üzerindeki kayıtlar, planınızı yükseltene kadar salt okunur.',
          'Kaldığınız yerden devam etmek için istediğiniz zaman planınızı yükseltin.',
        ),
        button_label: 'Planımı yükselt',
      },
    },
  },
  /* ── Billing: manual (support-activated) plans ── */
  {
    key: 'plan_expiry_reminder', group: 'account', audience: 'customer', button: true,
    description: 'Reminder that a plan activated by support (or a gift / admin plan) ends soon (sent 7 days and 1 day before the end).',
    vars: ['name', 'plan', 'days_left', 'date', 'url'],
    defaults: {
      en: {
        subject: 'Your {{plan}} plan ends on {{date}}',
        heading: 'Your plan ends soon',
        body: p(
          'Hi {{name}},',
          'Your **{{plan}}** plan ends in **{{days_left}} days** ({{date}}).',
          'To renew, reply to this email or open a support request: our team will tell you how to pay (bank transfer, InstaPay, Vodafone Cash or another local method) and extend your plan. You can also subscribe in the WABEK app on iPhone or Android.',
          'If the plan ends, your account moves to the Free plan: nothing is deleted.',
        ),
        button_label: 'Renew my plan',
      },
      ar: {
        subject: 'تنتهي باقة {{plan}} في {{date}}',
        heading: 'باقتك تنتهي قريبًا',
        body: p(
          'مرحبًا {{name}}،',
          'تنتهي باقة **{{plan}}** الخاصة بك خلال **{{days_left}} أيام** ({{date}}).',
          'للتجديد، رُدّ على هذه الرسالة أو افتح طلب دعم: سيخبرك فريقنا بطريقة الدفع (تحويل بنكي أو InstaPay أو فودافون كاش أو وسيلة محلية أخرى) ويمدّد باقتك. ويمكنك أيضًا الاشتراك من تطبيق WABEK على iPhone أو Android.',
          'إذا انتهت الباقة ينتقل حسابك إلى الخطة المجانية، ولا يُحذف أي شيء.',
        ),
        button_label: 'تجديد باقتي',
      },
      fr: {
        subject: 'Votre forfait {{plan}} se termine le {{date}}',
        heading: 'Votre forfait se termine bientôt',
        body: p(
          'Bonjour {{name}},',
          'Votre forfait **{{plan}}** se termine dans **{{days_left}} jours** ({{date}}).',
          'Pour le renouveler, répondez à cet e-mail ou ouvrez une demande d’assistance : notre équipe vous indiquera comment payer et prolongera votre forfait. Vous pouvez aussi vous abonner dans l’app WABEK sur iPhone ou Android.',
          'Si le forfait se termine, votre compte passe au forfait Gratuit : rien n’est supprimé.',
        ),
        button_label: 'Renouveler mon forfait',
      },
      tr: {
        subject: '{{plan}} planınız {{date}} tarihinde bitiyor',
        heading: 'Planınız yakında bitiyor',
        body: p(
          'Merhaba {{name}},',
          '**{{plan}}** planınız **{{days_left}} gün** içinde ({{date}}) bitiyor.',
          'Yenilemek için bu e-postayı yanıtlayın veya bir destek talebi açın: ekibimiz nasıl ödeyeceğinizi söyler ve planınızı uzatır. WABEK uygulamasından iPhone veya Android’de de abone olabilirsiniz.',
          'Plan biterse hesabınız Ücretsiz plana geçer: hiçbir şey silinmez.',
        ),
        button_label: 'Planımı yenile',
      },
    },
  },
]

export const EMAIL_TEMPLATES: Record<string, EmailTemplateDef> = Object.fromEntries(T.map(t => [t.key, t]))
export const EMAIL_TEMPLATE_KEYS = T.map(t => t.key)
export type EmailTemplateKey =
  | 'password_reset' | 'verification_code' | 'login_code' | 'welcome' | 'account_invite' | 'team_invite'
  | 'ticket_opened' | 'ticket_reply' | 'ticket_admin_alert'
  | 'incident_created' | 'incident_updated' | 'contact_reply' | 'contact_admin_alert' | 'contact_reseller_alert' | 'smtp_test'
  | 'task_reminder'
  | 'weekly_report'
  | 'crm_alert'
  | 'trial_reminder' | 'trial_ended'
  | 'plan_expiry_reminder'

/* ── Localised values for variables ───────────────────────────────────────── */

/** "10 minutes" / "10 دقائق" / "10 minutes" / "10 dakika" (Arabic number agreement included). */
export function formatEmailDuration(n: number, unit: 'minute' | 'hour' | 'day', lang: EmailLang): string {
  const v = Math.max(0, Math.round(n))
  if (lang === 'ar') {
    const f = {
      minute: ['دقيقة واحدة', 'دقيقتان', 'دقائق', 'دقيقة'],
      hour: ['ساعة واحدة', 'ساعتان', 'ساعات', 'ساعة'],
      day: ['يوم واحد', 'يومان', 'أيام', 'يومًا'],
    }[unit]
    if (v === 1) return f[0]
    if (v === 2) return f[1]
    if (v >= 3 && v <= 10) return `${v} ${f[2]}`
    return `${v} ${f[3]}`
  }
  if (lang === 'tr') return `${v} ${{ minute: 'dakika', hour: 'saat', day: 'gün' }[unit]}`
  if (lang === 'fr') {
    const w = { minute: 'minute', hour: 'heure', day: 'jour' }[unit]
    return `${v} ${w}${v > 1 ? 's' : ''}`
  }
  return `${v} ${unit}${v === 1 ? '' : 's'}`
}

const INCIDENT_STATUS: Record<string, Record<EmailLang, string>> = {
  investigating: { en: 'Investigating', ar: 'قيد التحقيق', fr: 'Analyse en cours', tr: 'İnceleniyor' },
  identified: { en: 'Identified', ar: 'تم تحديد السبب', fr: 'Cause identifiée', tr: 'Neden belirlendi' },
  monitoring: { en: 'Monitoring', ar: 'قيد المراقبة', fr: 'Surveillance', tr: 'İzleniyor' },
  resolved: { en: 'Resolved', ar: 'تم الحل', fr: 'Résolu', tr: 'Çözüldü' },
}
export function incidentStatusLabel(status: string, lang: EmailLang): string {
  return INCIDENT_STATUS[status]?.[lang] || status
}

/** Best guess for recipients without an account (e.g. status-page contacts). */
export function guessEmailLang(...texts: unknown[]): EmailLang {
  return texts.some(t => typeof t === 'string' && /[؀-ۿ]/.test(t)) ? 'ar' : 'en'
}

/** users.language for a known recipient ('en' when unknown or the column is missing). */
export async function getUserEmailLang(userId: string | null | undefined): Promise<EmailLang> {
  if (!userId) return 'en'
  try {
    const { data, error } = await supabaseAdmin().from('users').select('language').eq('id', userId).maybeSingle()
    if (error) return 'en'
    return normalizeEmailLang((data as { language?: string | null } | null)?.language)
  } catch {
    return 'en'
  }
}

/** users.language looked up by email (invitees, …); null when there is no such user. */
export async function getEmailLangByAddress(email: string | null | undefined): Promise<EmailLang | null> {
  if (!email) return null
  try {
    const { data, error } = await supabaseAdmin().from('users').select('language').eq('email', email.toLowerCase().trim()).maybeSingle()
    if (error || !data) return null
    return normalizeEmailLang((data as { language?: string | null }).language)
  } catch {
    return null
  }
}

/* ── Stored overrides (system_settings 'email_templates') ─────────────────── */

export const EMAIL_TEMPLATES_SETTING = 'email_templates'

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

export function cleanTemplateField(field: EmailTemplateField, v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  let s = v.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '')
  if (field !== 'body') s = s.replace(/\n+/g, ' ')
  s = s.trim().slice(0, EMAIL_FIELD_MAX[field])
  return s
}

/** Keeps only known templates / languages / string fields; drops empty and default-equal values. */
export function sanitizeOverrides(raw: unknown): EmailTemplateOverrides {
  const out: EmailTemplateOverrides = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, perLang] of Object.entries(raw as Record<string, unknown>)) {
    const def = EMAIL_TEMPLATES[key]
    if (!def || !perLang || typeof perLang !== 'object') continue
    for (const lang of EMAIL_LANGS) {
      const content = (perLang as Record<string, unknown>)[lang]
      if (!content || typeof content !== 'object') continue
      const clean: Partial<EmailTemplateContent> = {}
      for (const f of EMAIL_TEMPLATE_FIELDS) {
        const v = cleanTemplateField(f, (content as Record<string, unknown>)[f])
        if (v && v !== (def.defaults[lang][f] || '')) clean[f] = v
      }
      if (Object.keys(clean).length) (out[key] ||= {})[lang] = clean
    }
  }
  return out
}

function parseSettingValue(v: unknown): unknown {
  if (typeof v !== 'string') return v
  try { return JSON.parse(v) } catch { return null }
}

const CACHE_TTL = 30 * 1000
let cache: { at: number; overrides: EmailTemplateOverrides; brand: EmailBrand } | null = null

/** Overrides + brand, cached for 30s (call invalidateEmailSettingsCache() after writes). */
export async function loadEmailSettings(): Promise<{ overrides: EmailTemplateOverrides; brand: EmailBrand }> {
  if (cache && Date.now() - cache.at < CACHE_TTL) return cache
  try {
    const { data, error } = await supabaseAdmin().from('system_settings').select('key, value').in('key', [EMAIL_TEMPLATES_SETTING, 'brand_settings'])
    if (error) throw new Error(error.message)
    const map = Object.fromEntries((data || []).map(r => [r.key, parseSettingValue(r.value)]))
    const brandRaw = map.brand_settings
    cache = {
      at: Date.now(),
      overrides: sanitizeOverrides(map[EMAIL_TEMPLATES_SETTING]),
      brand: resolveEmailBrand(brandRaw && typeof brandRaw === 'object' ? brandRaw as Record<string, unknown> : null),
    }
    return cache
  } catch (e) {
    console.error('[email-templates] loading settings failed:', e instanceof Error ? e.message : e)
    // Defaults still render; retry on the next call.
    return { overrides: {}, brand: resolveEmailBrand(null) }
  }
}

export function invalidateEmailSettingsCache(): void {
  cache = null
}

/* ── Rendering ────────────────────────────────────────────────────────────── */

export type EmailVars = Record<string, string | number | null | undefined>

export interface RenderOptions {
  brand?: EmailBrand
  overrides?: EmailTemplateOverrides
  /** Unsaved content from the admin editor (wins over stored overrides). */
  draft?: Partial<EmailTemplateContent>
  /** Keep unknown {{tokens}} visible (preview) instead of removing them. */
  keepUnknown?: boolean
  /** Personal link that ends these emails; shown in the footer. */
  stopUrl?: string
}

/** Field value: draft → override(lang) → default(lang) → override(en) → default(en). */
export function resolveTemplateContent(key: string, lang: EmailLang, overrides: EmailTemplateOverrides = {}, draft?: Partial<EmailTemplateContent>): EmailTemplateContent {
  const def = EMAIL_TEMPLATES[key]
  const pick = (f: EmailTemplateField): string => {
    const cands = [
      draft ? cleanTemplateField(f, draft[f]) : undefined,
      overrides[key]?.[lang]?.[f],
      def.defaults[lang]?.[f],
      overrides[key]?.en?.[f],
      def.defaults.en[f],
    ]
    return cands.find(v => typeof v === 'string' && v.trim() !== '') || ''
  }
  return { subject: pick('subject'), heading: pick('heading'), body: pick('body'), button_label: pick('button_label') }
}

const VAR_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g
const SOLE_VAR_RE = /^\{\{\s*([a-zA-Z0-9_]+)\s*\}\}$/
const PH = (i: number) => `\u0001${i}\u0002`
const PH_RE = /\u0001(\d+)\u0002/g

interface Ctx {
  lang: EmailLang
  values: Record<string, string>
  keepUnknown: boolean
}

function varKind(name: string): EmailVarKind {
  return EMAIL_VARS[name]?.kind || 'plain'
}

function valueOf(ctx: Ctx, name: string): string | undefined {
  if (!(name in ctx.values)) return undefined
  const v = ctx.values[name]
  return varKind(name) === 'url' ? safeEmailUrl(v) : v
}

/**
 * Renders one line of body text. Returns null when the line has variables and
 * all of them are empty (so "Device: {{device}}" disappears without a device).
 */
function renderLine(line: string, ctx: Ctx, mode: 'html' | 'text'): string | null {
  const names: string[] = []
  let sawVar = false
  let allEmpty = true
  const withPh = line.replace(VAR_RE, (_m, name: string) => {
    sawVar = true
    const v = valueOf(ctx, name)
    if (v === undefined ? ctx.keepUnknown : v.trim() !== '') allEmpty = false
    names.push(name)
    return PH(names.length - 1)
  })
  if (sawVar && allEmpty) return null

  const resolve = (i: number): string => {
    const name = names[i]
    const v = valueOf(ctx, name)
    if (v === undefined) {
      if (!ctx.keepUnknown) return ''
      return mode === 'html' ? escapeHtml(`{{${name}}}`) : `{{${name}}}`
    }
    if (mode === 'text') return v
    const kind = varKind(name)
    if (kind === 'url') return v ? emailLink(v, escapeHtml(v)) : ''
    if (kind === 'code') return `<span dir="ltr" style="font-family:Menlo,Consolas,monospace;font-weight:700;letter-spacing:2px">${escapeHtml(v)}</span>`
    return escapeHtml(v).replace(/\n/g, '<br>')
  }

  // Links: [label](url) — url may be a literal or a single variable.
  const linkUrl = (rawUrl: string): string => {
    const m = /^\u0001(\d+)\u0002$/.exec(rawUrl)
    const u = m ? (valueOf(ctx, names[Number(m[1])]) || '') : rawUrl.replace(/&amp;/g, '&')
    return safeEmailUrl(u, true)
  }

  if (mode === 'text') {
    let s = withPh
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
        const u = linkUrl(url)
        const l = label.replace(PH_RE, (_x, i) => resolve(Number(i)))
        return u ? (l === u ? u : `${l} (${u.replace(/^mailto:/, '')})`) : l
      })
      .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    s = s.replace(PH_RE, (_x, i) => resolve(Number(i)))
    return s
  }

  let s = escapeHtml(withPh)
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const u = linkUrl(url)
    return u ? emailLink(u, label) : label
  })
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, (_m, inner: string) => emailStrong(inner))
  s = s.replace(PH_RE, (_x, i) => resolve(Number(i)))
  return s
}

function renderBody(body: string, ctx: Ctx): { html: string; text: string; blocks: string[] } {
  const html: string[] = []
  const text: string[] = []
  const blocks = body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim() !== '')
    if (!lines.length) continue

    // A variable alone in its block renders as a block of its kind.
    const sole = lines.length === 1 ? SOLE_VAR_RE.exec(lines[0].trim()) : null
    if (sole) {
      const name = sole[1]
      const kind = varKind(name)
      const v = valueOf(ctx, name)
      if (v === undefined && !ctx.keepUnknown) continue
      if (v !== undefined && !v.trim()) continue
      if (v !== undefined && kind === 'code') {
        html.push(emailCodeBox(v))
        text.push(`    ${v}`)
        continue
      }
      if (v !== undefined && kind === 'quote') {
        html.push(emailPanel(escapeHtml(v.trim()).replace(/\n/g, '<br>'), ctx.lang))
        text.push(v.trim())
        continue
      }
      if (v !== undefined && kind === 'text') {
        for (const para of v.trim().split(/\n[ \t]*\n+/)) {
          if (!para.trim()) continue
          html.push(emailParagraph(escapeHtml(para.trim()).replace(/\n/g, '<br>'), ctx.lang))
          text.push(para.trim())
        }
        continue
      }
    }

    const isPanel = lines.every(l => /^>/.test(l.trim()))
    const isList = !isPanel && lines.every(l => /^[-*•]\s+/.test(l.trim()))
    const strip = (l: string) => (isPanel ? l.trim().replace(/^>\s?/, '') : isList ? l.trim().replace(/^[-*•]\s+/, '') : l)

    const h: string[] = []
    const t: string[] = []
    for (const l of lines) {
      const hl = renderLine(strip(l), ctx, 'html')
      const tl = renderLine(strip(l), ctx, 'text')
      if (hl !== null) h.push(hl)
      if (tl !== null) t.push(tl)
    }
    if (!h.length) continue
    if (isPanel) { html.push(emailPanel(h.join('<br>'), ctx.lang)); text.push(t.join('\n')) }
    else if (isList) { html.push(emailList(h, ctx.lang)); text.push(t.map(x => `• ${x}`).join('\n')) }
    else { html.push(emailParagraph(h.join('<br>'), ctx.lang)); text.push(t.join('\n')) }
  }
  return { html: html.join('\n'), text: text.join('\n\n'), blocks: text }
}

function sampleValue(name: string, lang: EmailLang): string {
  const s = EMAIL_VARS[name]?.sample
  if (!s) return ''
  return typeof s === 'string' ? s : (s[lang] || s.en)
}

/** Sample variables for previews / test sends. */
export function sampleEmailVars(key: string, lang: EmailLang): Record<string, string> {
  const def = EMAIL_TEMPLATES[key]
  const out: Record<string, string> = {}
  for (const n of def?.vars || []) out[n] = sampleValue(n, lang)
  if (key === 'team_invite' || key === 'account_invite') out.expires_in = formatEmailDuration(7, 'day', lang)
  if (def?.vars.includes('url')) {
    const paths: Record<string, string> = {
      password_reset: '/auth/reset-password?token=example',
      account_invite: '/auth/reset-password?token=example&invite=1',
      team_invite: '/auth/team-invite?token=example',
      ticket_opened: '/dashboard/support', ticket_reply: '/dashboard/support',
      ticket_admin_alert: '/admin/support', contact_admin_alert: '/admin/service-status',
      incident_created: '/status', incident_updated: '/status', welcome: '/dashboard',
    }
    out.url = `${site()}${paths[key] || ''}`
  }
  return out
}

/** Synchronous render with explicit brand/overrides (no DB access). */
export function renderEmailSync(key: string, rawLang: unknown, vars: EmailVars = {}, opts: RenderOptions = {}): RenderedEmail {
  const def = EMAIL_TEMPLATES[key]
  if (!def) throw new Error(`Unknown email template: ${key}`)
  const lang = normalizeEmailLang(rawLang)
  const baseBrand = opts.brand || resolveEmailBrand(null)
  // {{brand}} may be overridden by the caller (legacy helpers); the layout keeps it in sync.
  const brandName = typeof vars.brand === 'string' && vars.brand.trim() ? vars.brand.trim().slice(0, 80) : baseBrand.name
  const brand: EmailBrand = { ...baseBrand, name: brandName }

  const values: Record<string, string> = {
    brand: brand.name,
    site_url: brand.siteUrl,
    support_email: brand.supportEmail,
  }
  for (const [k, v] of Object.entries(vars)) {
    if (k === 'brand') continue
    values[k] = v === null || v === undefined ? '' : String(v)
  }
  for (const n of def.vars) if (!(n in values)) values[n] = ''

  const ctx: Ctx = { lang, values, keepUnknown: !!opts.keepUnknown }
  const content = resolveTemplateContent(key, lang, opts.overrides, opts.draft)

  const oneLine = (s: string) => (renderLine(s, ctx, 'text') || '').replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  const subject = (oneLine(content.subject) || brand.name).slice(0, 250)
  const heading = content.heading ? oneLine(content.heading) : ''
  const body = renderBody(content.body, ctx)
  const label = content.button_label ? oneLine(content.button_label) : ''
  const url = def.button ? safeEmailUrl(values.url) : ''
  const button = def.button && label && url ? { label, url } : null

  // Inbox preview: the first block that isn't a greeting line.
  const preheader = (body.blocks.find((b, i) => !(i === 0 && /[,،:]$/.test(b.trim()) && b.length < 60)) || heading || subject)
    .replace(/\s+/g, ' ').trim()

  const html = emailLayout({ lang, brand, title: subject, preheader, heading, bodyHtml: body.html, button, stopUrl: opts.stopUrl })
  const text = [
    heading,
    body.text,
    button ? `${button.label}: ${button.url}` : '',
    emailTextFooter(lang, brand, opts.stopUrl),
  ].filter(Boolean).join('\n\n')

  return { subject, html, text }
}

/** Renders a template with the stored admin overrides and brand settings. */
export async function renderEmail(key: EmailTemplateKey | string, lang: unknown, vars: EmailVars = {}, opts: Omit<RenderOptions, 'brand' | 'overrides'> = {}): Promise<RenderedEmail> {
  const { overrides, brand } = await loadEmailSettings()
  return renderEmailSync(key, lang, vars, { ...opts, brand, overrides })
}

/** Render + send. Returns false when SMTP is missing or sending fails. */
export async function sendTemplatedEmail(opts: { to: string; key: EmailTemplateKey; lang?: unknown; vars?: EmailVars }): Promise<boolean> {
  if (!opts.to) return false
  const r = await renderEmail(opts.key, opts.lang, opts.vars)
  return sendEmail({ to: opts.to, subject: r.subject, html: r.html, text: r.text })
}
