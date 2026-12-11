-- 292: Platform growth — in-app academy + reseller certification (roadmap #127).
-- Additive, idempotent. Text fields are jsonb { en, ar, fr, tr } (missing
-- languages fall back to English in the app).
--
-- academy_courses        courses (published / certification / audience)
-- academy_lessons        rich-text lessons with an optional video embed and images
-- academy_questions      the course quiz (single or multiple choice)
-- academy_progress       per person (owner or team member) and course
-- academy_attempts       every quiz attempt
-- academy_certificates   issued to resellers who pass every certification course;
--                        public verification at /academy/verify/<serial>
--
-- Seed (first run only): one short "Getting started with WABEK" course that
-- describes the product's real sections; admins edit it in /admin/academy.

CREATE TABLE IF NOT EXISTS public.academy_courses (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text        NOT NULL,
  title             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  summary           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  cover_url         text,
  level             text        NOT NULL DEFAULT 'beginner' CHECK (level IN ('beginner', 'intermediate', 'advanced')),
  audience          text        NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'resellers')),
  is_certification  boolean     NOT NULL DEFAULT false,
  pass_pct          integer     NOT NULL DEFAULT 80 CHECK (pass_pct BETWEEN 1 AND 100),
  is_published      boolean     NOT NULL DEFAULT false,
  sort_order        integer     NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_courses_slug_key ON public.academy_courses (lower(slug));
CREATE INDEX IF NOT EXISTS academy_courses_published_idx ON public.academy_courses (is_published, sort_order);

CREATE TABLE IF NOT EXISTS public.academy_lessons (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid        NOT NULL REFERENCES public.academy_courses(id) ON DELETE CASCADE,
  sort_order    integer     NOT NULL DEFAULT 0,
  title         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  body          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  video_url     text,
  image_urls    text[]      NOT NULL DEFAULT '{}',
  duration_min  integer     NOT NULL DEFAULT 5 CHECK (duration_min BETWEEN 0 AND 600),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS academy_lessons_course_idx ON public.academy_lessons (course_id, sort_order);

CREATE TABLE IF NOT EXISTS public.academy_questions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid        NOT NULL REFERENCES public.academy_courses(id) ON DELETE CASCADE,
  sort_order    integer     NOT NULL DEFAULT 0,
  prompt        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  options       jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- [{ id, text: { en, ar, fr, tr } }]
  correct       text[]      NOT NULL DEFAULT '{}',          -- option ids
  explanation   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS academy_questions_course_idx ON public.academy_questions (course_id, sort_order);

CREATE TABLE IF NOT EXISTS public.academy_progress (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- the learner (owner or team member)
  account_id           uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,   -- the account owner
  course_id            uuid        NOT NULL REFERENCES public.academy_courses(id) ON DELETE CASCADE,
  completed_lessons    uuid[]      NOT NULL DEFAULT '{}',
  best_score_pct       integer     NOT NULL DEFAULT 0,
  attempts             integer     NOT NULL DEFAULT 0,
  passed_at            timestamptz,
  started_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_progress_user_course_key ON public.academy_progress (user_id, course_id);
CREATE INDEX IF NOT EXISTS academy_progress_account_idx ON public.academy_progress (account_id);
CREATE INDEX IF NOT EXISTS academy_progress_course_idx ON public.academy_progress (course_id);

CREATE TABLE IF NOT EXISTS public.academy_attempts (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  course_id   uuid        NOT NULL REFERENCES public.academy_courses(id) ON DELETE CASCADE,
  score_pct   integer     NOT NULL,
  passed      boolean     NOT NULL,
  answers     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS academy_attempts_user_idx ON public.academy_attempts (user_id, course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS academy_attempts_course_idx ON public.academy_attempts (course_id);

CREATE TABLE IF NOT EXISTS public.academy_certificates (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  serial        text        NOT NULL,
  holder_name   text        NOT NULL,
  company       text,
  course_ids    uuid[]      NOT NULL DEFAULT '{}',
  issued_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  revoked_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_certificates_serial_key ON public.academy_certificates (upper(serial));
-- One valid certificate per reseller.
CREATE UNIQUE INDEX IF NOT EXISTS academy_certificates_user_live_key ON public.academy_certificates (user_id) WHERE revoked_at IS NULL;

ALTER TABLE public.academy_courses      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_lessons      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_questions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_progress     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_attempts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academy_certificates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.academy_courses, public.academy_lessons, public.academy_questions,
  public.academy_progress, public.academy_attempts, public.academy_certificates FROM anon, authenticated;
GRANT ALL ON TABLE public.academy_courses, public.academy_lessons, public.academy_questions,
  public.academy_progress, public.academy_attempts, public.academy_certificates TO service_role;

-- ── Seed: "Getting started with WABEK" (first run only) ─────────────────────
DO $$
DECLARE cid uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.system_settings WHERE key = 'academy_seeded') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.academy_courses WHERE lower(slug) = 'getting-started') THEN
    INSERT INTO public.system_settings (key, value) VALUES ('academy_seeded', 'true') ON CONFLICT (key) DO NOTHING;
    RETURN;
  END IF;

  INSERT INTO public.academy_courses (slug, title, summary, level, audience, is_certification, pass_pct, is_published, sort_order)
  VALUES ('getting-started',
    $j${"en":"Getting started with WABEK","ar":"البدء مع WABEK","fr":"Bien démarrer avec WABEK","tr":"WABEK ile başlarken"}$j$::jsonb,
    $j${"en":"Connect a WhatsApp number, answer customers from the shared inbox, organise contacts, send a campaign and let a chatbot or the AI assistant reply for you.","ar":"اربط رقم واتساب، ورُدّ على العملاء من صندوق الوارد المشترك، ونظّم جهات الاتصال، وأرسل حملة، ودع روبوت المحادثة أو المساعد الذكي يرد عنك.","fr":"Connectez un numéro WhatsApp, répondez aux clients depuis la boîte de réception partagée, organisez vos contacts, envoyez une campagne et laissez un chatbot ou l’assistant IA répondre pour vous.","tr":"Bir WhatsApp numarası bağlayın, müşterilere ortak gelen kutusundan yanıt verin, kişilerinizi düzenleyin, bir kampanya gönderin ve sohbet botunun ya da yapay zekâ asistanının sizin yerinize yanıt vermesini sağlayın."}$j$::jsonb,
    'beginner', 'all', false, 75, true, 0)
  RETURNING id INTO cid;

  INSERT INTO public.academy_lessons (course_id, sort_order, duration_min, title, body) VALUES
  (cid, 1, 4,
    $j${"en":"Connect your WhatsApp number","ar":"اربط رقم واتساب الخاص بك","fr":"Connectez votre numéro WhatsApp","tr":"WhatsApp numaranızı bağlayın"}$j$::jsonb,
    $j${"en":"Everything in WABEK starts with a connected number. Open **Integrations → WhatsApp numbers** and add a number.\n\nThere are two ways to connect:\n- **WhatsApp Business API (Meta Cloud API)** — the official API, for template messages and larger volumes.\n- **WhatsApp Web** — scan a QR code with the WhatsApp app on your phone.\n\nHow many numbers you can connect depends on your plan. Once a number shows as connected, messages sent to it arrive in your inbox.","ar":"كل شيء في WABEK يبدأ برقم متصل. افتح **التكاملات ← أرقام واتساب** وأضف رقمًا.\n\nهناك طريقتان للربط:\n- **واجهة واتساب للأعمال (Meta Cloud API)** — الواجهة الرسمية، لرسائل القوالب والأحجام الكبيرة.\n- **واتساب ويب** — امسح رمز QR بتطبيق واتساب على هاتفك.\n\nعدد الأرقام التي يمكنك ربطها يعتمد على خطتك. عندما يظهر الرقم متصلًا، تصل الرسائل المرسلة إليه إلى صندوق الوارد.","fr":"Tout commence dans WABEK par un numéro connecté. Ouvrez **Intégrations → Numéros WhatsApp** et ajoutez un numéro.\n\nDeux façons de connecter :\n- **API WhatsApp Business (Meta Cloud API)** — l’API officielle, pour les messages modèles et les gros volumes.\n- **WhatsApp Web** — scannez un QR code avec l’application WhatsApp de votre téléphone.\n\nLe nombre de numéros dépend de votre forfait. Une fois le numéro connecté, les messages qu’il reçoit arrivent dans votre boîte de réception.","tr":"WABEK’te her şey bağlı bir numarayla başlar. **Entegrasyonlar → WhatsApp numaraları** bölümünü açın ve bir numara ekleyin.\n\nİki bağlantı yolu vardır:\n- **WhatsApp Business API (Meta Cloud API)** — şablon mesajlar ve yüksek hacim için resmi API.\n- **WhatsApp Web** — telefonunuzdaki WhatsApp uygulamasıyla bir QR kodu okutun.\n\nBağlayabileceğiniz numara sayısı planınıza bağlıdır. Numara bağlı göründüğünde, ona gelen mesajlar gelen kutunuza düşer."}$j$::jsonb),
  (cid, 2, 4,
    $j${"en":"Answer customers from the shared inbox","ar":"رُدّ على العملاء من صندوق الوارد المشترك","fr":"Répondez depuis la boîte de réception partagée","tr":"Ortak gelen kutusundan yanıt verin"}$j$::jsonb,
    $j${"en":"The **Inbox** collects the conversations of all your connected numbers in one place.\n\n- **Assign** a conversation to a teammate so everyone knows who is answering.\n- Add **labels** and internal **notes** that the customer never sees.\n- Save frequent answers as **quick replies** and insert them in one click.\n\nInvite your team from **Settings → Team** and choose what each person can see and change.","ar":"يجمع **صندوق الوارد** محادثات جميع أرقامك المتصلة في مكان واحد.\n\n- **أسند** المحادثة إلى زميل ليعرف الجميع من يرد.\n- أضف **تصنيفات** و**ملاحظات** داخلية لا يراها العميل.\n- احفظ الإجابات المتكررة كـ**ردود سريعة** وأدرجها بنقرة واحدة.\n\nادعُ فريقك من **الإعدادات ← الفريق** وحدد ما يمكن لكل شخص رؤيته وتعديله.","fr":"La **boîte de réception** regroupe les conversations de tous vos numéros connectés.\n\n- **Attribuez** une conversation à un collègue pour que chacun sache qui répond.\n- Ajoutez des **étiquettes** et des **notes** internes que le client ne voit jamais.\n- Enregistrez les réponses fréquentes en **réponses rapides** et insérez-les en un clic.\n\nInvitez votre équipe depuis **Paramètres → Équipe** et choisissez ce que chacun peut voir et modifier.","tr":"**Gelen kutusu**, bağlı tüm numaralarınızın konuşmalarını tek yerde toplar.\n\n- Herkes kimin yanıtladığını bilsin diye konuşmayı bir ekip arkadaşına **atayın**.\n- Müşterinin asla görmediği **etiketler** ve dahili **notlar** ekleyin.\n- Sık verdiğiniz yanıtları **hızlı yanıt** olarak kaydedin ve tek tıkla ekleyin.\n\nEkibinizi **Ayarlar → Ekip** bölümünden davet edin ve her kişinin neyi görüp değiştirebileceğini seçin."}$j$::jsonb),
  (cid, 3, 5,
    $j${"en":"Contacts, segments and campaigns","ar":"جهات الاتصال والشرائح والحملات","fr":"Contacts, segments et campagnes","tr":"Kişiler, segmentler ve kampanyalar"}$j$::jsonb,
    $j${"en":"Import your customers into **Contacts** (or let them arrive from conversations), then group them with **segments** — for example by tag or by last activity.\n\nA **campaign** sends one message to a list or segment. You can personalise it with the contact's name, send it now or schedule it, and follow delivery and read rates in the campaign report.\n\nOnly message people who agreed to hear from you: contacts who reply with an opt-out word stop receiving campaigns.","ar":"استورد عملاءك إلى **جهات الاتصال** (أو دعهم يصلون من المحادثات)، ثم جمّعهم في **شرائح** — مثلًا حسب الوسم أو آخر نشاط.\n\nترسل **الحملة** رسالة واحدة إلى قائمة أو شريحة. يمكنك تخصيصها باسم جهة الاتصال، وإرسالها الآن أو جدولتها، ومتابعة نسب التسليم والقراءة في تقرير الحملة.\n\nراسل فقط من وافق على تلقي رسائلك: جهات الاتصال التي ترد بكلمة إلغاء الاشتراك تتوقف عن تلقي الحملات.","fr":"Importez vos clients dans **Contacts** (ou laissez-les arriver depuis les conversations), puis regroupez-les en **segments** — par exemple par étiquette ou par dernière activité.\n\nUne **campagne** envoie un message à une liste ou un segment. Vous pouvez la personnaliser avec le nom du contact, l’envoyer tout de suite ou la programmer, et suivre les taux de remise et de lecture dans son rapport.\n\nN’écrivez qu’aux personnes qui l’ont accepté : un contact qui répond par un mot de désinscription ne reçoit plus de campagnes.","tr":"Müşterilerinizi **Kişiler** bölümüne aktarın (ya da konuşmalardan gelmelerini bekleyin), ardından onları **segmentlerle** gruplayın — örneğin etikete veya son etkinliğe göre.\n\nBir **kampanya**, bir listeye veya segmente tek bir mesaj gönderir. Mesajı kişinin adıyla kişiselleştirebilir, hemen gönderebilir ya da zamanlayabilir, teslim ve okunma oranlarını kampanya raporunda izleyebilirsiniz.\n\nYalnızca izin veren kişilere yazın: abonelikten çıkma kelimesiyle yanıt veren kişiler artık kampanya almaz."}$j$::jsonb),
  (cid, 4, 5,
    $j${"en":"Let a chatbot or the AI assistant reply","ar":"دع روبوت المحادثة أو المساعد الذكي يرد","fr":"Laissez un chatbot ou l’assistant IA répondre","tr":"Yanıtları sohbet botuna veya yapay zekâ asistanına bırakın"}$j$::jsonb,
    $j${"en":"Under **Automation & AI** you can build a **chatbot** with keyword triggers and menus, and **flows** that react to events.\n\nThe **AI assistant** answers customer questions automatically from the information you give it. On the WhatsApp Business API, free-form replies are only possible within **24 hours** of the customer's last message; after that, a template message is needed.\n\nCheck which automation features your plan includes under **Settings → Billing & plan**.","ar":"من قسم **الأتمتة والذكاء الاصطناعي** يمكنك بناء **روبوت محادثة** بمحفزات الكلمات المفتاحية والقوائم، و**مسارات** تتفاعل مع الأحداث.\n\nيجيب **المساعد الذكي** على أسئلة العملاء تلقائيًا من المعلومات التي تزوده بها. على واجهة واتساب للأعمال، لا يمكن إرسال ردود حرة إلا خلال **24 ساعة** من آخر رسالة للعميل؛ بعدها يلزم استخدام رسالة قالب.\n\nتحقق من ميزات الأتمتة المتاحة في خطتك من **الإعدادات ← الفوترة والباقة**.","fr":"Dans **Automatisation et IA**, créez un **chatbot** avec des déclencheurs par mot-clé et des menus, et des **flux** qui réagissent aux événements.\n\nL’**assistant IA** répond automatiquement aux questions des clients à partir des informations que vous lui fournissez. Avec l’API WhatsApp Business, une réponse libre n’est possible que dans les **24 heures** suivant le dernier message du client ; ensuite, il faut un message modèle.\n\nVérifiez les fonctions d’automatisation de votre forfait dans **Paramètres → Facturation et forfait**.","tr":"**Otomasyon ve Yapay Zekâ** bölümünde anahtar kelime tetikleyicileri ve menülerle bir **sohbet botu**, olaylara tepki veren **akışlar** oluşturabilirsiniz.\n\n**Yapay zekâ asistanı**, verdiğiniz bilgilere dayanarak müşteri sorularını otomatik yanıtlar. WhatsApp Business API’de serbest yanıt yalnızca müşterinin son mesajından sonraki **24 saat** içinde gönderilebilir; sonrasında şablon mesaj gerekir.\n\nPlanınızdaki otomasyon özelliklerini **Ayarlar → Faturalandırma ve plan** bölümünden kontrol edin."}$j$::jsonb);

  INSERT INTO public.academy_questions (course_id, sort_order, prompt, options, correct) VALUES
  (cid, 1,
    $j${"en":"Where do you connect a new WhatsApp number?","ar":"أين تربط رقم واتساب جديدًا؟","fr":"Où connectez-vous un nouveau numéro WhatsApp ?","tr":"Yeni bir WhatsApp numarasını nereden bağlarsınız?"}$j$::jsonb,
    $j$[{"id":"a","text":{"en":"Integrations → WhatsApp numbers","ar":"التكاملات ← أرقام واتساب","fr":"Intégrations → Numéros WhatsApp","tr":"Entegrasyonlar → WhatsApp numaraları"}},{"id":"b","text":{"en":"Contacts → Segments","ar":"جهات الاتصال ← الشرائح","fr":"Contacts → Segments","tr":"Kişiler → Segmentler"}},{"id":"c","text":{"en":"Campaigns","ar":"الحملات","fr":"Campagnes","tr":"Kampanyalar"}}]$j$::jsonb,
    ARRAY['a']),
  (cid, 2,
    $j${"en":"Which inbox tools does the customer never see?","ar":"أي أدوات صندوق الوارد لا يراها العميل أبدًا؟","fr":"Quels outils de la boîte de réception le client ne voit-il jamais ?","tr":"Müşteri gelen kutusundaki hangi araçları asla görmez?"}$j$::jsonb,
    $j$[{"id":"a","text":{"en":"Internal notes","ar":"الملاحظات الداخلية","fr":"Les notes internes","tr":"Dahili notlar"}},{"id":"b","text":{"en":"Labels","ar":"التصنيفات","fr":"Les étiquettes","tr":"Etiketler"}},{"id":"c","text":{"en":"Quick replies you send","ar":"الردود السريعة التي ترسلها","fr":"Les réponses rapides envoyées","tr":"Gönderdiğiniz hızlı yanıtlar"}}]$j$::jsonb,
    ARRAY['a','b']),
  (cid, 3,
    $j${"en":"What happens when a contact replies with an opt-out word?","ar":"ماذا يحدث عندما ترد جهة اتصال بكلمة إلغاء الاشتراك؟","fr":"Que se passe-t-il quand un contact répond par un mot de désinscription ?","tr":"Bir kişi abonelikten çıkma kelimesiyle yanıt verdiğinde ne olur?"}$j$::jsonb,
    $j$[{"id":"a","text":{"en":"They stop receiving campaigns","ar":"تتوقف عن تلقي الحملات","fr":"Il ne reçoit plus de campagnes","tr":"Artık kampanya almaz"}},{"id":"b","text":{"en":"Their contact is deleted","ar":"تُحذف جهة الاتصال","fr":"Le contact est supprimé","tr":"Kişi silinir"}},{"id":"c","text":{"en":"Nothing changes","ar":"لا يتغير شيء","fr":"Rien ne change","tr":"Hiçbir şey değişmez"}}]$j$::jsonb,
    ARRAY['a']),
  (cid, 4,
    $j${"en":"On the WhatsApp Business API, when can you send a free-form reply?","ar":"على واجهة واتساب للأعمال، متى يمكنك إرسال رد حر؟","fr":"Avec l’API WhatsApp Business, quand pouvez-vous envoyer une réponse libre ?","tr":"WhatsApp Business API’de serbest yanıtı ne zaman gönderebilirsiniz?"}$j$::jsonb,
    $j$[{"id":"a","text":{"en":"Within 24 hours of the customer's last message","ar":"خلال 24 ساعة من آخر رسالة للعميل","fr":"Dans les 24 heures suivant le dernier message du client","tr":"Müşterinin son mesajından sonraki 24 saat içinde"}},{"id":"b","text":{"en":"At any time","ar":"في أي وقت","fr":"À tout moment","tr":"Her zaman"}},{"id":"c","text":{"en":"Only on weekends","ar":"في عطلة نهاية الأسبوع فقط","fr":"Uniquement le week-end","tr":"Yalnızca hafta sonları"}}]$j$::jsonb,
    ARRAY['a']);

  INSERT INTO public.system_settings (key, value) VALUES ('academy_seeded', 'true') ON CONFLICT (key) DO NOTHING;
END $$;
