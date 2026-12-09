// Translated blog post content: full translations of the English articles in lib/blog-posts.ts.
// AR = Arabic, FR = French, TR = Turkish. Titles and excerpts live in locales/public/blog.ts.
// Keep "WABEK" literal (the blog page swaps it for the white-label brand; "WABEK WhatsApp" is the
// WHMCS module's real name and is left as is). In Arabic, LTR-only snippets (keyword lists, file
// paths) carry dir="ltr" so they are not reordered inside the RTL text.

export const blogTranslations: Record<string, Record<string, string>> = {

  // ── POST 1: WhatsApp Automation Guide ──────────────────────────────
  'whatsapp-automation-guide-2026': {
    ar: `
<p>تجاوز عدد مستخدمي واتساب النشطين 3 مليارات مستخدم في 2026، ما يجعله أقوى قناة منفردة للتواصل التجاري في العالم. ومع ذلك، لا تزال معظم الشركات ترد على الرسائل يدويًا، فتخسر ساعات كل يوم وتُحبط عملاء ينتظرون ردودًا فورية.</p>

<p>يغطي هذا الدليل كل ما تحتاج إلى معرفته عن أتمتة واتساب في 2026: ما هي، ولماذا تهم، وكيف تُعدّها خطوة بخطوة مع WABEK.</p>

<h2>ما هي أتمتة واتساب؟</h2>

<p>أتمتة واتساب تعني استخدام برنامج لإرسال رسائل واتساب واستقبالها والرد عليها تلقائيًا وفق قواعد تحددها أنت، دون تدخل بشري في كل رسالة. وتجمع أفضل منصات الأتمتة بين عدة طبقات:</p>

<ul>
  <li><strong>روبوتات المحادثة</strong> — مسارات محادثة آلية تنطلق عند كلمات مفتاحية أو اختيارات من قائمة</li>
  <li><strong>الرد التلقائي بالذكاء الاصطناعي</strong> — ردود يولّدها GPT-4 وتفهم اللغة الطبيعية والسياق</li>
  <li><strong>الحملات الجماعية</strong> — إرسال رسائل موجّهة إلى مئات أو آلاف جهات الاتصال</li>
  <li><strong>مسارات الأتمتة</strong> — تسلسلات تنطلق بناءً على تصرفات العملاء أو بعد مهلة زمنية</li>
  <li><strong>صندوق وارد الفريق</strong> — صندوق وارد مشترك يتيح لعدة موظفين التعامل مع المحادثات معًا</li>
</ul>

<h2>لماذا أتمتة واتساب في 2026؟</h2>

<p>الأرقام تتحدث عن نفسها:</p>

<ul>
  <li><strong>معدل فتح 98%</strong> — تُقرأ رسائل واتساب خلال 3 دقائق في المتوسط</li>
  <li><strong>معدل استجابة 45%</strong> — مقابل 6% للتسويق عبر البريد الإلكتروني</li>
  <li><strong>خفض التكاليف بنسبة 70%</strong> — في دعم العملاء عندما تتولى الأتمتة الأسئلة المتكررة</li>
  <li><strong>معدل تحويل أعلى بثلاثة أضعاف</strong> — مقارنةً بالبريد الإلكتروني في الرسائل الترويجية</li>
</ul>

<p>ومع انتشار الذكاء الاصطناعي على نطاق واسع في 2026، أصبح العملاء يتوقعون ردودًا فورية وذكية. والشركة التي تستغرق ساعات للرد على واتساب تخسر الصفقة لصالح شركة ترد خلال ثوانٍ.</p>

<h2>الركائز الأربع لأتمتة واتساب</h2>

<h3>1. مسارات روبوت المحادثة</h3>
<p>تتولى روبوتات المحادثة المحادثات المنظّمة التي يمكن توقعها. أنت من يحدد المسار: يرسل العميل كلمة «السعر» فيرد الروبوت بقائمة أسعارك. يختار الخيار 2 فيرسل الروبوت تفاصيل الباقة. يكتب «شراء» فيجمع الروبوت بياناته ويُبلغ فريقك.</p>

<p>من الاستخدامات المناسبة لروبوتات المحادثة: الأسئلة الشائعة، واستفسارات الأسعار، وحجز المواعيد، والاستعلام عن حالة الطلبات، وتأهيل العملاء المحتملين.</p>

<h3>2. الرد التلقائي بالذكاء الاصطناعي</h3>
<p>يتولى الذكاء الاصطناعي كل ما لا يستطيع روبوت المحادثة التعامل معه. فعندما يسأل عميل: «اشتريت الباقة الاحترافية الشهر الماضي لكنني لا أعرف كيف أضيف أعضاء فريقي»، لن تلتقط أي كلمة مفتاحية هذا السؤال. أما GPT-4، إذا زُوّد بتعليمات نظام مناسبة عن منتجك، فسيجيب عنه بدقة.</p>

<p>الذكاء الاصطناعي في 2026 ليس مجرد صيحة عابرة. فعند إعداده جيدًا بسياق عملك، يتعامل مع 70 إلى 80% من أسئلة الدعم بدقة تضاهي موظف دعم مدرَّبًا.</p>

<h3>3. الحملات الجماعية</h3>
<p>تتيح لك الحملات الوصول بشكل استباقي إلى قاعدة عملائك بالكامل بالإعلانات أو العروض أو التذكيرات أو التحديثات. والسر في التخصيص والتوقيت، فحملة واتساب المنفّذة جيدًا تتفوق على البريد الإلكتروني بعشرة أضعاف.</p>

<h3>4. مسارات الأتمتة</h3>
<p>هي تسلسلات تعتمد على الوقت أو على حدث مُحفِّز. أمثلة: إرسال رسالة متابعة بعد 24 ساعة من اطلاع العميل على صفحة الأسعار، أو وسم جهة اتصال بأنها «عميل محتمل ساخن» عندما تسأل عن باقات المؤسسات، أو إرسال تذكير بالتجديد قبل انتهاء الاشتراك بسبعة أيام.</p>

<h2>كيف تُعدّ أتمتة واتساب مع WABEK</h2>

<h3>الخطوة 1: أنشئ حسابك</h3>
<p>سجّل في waabek.com. ستحصل على وصول إلى المنصة كاملة فورًا، دون فترة انتظار.</p>

<h3>الخطوة 2: اربط رقم واتساب الخاص بك</h3>
<p>يدعم WABEK طريقتين للربط:</p>

<ul>
  <li><strong>واتساب ويب (رمز QR)</strong> — امسح رمز QR من لوحة تحكم WABEK، تمامًا كما تستخدم واتساب ويب. يعمل مع أي رقم واتساب لديك. يستغرق الإعداد دقيقتين، وهو الأفضل للبدء بسرعة.</li>
  <li><strong>WhatsApp Cloud API (الرسمية من Meta)</strong> — اربط رقمك عبر واجهة الأعمال الرسمية من Meta باستخدام زر «Connect with Meta». يتطلب حساب أعمال على فيسبوك، وتستغرق الموافقة يومًا إلى يومين. يوفّر حدودًا أعلى وموثوقية أفضل عند التوسع.</li>
</ul>

<h3>الخطوة 3: استورد جهات الاتصال</h3>
<p>ارفع جهات الاتصال الحالية عبر ملف CSV. يستورد WABEK الاسم ورقم الهاتف والوسوم وأي حقول مخصصة تحددها. ويمكنك أيضًا إضافة جهات الاتصال يدويًا أو تركها تشترك بنفسها عبر الحملات.</p>

<h3>الخطوة 4: ابنِ أول روبوت محادثة</h3>
<p>انتقل إلى لوحة التحكم ← روبوت المحادثة ← مسار جديد. حدّد الكلمات المفتاحية المُحفِّزة (مثل «مرحبا» و«أهلاً» و«ابدأ»)، وأضف رسالة ترحيب، ثم ابنِ شجرة المحادثة بعُقد السحب والإفلات. فعّل المسار عندما تكون جاهزًا.</p>

<h3>الخطوة 5: فعّل الرد التلقائي بالذكاء الاصطناعي</h3>
<p>انتقل إلى لوحة التحكم ← الرد الذكي. اختر رقم واتساب، واكتب تعليمات نظام تصف عملك (المنتجات والأسعار وسياسات الدعم)، واختر نموذج الذكاء الاصطناعي، ثم فعّله. استخدم مربع الاختبار المدمج للتحقق من الردود قبل التشغيل الفعلي.</p>

<h3>الخطوة 6: أنشئ أول حملة</h3>
<p>انتقل إلى لوحة التحكم ← الحملات ← حملة جديدة. اختر جمهورك (كل جهات الاتصال أو شريحة محددة)، واكتب رسالتك مع متغيرات التخصيص، ثم أرسلها فورًا أو جدولها في أنسب وقت.</p>

<h2>أخطاء شائعة يجب تجنبها</h2>

<ul>
  <li><strong>عدم الحصول على موافقة الاشتراك</strong> — احصل دائمًا على إذن صريح قبل مراسلة جهات الاتصال. فالرسائل غير المطلوبة تؤدي إلى بلاغات إزعاج وحظر الأرقام.</li>
  <li><strong>الإرسال بسرعة كبيرة</strong> — استخدم دائمًا فواصل زمنية بين الرسائل الجماعية. يضيفها WABEK تلقائيًا، لكن تأكد من أنها مفعّلة.</li>
  <li><strong>تعليمات نظام عامة للذكاء الاصطناعي</strong> — التعليمات المبهمة تُنتج إجابات مبهمة. اذكر منتجاتك وأسعارك وسياساتك بالتحديد.</li>
  <li><strong>غياب مسار للتصعيد</strong> — امنح العملاء دائمًا طريقة للوصول إلى موظف بشري. حدّد كلمات تصعيد مثل «موظف» أو «انسان» لتحويل المشكلات المعقدة إلى فريقك.</li>
  <li><strong>تجاهل التحليلات</strong> — راقب أسبوعيًا معدلات الفتح والاستجابة وإكمال مسارات روبوت المحادثة. حسّن أداءك بناءً على البيانات لا الافتراضات.</li>
</ul>

<h2>ابدأ اليوم</h2>

<p>الشركات الرابحة على واتساب في 2026 هي التي بدأت الأتمتة مبكرًا. وكل يوم تؤخره يعني محادثات ضائعة وعملاء محبطين ومنافسين يتقدمون. يجعل WABEK الإعداد سريعًا، إذ تُكمل معظم الشركات أتمتة أعمالها بالكامل خلال يوم واحد من التسجيل.</p>
`,

    fr: `
<p>WhatsApp a dépassé les 3 milliards d'utilisateurs actifs en 2026, ce qui en fait le canal de communication professionnelle le plus puissant de la planète. Pourtant, la plupart des entreprises répondent encore aux messages à la main : elles perdent des heures chaque jour et frustrent des clients qui attendent des réponses instantanées.</p>

<p>Ce guide couvre tout ce qu'il faut savoir sur l'automatisation WhatsApp en 2026 : ce que c'est, pourquoi c'est important et comment la mettre en place, étape par étape, avec WABEK.</p>

<h2>Qu'est-ce que l'automatisation WhatsApp ?</h2>

<p>L'automatisation WhatsApp consiste à utiliser un logiciel pour envoyer, recevoir et traiter automatiquement les messages WhatsApp selon des règles que vous définissez, sans intervention humaine pour chaque message. Les meilleures plateformes d'automatisation combinent plusieurs niveaux :</p>

<ul>
  <li><strong>Chatbots</strong> — des parcours de conversation automatisés, déclenchés par des mots-clés ou des choix dans un menu</li>
  <li><strong>Réponse automatique IA</strong> — des réponses générées par GPT-4 qui comprennent le langage naturel et le contexte</li>
  <li><strong>Campagnes en masse</strong> — l'envoi de messages ciblés à des centaines ou des milliers de contacts</li>
  <li><strong>Flux d'automatisation</strong> — des séquences déclenchées par les actions des clients ou après un délai</li>
  <li><strong>Boîte de réception d'équipe</strong> — une boîte partagée pour que plusieurs agents gèrent les conversations ensemble</li>
</ul>

<h2>Pourquoi automatiser WhatsApp en 2026 ?</h2>

<p>Les chiffres parlent d'eux-mêmes :</p>

<ul>
  <li><strong>Taux d'ouverture de 98 %</strong> — les messages WhatsApp sont lus en 3 minutes en moyenne</li>
  <li><strong>Taux de réponse de 45 %</strong> — contre 6 % pour l'e-mailing</li>
  <li><strong>70 % de coûts en moins</strong> — pour le support client lorsque l'automatisation traite les questions courantes</li>
  <li><strong>Conversion 3 fois plus élevée</strong> — par rapport à l'e-mail pour les messages promotionnels</li>
</ul>

<p>Avec la généralisation de l'IA en 2026, les clients attendent désormais des réponses instantanées et pertinentes. Une entreprise qui met des heures à répondre sur WhatsApp perd la vente au profit d'une autre qui répond en quelques secondes.</p>

<h2>Les quatre piliers de l'automatisation WhatsApp</h2>

<h3>1. Les parcours de chatbot</h3>
<p>Les chatbots gèrent les conversations structurées et prévisibles. C'est vous qui définissez le parcours : un client envoie « prix », le bot répond avec votre grille tarifaire. Il choisit l'option 2, le bot envoie le détail de l'offre. Il tape « acheter », le bot recueille ses informations et prévient votre équipe.</p>

<p>Les chatbots conviennent bien aux FAQ, aux demandes de tarifs, à la prise de rendez-vous, au suivi de commande et à la qualification des prospects.</p>

<h3>2. La réponse automatique IA</h3>
<p>L'IA prend en charge tout ce que le chatbot ne sait pas traiter. Quand un client écrit « J'ai acheté l'offre Pro le mois dernier mais je n'arrive pas à ajouter les membres de mon équipe », aucun mot-clé ne captera cette demande. En revanche, GPT-4, doté d'un prompt système adapté décrivant votre produit, y répondra avec précision.</p>

<p>En 2026, l'IA n'a rien d'un gadget. Correctement configurée avec le contexte de votre entreprise, elle traite 70 à 80 % des questions de support avec une précision comparable à celle d'un agent humain formé.</p>

<h3>3. Les campagnes en masse</h3>
<p>Les campagnes vous permettent de toucher de manière proactive l'ensemble de votre clientèle avec des annonces, des promotions, des rappels ou des mises à jour. La clé, c'est la personnalisation et le bon timing : une campagne WhatsApp bien menée est 10 fois plus performante que l'e-mail.</p>

<h3>4. Les flux d'automatisation</h3>
<p>Ce sont des séquences déclenchées par un délai ou un événement. Exemples : envoyer un message de relance 24 heures après qu'un client a consulté votre page de tarifs, étiqueter un contact comme « prospect chaud » lorsqu'il pose des questions sur les offres entreprise, ou envoyer un rappel de renouvellement 7 jours avant l'expiration d'un abonnement.</p>

<h2>Mettre en place l'automatisation WhatsApp avec WABEK</h2>

<h3>Étape 1 : créez votre compte</h3>
<p>Inscrivez-vous sur waabek.com. Vous avez immédiatement accès à toute la plateforme, sans délai d'attente.</p>

<h3>Étape 2 : connectez votre numéro WhatsApp</h3>
<p>WABEK propose deux méthodes de connexion :</p>

<ul>
  <li><strong>WhatsApp Web (code QR)</strong> — scannez un code QR depuis le tableau de bord WABEK, exactement comme avec WhatsApp Web. Fonctionne avec n'importe quel numéro WhatsApp existant. La configuration prend 2 minutes. Idéal pour démarrer rapidement.</li>
  <li><strong>WhatsApp Cloud API (officielle Meta)</strong> — connectez-vous à l'API Business officielle de Meta via le bouton « Connect with Meta ». Nécessite un compte Facebook Business. L'approbation prend 1 à 2 jours. Offre des limites plus élevées et une meilleure fiabilité à grande échelle.</li>
</ul>

<h3>Étape 3 : importez vos contacts</h3>
<p>Importez vos contacts existants au format CSV. WABEK importe le nom, le numéro de téléphone, les étiquettes et tous les champs personnalisés que vous définissez. Vous pouvez aussi ajouter des contacts manuellement ou les laisser s'inscrire via vos campagnes.</p>

<h3>Étape 4 : créez votre premier chatbot</h3>
<p>Allez dans Tableau de bord → Chatbot → Nouveau flux. Définissez les mots-clés déclencheurs (comme « bonjour », « salut », « démarrer »), ajoutez un message de bienvenue et construisez l'arbre de conversation avec des nœuds en glisser-déposer. Activez le flux quand vous êtes prêt.</p>

<h3>Étape 5 : activez la réponse automatique IA</h3>
<p>Allez dans Tableau de bord → Réponse IA. Sélectionnez votre instance WhatsApp, rédigez un prompt système qui décrit votre activité (produits, prix, règles de support), choisissez votre modèle d'IA et activez-la. Utilisez la zone de test intégrée pour vérifier les réponses avant la mise en service.</p>

<h3>Étape 6 : créez votre première campagne</h3>
<p>Allez dans Tableau de bord → Campagnes → Nouvelle campagne. Choisissez votre audience (tous les contacts ou un segment précis), rédigez votre message avec des variables de personnalisation, puis envoyez-le immédiatement ou programmez-le au meilleur moment.</p>

<h2>Erreurs courantes à éviter</h2>

<ul>
  <li><strong>Ne pas recueillir le consentement (opt-in)</strong> — obtenez toujours une autorisation explicite avant d'écrire à vos contacts. Les messages non sollicités entraînent des signalements pour spam et des blocages de numéro.</li>
  <li><strong>Envoyer trop vite</strong> — prévoyez toujours des délais entre les messages en masse. WABEK les ajoute automatiquement, mais vérifiez qu'ils sont activés.</li>
  <li><strong>Des prompts système trop génériques</strong> — un prompt vague produit des réponses vagues. Précisez vos produits, vos prix et vos règles.</li>
  <li><strong>Aucune escalade possible</strong> — offrez toujours au client un moyen de joindre un humain. Définissez des mots-clés d'escalade comme « agent » ou « humain » pour transférer les demandes complexes à votre équipe.</li>
  <li><strong>Ignorer les statistiques</strong> — suivez chaque semaine vos taux d'ouverture, de réponse et de complétion des chatbots. Optimisez à partir des données, pas d'hypothèses.</li>
</ul>

<h2>Lancez-vous dès aujourd'hui</h2>

<p>Les entreprises qui gagnent sur WhatsApp en 2026 sont celles qui ont automatisé tôt. Chaque jour de retard, ce sont des conversations perdues, des clients frustrés et des concurrents qui prennent de l'avance. WABEK rend la mise en place rapide : la plupart des entreprises sont entièrement automatisées dans la journée qui suit leur inscription.</p>
`,

    tr: `
<p>WhatsApp, 2026'da 3 milyarı aşan aktif kullanıcısıyla dünyadaki en güçlü iş iletişimi kanalı haline geldi. Yine de çoğu işletme mesajlara hâlâ elle yanıt veriyor; her gün saatler kaybediyor ve anında yanıt bekleyen müşterilerini hayal kırıklığına uğratıyor.</p>

<p>Bu rehber, 2026'da WhatsApp otomasyonu hakkında bilmeniz gereken her şeyi ele alıyor: ne olduğunu, neden önemli olduğunu ve WABEK ile adım adım nasıl kurulacağını.</p>

<h2>WhatsApp Otomasyonu Nedir?</h2>

<p>WhatsApp otomasyonu, belirlediğiniz kurallara göre WhatsApp mesajlarını otomatik olarak gönderen, alan ve yanıtlayan bir yazılım kullanmak demektir; her mesaj için bir insanın devreye girmesi gerekmez. En iyi otomasyon platformları birkaç katmanı bir araya getirir:</p>

<ul>
  <li><strong>Sohbet botları</strong> — anahtar kelimelerle veya menü seçimleriyle tetiklenen otomatik konuşma akışları</li>
  <li><strong>Yapay zekâ otomatik yanıtı</strong> — doğal dili ve bağlamı anlayan, GPT-4 destekli yanıtlar</li>
  <li><strong>Toplu kampanyalar</strong> — yüzlerce ya da binlerce kişiye hedefli mesaj gönderimi</li>
  <li><strong>Otomasyon akışları</strong> — müşteri davranışlarına veya zaman gecikmelerine göre tetiklenen diziler</li>
  <li><strong>Ekip gelen kutusu</strong> — birden fazla temsilcinin konuşmaları birlikte yönetebildiği ortak gelen kutusu</li>
</ul>

<h2>Neden 2026'da WhatsApp Otomasyonu?</h2>

<p>Rakamlar kendini anlatıyor:</p>

<ul>
  <li><strong>%98 açılma oranı</strong> — WhatsApp mesajları ortalama 3 dakika içinde okunuyor</li>
  <li><strong>%45 yanıt oranı</strong> — e-posta pazarlamasında bu oran %6</li>
  <li><strong>%70 maliyet düşüşü</strong> — rutin soruları otomasyon üstlendiğinde müşteri desteğinde</li>
  <li><strong>3 kat daha yüksek dönüşüm</strong> — promosyon mesajlarında e-postaya kıyasla</li>
</ul>

<p>2026'da yapay zekânın yaygınlaşmasıyla müşteriler artık anında ve akıllı yanıtlar bekliyor. WhatsApp'ta yanıt vermesi saatler süren bir işletme, satışı saniyeler içinde yanıt veren rakibine kaptırıyor.</p>

<h2>WhatsApp Otomasyonunun Dört Temel Taşı</h2>

<h3>1. Sohbet Botu Akışları</h3>
<p>Sohbet botları öngörülebilir, yapılandırılmış konuşmaları yönetir. Akışı siz belirlersiniz: müşteri “fiyat” yazar, bot fiyat menünüzle yanıt verir. Müşteri 2 numaralı seçeneği seçer, bot paket ayrıntılarını gönderir. “Satın al” yazar, bot bilgilerini toplar ve ekibinizi bilgilendirir.</p>

<p>Sohbet botları için uygun kullanım alanları şunlardır: SSS, fiyat soruları, randevu planlama, sipariş durumu sorgulama ve potansiyel müşteri nitelendirme.</p>

<h3>2. Yapay Zekâ Otomatik Yanıtı</h3>
<p>Sohbet botunun karşılayamadığı her şeyi yapay zekâ üstlenir. Bir müşteri “Geçen ay Pro paketini aldım ama ekip üyelerimi nasıl ekleyeceğimi bulamıyorum” diye sorduğunda bunu hiçbir anahtar kelime yakalayamaz. Ancak ürününüzü anlatan uygun bir sistem istemiyle donatılmış GPT-4 bu soruyu doğru şekilde yanıtlar.</p>

<p>2026'da yapay zekâ bir gösteriş unsuru değil. İşletmenizin bağlamıyla doğru şekilde yapılandırıldığında destek sorularının %70-80'ini, eğitimli bir destek temsilcisine denk bir doğrulukla yanıtlıyor.</p>

<h3>3. Toplu Kampanyalar</h3>
<p>Kampanyalar; duyurular, promosyonlar, hatırlatmalar veya güncellemelerle tüm müşteri tabanınıza proaktif olarak ulaşmanızı sağlar. İşin sırrı kişiselleştirme ve zamanlamadır: iyi yürütülen bir WhatsApp kampanyası e-postadan 10 kat daha iyi sonuç verir.</p>

<h3>4. Otomasyon Akışları</h3>
<p>Bunlar zamana ya da bir tetikleyiciye dayalı dizilerdir. Örnekler: müşteri fiyatlandırma sayfanızı görüntüledikten 24 saat sonra takip mesajı göndermek, kurumsal paketleri soran bir kişiyi “sıcak müşteri adayı” olarak etiketlemek veya abonelik bitiminden 7 gün önce yenileme hatırlatması göndermek.</p>

<h2>WABEK ile WhatsApp Otomasyonu Nasıl Kurulur?</h2>

<h3>1. Adım: Hesabınızı Oluşturun</h3>
<p>waabek.com adresinden kaydolun. Platformun tamamına hemen erişirsiniz, bekleme süresi yoktur.</p>

<h3>2. Adım: WhatsApp Numaranızı Bağlayın</h3>
<p>WABEK iki bağlantı yöntemini destekler:</p>

<ul>
  <li><strong>WhatsApp Web (QR kod)</strong> — WhatsApp Web'i kullanır gibi WABEK panelindeki QR kodu taratın. Mevcut herhangi bir WhatsApp numarasıyla çalışır. Kurulum 2 dakika sürer. Hızlı başlamak için en iyisidir.</li>
  <li><strong>WhatsApp Cloud API (Meta resmî)</strong> — “Connect with Meta” düğmesiyle Meta'nın resmî iş API'si üzerinden bağlanın. Bir Facebook Business hesabı gerektirir. Onay 1-2 gün sürer. Ölçeklenirken daha yüksek limitler ve daha iyi güvenilirlik sunar.</li>
</ul>

<h3>3. Adım: Kişilerinizi İçe Aktarın</h3>
<p>Mevcut kişilerinizi CSV ile yükleyin. WABEK ad, telefon numarası, etiketler ve tanımladığınız tüm özel alanları içe aktarır. Kişileri elle de ekleyebilir veya kampanyalar aracılığıyla kendilerinin abone olmasını sağlayabilirsiniz.</p>

<h3>4. Adım: İlk Sohbet Botunuzu Oluşturun</h3>
<p>Kontrol Paneli → Sohbet botu → Yeni Akış yolunu izleyin. Tetikleyici anahtar kelimeleri belirleyin (“merhaba”, “selam”, “başla” gibi), bir karşılama mesajı ekleyin ve sürükle-bırak düğümleriyle konuşma ağacınızı kurun. Hazır olduğunuzda akışı etkinleştirin.</p>

<h3>5. Adım: Yapay Zekâ Otomatik Yanıtını Açın</h3>
<p>Kontrol Paneli → Yapay zekâ yanıtı bölümüne gidin. WhatsApp hesabınızı seçin, işletmenizi (ürünler, fiyatlar, destek politikaları) anlatan bir sistem istemi yazın, yapay zekâ modelinizi seçin ve özelliği açın. Yayına almadan önce yanıtları yerleşik test kutusuyla doğrulayın.</p>

<h3>6. Adım: İlk Kampanyanızı Oluşturun</h3>
<p>Kontrol Paneli → Kampanyalar → Yeni Kampanya yolunu izleyin. Hedef kitlenizi seçin (tüm kişiler veya belirli bir segment), mesajınızı kişiselleştirme değişkenleriyle yazın ve hemen gönderin ya da en uygun zamana planlayın.</p>

<h2>Kaçınılması Gereken Yaygın Hatalar</h2>

<ul>
  <li><strong>Abonelik onayı (opt-in) almamak</strong> — Kişilere mesaj göndermeden önce mutlaka açık izin alın. İstenmeyen mesajlar spam şikâyetlerine ve numara yasaklarına yol açar.</li>
  <li><strong>Çok hızlı göndermek</strong> — Toplu mesajlar arasında her zaman gecikme kullanın. WABEK bunları otomatik ekler, ancak etkin olduklarından emin olun.</li>
  <li><strong>Genel geçer yapay zekâ sistem istemleri</strong> — Belirsiz bir sistem istemi belirsiz yanıtlar üretir. Ürünlerinizi, fiyatlarınızı ve politikalarınızı açıkça yazın.</li>
  <li><strong>Yönlendirme yolu olmaması</strong> — Müşterilere her zaman bir insana ulaşma imkânı verin. Karmaşık konuları ekibinize aktarmak için “temsilci” veya “insan” gibi yönlendirme anahtar kelimeleri belirleyin.</li>
  <li><strong>Analitiği görmezden gelmek</strong> — Açılma, yanıt ve sohbet botu tamamlama oranlarınızı her hafta takip edin. Varsayımlara değil, verilere göre iyileştirin.</li>
</ul>

<h2>Bugün Başlayın</h2>

<p>2026'da WhatsApp'ta kazanan işletmeler, otomasyona erken geçenler. Ertelediğiniz her gün; kaybedilen konuşmalar, memnuniyetsiz müşteriler ve öne geçen rakipler demek. WABEK kurulumu hızlandırır: çoğu işletme kaydolduktan sonraki bir gün içinde tamamen otomatik hale gelir.</p>
`,
  },

  // ── POST 2: Chatbot Setup ──────────────────────────────────────────
  'whatsapp-chatbot-setup-2026': {
    ar: `
<p>كان بناء روبوت محادثة على واتساب يتطلب في السابق مطوّرًا وأسابيع من العمل وميزانية كبيرة. أما في 2026، فيمكنك بناء روبوت محادثة جاهز للاستخدام الفعلي في 10 دقائق باستخدام المحرّر المرئي في WABEK، دون برمجة ودون أي معرفة تقنية.</p>

<p>يرشدك هذا الدرس إلى بناء روبوت محادثة حقيقي من الصفر: روبوت لخدمة العملاء يرحّب بجهات الاتصال الجديدة، ويعرض قائمة خيارات، ويجمع بيانات العملاء المحتملين، ويحوّل الأسئلة المعقدة إلى موظف بشري.</p>

<h2>ما الذي ستبنيه</h2>

<p>بنهاية هذا الدرس سيكون لديك روبوت محادثة:</p>
<ul>
  <li>يرحّب بالعملاء تلقائيًا عندما يكتبون «مرحبا» أو «أهلاً»</li>
  <li>يعرض قائمة: الأسعار، الدعم الفني، ساعات العمل، التحدث إلى موظف</li>
  <li>يرسل المعلومات المناسبة بحسب اختيار العميل</li>
  <li>يجمع اسم العميل قبل تحويله إلى موظف</li>
  <li>يضع وسومًا على جهات الاتصال بحسب اهتماماتها</li>
</ul>

<h2>قبل أن تبدأ</h2>

<p>تأكد من توفر ما يلي:</p>
<ul>
  <li>حساب على WABEK (التسجيل مجاني عبر waabek.com)</li>
  <li>رقم واتساب واحد مرتبط على الأقل (عبر رمز QR أو Cloud API)</li>
</ul>

<h2>الخطوة 1: أنشئ مسارًا جديدًا</h2>

<p>انتقل إلى <strong>لوحة التحكم ← روبوت المحادثة ← مسار جديد</strong>. امنحه اسمًا وصفيًا مثل «مسار ترحيب العملاء». ستظهر لك مساحة العمل المرئية وفيها عقدة البداية (Start) موضوعة مسبقًا.</p>

<h2>الخطوة 2: حدّد الكلمات المفتاحية المُحفِّزة</h2>

<p>افتح إعدادات المسار وأضف الكلمات المفتاحية المُحفِّزة، وهي الكلمات التي تشغّل روبوت المحادثة عندما يرسلها العميل:</p>

<pre dir="ltr">hi, hello, hey, start, help, مرحبا, سلام, أهلاً, merhaba</pre>

<p>إضافة كلمات مفتاحية بعدة لغات تعني أن روبوت المحادثة سيعمل مع العملاء الدوليين دون أي إعداد إضافي.</p>

<p><strong>نصيحة احترافية:</strong> إذا تركت الكلمات المفتاحية فارغة، فسيعمل روبوت المحادثة مع كل رسالة. يفيدك ذلك إن أردت أن يكون أول رد على أي جهة اتصال جديدة، لكن تأكد من إعداد الرد التلقائي بالذكاء الاصطناعي أيضًا كخيار احتياطي.</p>

<h2>الخطوة 3: أضف رسالة الترحيب</h2>

<p>اسحب <strong>عقدة رسالة</strong> (Message) من الشريط الجانبي واربطها بعقدة البداية، ثم اكتب رسالة الترحيب:</p>

<blockquote>👋 أهلاً بك في دعم ACME! أنا هنا لمساعدتك على مدار الساعة.

كيف يمكنني مساعدتك اليوم؟ أرسل رقم الخيار الذي تريده من القائمة أدناه.</blockquote>

<p>اجعل رسائل الترحيب ودودة وقصيرة وواضحة، وتجنّب الكتل النصية الطويلة، فالعملاء يستخدمون الهاتف ولن يقرأوا فقرات مطوّلة.</p>

<h2>الخطوة 4: أضف عقدة أزرار</h2>

<p>اسحب <strong>عقدة أزرار</strong> (Buttons) واربطها بعد رسالة الترحيب، ثم أضف خيارات القائمة:</p>

<ul>
  <li>1. عرض الأسعار والباقات</li>
  <li>2. الدعم الفني</li>
  <li>3. ساعات العمل</li>
  <li>4. التحدث إلى موظف</li>
</ul>

<p>يمكن للعملاء الضغط على الأزرار أو كتابة الرقم، ويتعامل WABEK مع الطريقتين تلقائيًا.</p>

<h2>الخطوة 5: ابنِ فروع الردود</h2>

<p>لكل زر، أضف عقدة رسالة تحمل الرد المناسب:</p>

<p><strong>الفرع 1 — الأسعار:</strong></p>
<blockquote>💰 تبدأ باقاتنا من 9 دولارات شهريًا:

• باقة Starter: ‏9 دولارات شهريًا — رقم واحد، 1,000 رسالة
• باقة Pro: ‏29 دولارًا شهريًا — 3 أرقام، رسائل غير محدودة
• باقة Business: ‏99 دولارًا شهريًا — 10 أرقام، علامة بيضاء

زر waabek.com/pricing للاطلاع على التفاصيل كاملة، أو أرسل «عرض» لحجز مكالمة.</blockquote>

<p><strong>الفرع 2 — الدعم الفني:</strong></p>
<blockquote>🔧 للحصول على الدعم الفني، يُرجى وصف مشكلتك وسيرد عليك أحد أعضاء الفريق خلال ساعتين.

أو تصفّح الوثائق على waabek.com/docs لتجد إجابات فورية عن الأسئلة الشائعة.</blockquote>

<p><strong>الفرع 3 — ساعات العمل:</strong></p>
<blockquote>🕐 نحن متاحون:
من الإثنين إلى الجمعة: من 9 صباحًا حتى 6 مساءً بتوقيت UTC
السبت: من 10 صباحًا حتى 4 عصرًا بتوقيت UTC
الأحد: مغلق

خارج ساعات العمل؟ يمكن لمساعدنا الذكي مساعدتك فورًا.</blockquote>

<h2>الخطوة 6: اجمع بيانات العميل قبل تحويله إلى موظف</h2>

<p>في الفرع 4 (التحدث إلى موظف)، أضف <strong>عقدة سؤال</strong> (Question) قبل التحويل:</p>

<blockquote>قبل أن أوصلك بأحد الموظفين، ما اسمك؟</blockquote>

<p>اجعل اسم المتغير <code>customer_name</code>. سيحفظ ذلك إجابة العميل ويجعلها متاحة داخل المحادثة للموظف المسؤول.</p>

<p>أضف عقدة سؤال أخرى:</p>
<blockquote>شكرًا يا {{customer_name}}! ما سؤالك أو مشكلتك؟ سأنقلها إلى الفريق.</blockquote>

<p>احفظ الإجابة في متغير باسم <code>issue</code>.</p>

<h2>الخطوة 7: أضف عقدة إسناد</h2>

<p>اسحب <strong>عقدة إسناد</strong> (Assign) بعد الأسئلة. تحوّل هذه العقدة المحادثة إلى صندوق وارد فريقك، ويمكنها اختياريًا إسنادها إلى موظف محدد. ثم أضف عقدة رسالة أخيرة:</p>

<blockquote>✅ تم يا {{customer_name}}! سيرد عليك أحد أعضاء الفريق قريبًا. متوسط وقت الرد أقل من ساعتين.</blockquote>

<h2>الخطوة 8: أضف عُقد الوسوم</h2>

<p>اسحب <strong>عُقد الوسوم</strong> (Tag) إلى كل فرع لتصنيف جهات الاتصال تلقائيًا:</p>
<ul>
  <li>الفرع 1 ← الوسم: <code>interested-pricing</code></li>
  <li>الفرع 2 ← الوسم: <code>needs-support</code></li>
  <li>الفرع 4 ← الوسم: <code>agent-requested</code></li>
</ul>

<p>تسهّل هذه الوسوم لاحقًا تقسيم جهات الاتصال إلى شرائح لحملات موجّهة.</p>

<h2>الخطوة 9: اختبر روبوت المحادثة</h2>

<p>اضغط زر الاختبار 🧪 على بطاقة المسار. ستُفتح لوحة الاختبار: اكتب «مرحبا» وتحقق من كل رد. اختبر كل فرع بكتابة «1» و«2» و«3» و«4»، وتأكد من أن جميع الردود تُرسل بشكل صحيح وأن المتغيرات تُحفظ.</p>

<h2>الخطوة 10: انطلق</h2>

<p>بعد اكتمال الاختبار، بدّل حالة المسار إلى <strong>نشط</strong>. أصبح روبوت المحادثة الآن يعمل وسيرد على أي عميل يرسل إحدى الكلمات المفتاحية المُحفِّزة.</p>

<h2>نصائح متقدمة</h2>

<ul>
  <li><strong>استخدم عُقد التأخير</strong> بين الرسائل لمحاكاة الكتابة الطبيعية، فتأخير ثانية أو ثانيتين يجعل الروبوت أقرب إلى الطابع البشري</li>
  <li><strong>أضف عُقد الشروط</strong> لتوجيه العملاء بطرق مختلفة بحسب إجاباتهم السابقة، مثل التمييز بين العملاء الحاليين والعملاء المحتملين الجدد</li>
  <li><strong>ادمجه مع الذكاء الاصطناعي</strong> — دع روبوت المحادثة يتولى المسارات المنظّمة، وفعّل الرد التلقائي بالذكاء الاصطناعي للتعامل مع كل ما يقع خارج المسار</li>
  <li><strong>راقب وحسّن باستمرار</strong> — راجع تحليلات روبوت المحادثة أسبوعيًا، واعرف الفروع الأكثر استخدامًا لدى العملاء، وحسّنها بناءً على ذلك</li>
</ul>
`,

    fr: `
<p>Créer un chatbot WhatsApp nécessitait autrefois un développeur, des semaines de travail et un budget conséquent. En 2026, vous pouvez créer un chatbot prêt pour la production en 10 minutes avec l'éditeur visuel de WABEK, sans code ni connaissances techniques.</p>

<p>Ce tutoriel vous guide dans la création d'un vrai chatbot de A à Z : un bot de service client qui accueille les nouveaux contacts, propose un menu d'options, recueille les informations des prospects et transfère les questions complexes à un agent humain.</p>

<h2>Ce que vous allez créer</h2>

<p>À la fin de ce tutoriel, vous aurez un chatbot qui :</p>
<ul>
  <li>Accueille automatiquement les clients lorsqu'ils écrivent « hi » ou « hello »</li>
  <li>Propose un menu : tarifs, support, horaires, parler à un agent</li>
  <li>Envoie la bonne information selon le choix du client</li>
  <li>Recueille le nom du client avant de le transférer à un agent</li>
  <li>Étiquette les contacts selon leur centre d'intérêt</li>
</ul>

<h2>Avant de commencer</h2>

<p>Vérifiez que vous disposez :</p>
<ul>
  <li>D'un compte WABEK (inscription gratuite sur waabek.com)</li>
  <li>D'au moins une instance WhatsApp connectée (code QR ou Cloud API)</li>
</ul>

<h2>Étape 1 : créez un nouveau flux</h2>

<p>Allez dans <strong>Tableau de bord → Chatbot → Nouveau flux</strong>. Donnez-lui un nom explicite, par exemple « Flux d'accueil clients ». Le canevas visuel s'affiche, avec un nœud de départ (Start) déjà en place.</p>

<h2>Étape 2 : définissez vos mots-clés déclencheurs</h2>

<p>Ouvrez les paramètres du flux et ajoutez des mots-clés déclencheurs. Ce sont les mots qui activent votre chatbot lorsqu'un client les envoie :</p>

<pre>hi, hello, hey, start, help, مرحبا, سلام, أهلاً, merhaba</pre>

<p>Ajouter des mots-clés en plusieurs langues permet à votre chatbot de fonctionner avec une clientèle internationale, sans aucune configuration supplémentaire.</p>

<p><strong>Astuce :</strong> si vous laissez les mots-clés vides, le chatbot se déclenchera à chaque message. C'est utile si vous voulez qu'il soit la première réponse à tout nouveau contact, mais assurez-vous que la réponse automatique IA est également configurée comme solution de repli.</p>

<h2>Étape 3 : ajoutez votre message de bienvenue</h2>

<p>Faites glisser un <strong>nœud Message</strong> depuis la barre latérale et reliez-le au nœud de départ. Rédigez votre message de bienvenue :</p>

<blockquote>👋 Bienvenue au support ACME ! Je suis là pour vous aider 24h/24, 7j/7.

Comment puis-je vous aider aujourd'hui ? Répondez avec le numéro de votre choix ci-dessous.</blockquote>

<p>Vos messages de bienvenue doivent être chaleureux, courts et clairs. Évitez les pavés de texte : les clients sont sur mobile et ne liront pas de longs paragraphes.</p>

<h2>Étape 4 : ajoutez un nœud Boutons</h2>

<p>Faites glisser un <strong>nœud Boutons</strong> et reliez-le après le message de bienvenue. Ajoutez les options de votre menu :</p>

<ul>
  <li>1. Voir les tarifs et les offres</li>
  <li>2. Support technique</li>
  <li>3. Horaires d'ouverture</li>
  <li>4. Parler à un agent</li>
</ul>

<p>Les clients peuvent appuyer sur les boutons ou taper le numéro. WABEK gère automatiquement les deux modes de saisie.</p>

<h2>Étape 5 : construisez les branches de réponse</h2>

<p>Pour chaque bouton, ajoutez un nœud Message avec la réponse adaptée :</p>

<p><strong>Branche 1 — Tarifs :</strong></p>
<blockquote>💰 Nos offres démarrent à 9 $/mois :

• Starter : 9 $/mois — 1 numéro, 1 000 messages
• Pro : 29 $/mois — 3 numéros, messages illimités
• Business : 99 $/mois — 10 numéros, marque blanche

Rendez-vous sur waabek.com/pricing pour tous les détails, ou répondez « démo » pour planifier un appel.</blockquote>

<p><strong>Branche 2 — Support technique :</strong></p>
<blockquote>🔧 Pour le support technique, décrivez votre problème : un membre de l'équipe vous répondra sous 2 heures.

Vous pouvez aussi consulter notre documentation sur waabek.com/docs pour obtenir des réponses immédiates aux questions courantes.</blockquote>

<p><strong>Branche 3 — Horaires d'ouverture :</strong></p>
<blockquote>🕐 Nous sommes disponibles :
Du lundi au vendredi : 9 h – 18 h UTC
Samedi : 10 h – 16 h UTC
Dimanche : fermé

En dehors de ces horaires ? Notre assistant IA peut vous aider immédiatement.</blockquote>

<h2>Étape 6 : recueillez les informations avant le transfert à un agent</h2>

<p>Pour la branche 4 (Parler à un agent), ajoutez un <strong>nœud Question</strong> avant le transfert :</p>

<blockquote>Avant de vous mettre en relation avec un agent, quel est votre nom ?</blockquote>

<p>Nommez la variable <code>customer_name</code>. La réponse du client est ainsi enregistrée et mise à la disposition de votre agent dans la conversation.</p>

<p>Ajoutez un second nœud Question :</p>
<blockquote>Merci, {{customer_name}} ! Quelle est votre question ou votre problème ? Je transmets à l'équipe.</blockquote>

<p>Enregistrez la réponse dans une variable nommée <code>issue</code>.</p>

<h2>Étape 7 : ajoutez un nœud Attribution</h2>

<p>Faites glisser un <strong>nœud Attribution</strong> (Assign) après les questions. Il transfère la conversation vers la boîte de réception de votre équipe et peut, si vous le souhaitez, l'attribuer à un agent précis. Ajoutez un dernier nœud Message :</p>

<blockquote>✅ C'est noté, {{customer_name}} ! Un membre de l'équipe va vous répondre sous peu. Le délai de réponse moyen est inférieur à 2 heures.</blockquote>

<h2>Étape 8 : ajoutez des nœuds Étiquette</h2>

<p>Faites glisser des <strong>nœuds Étiquette</strong> (Tag) sur chaque branche pour classer automatiquement les contacts :</p>
<ul>
  <li>Branche 1 → étiquette : <code>interested-pricing</code></li>
  <li>Branche 2 → étiquette : <code>needs-support</code></li>
  <li>Branche 4 → étiquette : <code>agent-requested</code></li>
</ul>

<p>Ces étiquettes facilitent ensuite la segmentation des contacts pour des campagnes ciblées.</p>

<h2>Étape 9 : testez votre chatbot</h2>

<p>Cliquez sur le bouton de test 🧪 de la carte de votre flux. Le panneau de test s'ouvre : tapez « hi » et vérifiez chaque réponse. Testez toutes les branches en tapant « 1 », « 2 », « 3 » et « 4 ». Assurez-vous que toutes les réponses s'envoient correctement et que les variables sont bien enregistrées.</p>

<h2>Étape 10 : passez en production</h2>

<p>Une fois les tests terminés, basculez votre flux sur <strong>Actif</strong>. Le chatbot est en ligne et répondra à tout client qui envoie un mot-clé déclencheur.</p>

<h2>Conseils avancés</h2>

<ul>
  <li><strong>Utilisez des nœuds Délai</strong> entre les messages pour simuler une saisie naturelle : un délai de 1 à 2 secondes rend le bot plus humain</li>
  <li><strong>Ajoutez des nœuds Condition</strong> pour orienter les clients différemment selon leurs réponses précédentes, par exemple clients existants ou nouveaux prospects</li>
  <li><strong>Combinez avec l'IA</strong> — laissez le chatbot gérer les parcours structurés et activez la réponse automatique IA pour tout ce qui sort du parcours</li>
  <li><strong>Mesurez et améliorez</strong> — consultez chaque semaine les statistiques de votre chatbot. Repérez les branches les plus utilisées par vos clients et optimisez en conséquence</li>
</ul>
`,

    tr: `
<p>Bir WhatsApp sohbet botu oluşturmak eskiden bir geliştirici, haftalarca çalışma ve ciddi bir bütçe gerektiriyordu. 2026'da ise WABEK'in görsel oluşturucusuyla, kod yazmadan ve teknik bilgiye ihtiyaç duymadan, 10 dakikada kullanıma hazır bir sohbet botu kurabilirsiniz.</p>

<p>Bu eğitimde sıfırdan gerçek bir sohbet botu oluşturacaksınız: yeni kişileri karşılayan, bir seçenek menüsü sunan, potansiyel müşteri bilgilerini toplayan ve karmaşık soruları bir insan temsilciye aktaran bir müşteri destek botu.</p>

<h2>Ne Oluşturacaksınız?</h2>

<p>Bu eğitimin sonunda şunları yapan bir sohbet botunuz olacak:</p>
<ul>
  <li>Müşteriler “merhaba” veya “selam” yazdığında onları otomatik olarak karşılar</li>
  <li>Bir menü sunar: fiyatlar, destek, çalışma saatleri, temsilciyle görüşme</li>
  <li>Müşterinin seçimine göre doğru bilgiyi gönderir</li>
  <li>Temsilciye aktarmadan önce müşterinin adını alır</li>
  <li>Kişileri ilgi alanlarına göre etiketler</li>
</ul>

<h2>Başlamadan Önce</h2>

<p>Şunların hazır olduğundan emin olun:</p>
<ul>
  <li>Bir WABEK hesabı (waabek.com adresinden ücretsiz kayıt)</li>
  <li>Bağlı en az bir WhatsApp hesabı (QR kod veya Cloud API)</li>
</ul>

<h2>1. Adım: Yeni Bir Akış Oluşturun</h2>

<p><strong>Kontrol Paneli → Sohbet botu → Yeni Akış</strong> yolunu izleyin. Akışa “Müşteri Karşılama Akışı” gibi açıklayıcı bir ad verin. Başlangıç (Start) düğümünün hazır yerleştirildiği görsel tuvali göreceksiniz.</p>

<h2>2. Adım: Tetikleyici Anahtar Kelimeleri Belirleyin</h2>

<p>Akış ayarlarına tıklayın ve tetikleyici anahtar kelimeleri ekleyin. Bunlar, bir müşteri gönderdiğinde sohbet botunuzu çalıştıran kelimelerdir:</p>

<pre>hi, hello, hey, start, help, مرحبا, سلام, أهلاً, merhaba</pre>

<p>Birden fazla dilde anahtar kelime eklemek, sohbet botunuzun ek bir ayar gerekmeden uluslararası müşterilerle de çalışması demektir.</p>

<p><strong>Uzman ipucu:</strong> Anahtar kelimeleri boş bırakırsanız sohbet botu her mesajda tetiklenir. Botun her yeni kişiye ilk yanıtı vermesini istiyorsanız bu kullanışlıdır; ancak yedek olarak yapay zekâ otomatik yanıtının da yapılandırıldığından emin olun.</p>

<h2>3. Adım: Karşılama Mesajınızı Ekleyin</h2>

<p>Kenar çubuğundan bir <strong>Mesaj Düğümü</strong> sürükleyin ve Başlangıç düğümüne bağlayın. Karşılama mesajınızı yazın:</p>

<blockquote>👋 ACME Destek'e hoş geldiniz! 7/24 size yardımcı olmak için buradayım.

Bugün size nasıl yardımcı olabilirim? Aşağıdan seçtiğiniz seçeneğin numarasıyla yanıt verin.</blockquote>

<p>Karşılama mesajlarını sıcak, kısa ve net tutun. Uzun metin bloklarından kaçının; müşteriler mobil cihazdadır ve uzun paragrafları okumazlar.</p>

<h2>4. Adım: Bir Düğme Düğümü Ekleyin</h2>

<p>Bir <strong>Düğme Düğümü</strong> sürükleyin ve karşılama mesajının ardına bağlayın. Menü seçeneklerinizi ekleyin:</p>

<ul>
  <li>1. Fiyatları ve Paketleri Görüntüle</li>
  <li>2. Teknik Destek</li>
  <li>3. Çalışma Saatleri</li>
  <li>4. Bir Temsilciyle Görüş</li>
</ul>

<p>Müşteriler düğmelere dokunabilir ya da numarayı yazabilir. WABEK her iki giriş yöntemini de otomatik olarak işler.</p>

<h2>5. Adım: Yanıt Dallarını Oluşturun</h2>

<p>Her düğme için uygun yanıtı içeren bir Mesaj Düğümü ekleyin:</p>

<p><strong>1. Dal — Fiyatlar:</strong></p>
<blockquote>💰 Paketlerimiz aylık 9 $'dan başlıyor:

• Starter: aylık 9 $ — 1 numara, 1.000 mesaj
• Pro: aylık 29 $ — 3 numara, sınırsız mesaj
• Business: aylık 99 $ — 10 numara, beyaz etiket

Tüm ayrıntılar için waabek.com/pricing adresini ziyaret edin veya bir görüşme planlamak için “demo” yazın.</blockquote>

<p><strong>2. Dal — Teknik Destek:</strong></p>
<blockquote>🔧 Teknik destek için lütfen sorununuzu anlatın; bir ekip üyemiz 2 saat içinde yanıt verecektir.

Sık sorulan sorulara anında yanıt bulmak için waabek.com/docs adresindeki belgelerimize de göz atabilirsiniz.</blockquote>

<p><strong>3. Dal — Çalışma Saatleri:</strong></p>
<blockquote>🕐 Hizmet saatlerimiz:
Pazartesi – Cuma: 09.00 – 18.00 UTC
Cumartesi: 10.00 – 16.00 UTC
Pazar: Kapalı

Mesai saatleri dışında mısınız? Yapay zekâ asistanımız size hemen yardımcı olabilir.</blockquote>

<h2>6. Adım: Temsilciye Aktarmadan Önce Bilgi Toplayın</h2>

<p>4. Dal (Temsilciyle Görüş) için, aktarmadan önce bir <strong>Soru Düğümü</strong> ekleyin:</p>

<blockquote>Sizi bir temsilciye bağlamadan önce adınızı öğrenebilir miyim?</blockquote>

<p>Değişken adını <code>customer_name</code> olarak belirleyin. Böylece müşterinin yanıtı kaydedilir ve temsilciniz için konuşmada kullanılabilir hale gelir.</p>

<p>Bir Soru Düğümü daha ekleyin:</p>
<blockquote>Teşekkürler {{customer_name}}! Sorunuz veya yaşadığınız sorun nedir? Ekibe ileteceğim.</blockquote>

<p>Bunu <code>issue</code> adlı bir değişkene kaydedin.</p>

<h2>7. Adım: Bir Atama Düğümü Ekleyin</h2>

<p>Soruların ardına bir <strong>Atama Düğümü</strong> sürükleyin. Bu düğüm konuşmayı ekip gelen kutunuza yönlendirir ve isteğe bağlı olarak belirli bir temsilciye atar. Son olarak bir Mesaj Düğümü ekleyin:</p>

<blockquote>✅ Anlaşıldı {{customer_name}}! Bir ekip üyemiz kısa süre içinde size yanıt verecek. Ortalama yanıt süremiz 2 saatin altında.</blockquote>

<h2>8. Adım: Etiket Düğümleri Ekleyin</h2>

<p>Kişileri otomatik olarak sınıflandırmak için her dala <strong>Etiket Düğümleri</strong> sürükleyin:</p>
<ul>
  <li>1. Dal → etiket: <code>interested-pricing</code></li>
  <li>2. Dal → etiket: <code>needs-support</code></li>
  <li>4. Dal → etiket: <code>agent-requested</code></li>
</ul>

<p>Bu etiketler, daha sonra hedefli kampanyalar için kişileri segmentlere ayırmayı kolaylaştırır.</p>

<h2>9. Adım: Sohbet Botunuzu Test Edin</h2>

<p>Akış kartınızdaki 🧪 test düğmesine tıklayın. Test paneli açılır: “merhaba” yazın ve her yanıtı kontrol edin. “1”, “2”, “3”, “4” yazarak her dalı test edin. Tüm yanıtların doğru gönderildiğinden ve değişkenlerin kaydedildiğinden emin olun.</p>

<h2>10. Adım: Yayına Alın</h2>

<p>Testler tamamlandığında akışınızı <strong>Etkin</strong> konumuna getirin. Sohbet botu artık yayında ve tetikleyici anahtar kelimelerden birini gönderen her müşteriye yanıt verecek.</p>

<h2>İleri Düzey İpuçları</h2>

<ul>
  <li><strong>Gecikme Düğümleri kullanın</strong> — mesajlar arasında doğal yazmayı taklit etmek için; 1-2 saniyelik bir gecikme botu daha insani hissettirir</li>
  <li><strong>Koşul Düğümleri ekleyin</strong> — müşterileri önceki yanıtlarına göre farklı yönlere yönlendirmek için; örneğin mevcut müşteriler ve yeni potansiyel müşteriler</li>
  <li><strong>Yapay zekâyla birleştirin</strong> — Yapılandırılmış akışları sohbet botuna bırakın, akışın dışında kalan her şey için yapay zekâ otomatik yanıtını etkinleştirin</li>
  <li><strong>İzleyin ve geliştirin</strong> — Sohbet botu analitiğinizi her hafta kontrol edin. Müşterilerin en çok hangi dalları kullandığını görün ve buna göre iyileştirin</li>
</ul>
`,
  },

  // ── POST 3: AI Auto-Reply ──────────────────────────────────────────
  'ai-whatsapp-replies-2026': {
    ar: `
<p>في 2026، لم يعد دعم العملاء بالذكاء الاصطناعي ميزة تنافسية، بل أصبح توقعًا أساسيًا. فالعملاء يراسلون الشركات على واتساب وينتظرون ردًا ذكيًا ودقيقًا خلال ثوانٍ وفي أي ساعة. وتوظيف فريق دعم بشري يغطي الساعات الأربع والعشرين مكلف، وغالبًا ما يكون مستحيلًا على الشركات الصغيرة والمتوسطة.</p>

<p>يجعل الرد التلقائي بالذكاء الاصطناعي في WABEK، المدعوم بنماذج GPT من OpenAI، الدعمَ الذكي على واتساب على مدار الساعة في متناول أي نشاط تجاري، من رواد الأعمال المستقلين إلى المؤسسات الكبرى.</p>

<h2>كيف يعمل الرد التلقائي بالذكاء الاصطناعي</h2>

<p>يعمل النظام على طبقتين:</p>

<ol>
  <li><strong>طبقة روبوت المحادثة (أولًا)</strong> — عند وصول رسالة، يتحقق WABEK مما إذا كان أي مسار نشط لروبوت المحادثة يطابقها. فإذا كتب العميل «السعر» وكان لديك مسار تُحفّزه هذه الكلمة، يتولى روبوت المحادثة الرد.</li>
  <li><strong>طبقة الذكاء الاصطناعي (احتياطية)</strong> — إذا لم يطابق الرسالةَ أي مسار، يتولى الذكاء الاصطناعي الأمر. فيقرأ سجل المحادثة وتعليمات النظام ورسالة العميل، ثم يكتب ردًا يراعي السياق.</li>
</ol>

<p>تعني هذه البنية ذات الطبقتين أن الأسئلة المنظّمة تحصل على إجابات سريعة ومتسقة من روبوت المحادثة، بينما تحصل الأسئلة المفتوحة أو المعقدة على ردود ذكية من الذكاء الاصطناعي، فتجمع بين أفضل ما في الطريقتين.</p>

<h2>كتابة تعليمات نظام فعّالة</h2>

<p>تعليمات النظام (System Prompt) هي أهم جزء في إعداد الذكاء الاصطناعي. فهي تخبر GPT بهويته، وبما يقدمه نشاطك التجاري، وبالطريقة التي يتصرف بها. التعليمات المبهمة تُنتج إجابات مبهمة، والتعليمات المحددة تُنتج إجابات احترافية.</p>

<p>إليك قالبًا يمكنك تعديله بما يناسبك:</p>

<pre>أنت مساعد خدمة عملاء متعاون لدى [اسم الشركة]، وهي [صِف نشاطك التجاري].

== المنتجات والخدمات ==
[اذكر كل منتج أو خدمة مع الاسم والسعر ووصف في سطر واحد]

== الأسعار ==
[اذكر جميع فئات الأسعار بوضوح]

== السياسات ==
- الاسترداد: [سياسة الاسترداد لديك]
- الإلغاء: [سياسة الإلغاء لديك]
- ساعات الدعم: [ساعات العمل والمنطقة الزمنية]

== كيفية التعامل مع المواقف الشائعة ==
- مشكلات الفوترة: اطلب البريد الإلكتروني للحساب، ثم أخبره أن أحد أعضاء فريق الفوترة سيراجع الأمر خلال 24 ساعة
- المشكلات التقنية: اطلب منه وصف المشكلة ونوع باقته
- الشكاوى: أقرّ بانزعاجه، واعتذر بصدق، واعرض حلًا أو صعّد الأمر إلى أحد المديرين
- طلبات الترقية: اشرح مزايا الترقية وأرسل رابط الترقية

== النبرة والأسلوب ==
- كن دائمًا ودودًا ومتفهمًا ومهنيًا
- اجعل الردود أقل من 3 جمل ما لم يكن الشرح المفصّل ضروريًا تمامًا
- لا تختلق أي معلومة لا تملكها، وقل: «سأتحقق من ذلك وأعود إليك»
- رُدّ دائمًا باللغة نفسها التي يستخدمها العميل
- استخدم اسم العميل إذا كنت تعرفه</pre>

<p>كلما كانت تعليمات النظام أكثر تحديدًا كانت النتائج أفضل. اذكر الأسعار الفعلية والسياسات الفعلية وتعليمات واضحة للمواقف الشائعة.</p>

<h2>اختيار نموذج الذكاء الاصطناعي المناسب</h2>

<p>يدعم WABEK ثلاثة نماذج من OpenAI، لكل منها توازن مختلف بين التكلفة والأداء:</p>

<ul>
  <li><strong>GPT-3.5 Turbo</strong> — الأسرع والأقل تكلفة. يتعامل جيدًا مع أسئلة الدعم المعتادة، ويُنصح به لمعظم الشركات في البداية.</li>
  <li><strong>GPT-4o Mini</strong> — أذكى من 3.5 بتكلفة معتدلة. أفضل في الأسئلة المعقدة والمواقف الدقيقة ودعم اللغات المتعددة.</li>
  <li><strong>GPT-4o</strong> — النموذج الأكثر قدرة. الأفضل للأنشطة التي تهمها الجودة أكثر من التكلفة، مثل الخدمات القانونية والطبية والمالية.</li>
</ul>

<p>بالنسبة لمعظم الشركات الصغيرة والمتوسطة، يتعامل GPT-3.5 Turbo مع 90% من الأسئلة بشكل ممتاز. انتقل إلى GPT-4o Mini إذا لاحظت سوء فهم متكررًا أو ردودًا غير صحيحة.</p>

<h2>إعداد كلمات التصعيد</h2>

<p>كلمات التصعيد هي كلمات توقف الذكاء الاصطناعي وتنبّهك لتتولى المحادثة بنفسك. فعندما يكتب العميل أيًا منها، يتوقف الذكاء الاصطناعي عن الرد على جهة الاتصال هذه، ويصلك إشعار في لوحة التحكم.</p>

<p>الكلمات الافتراضية: <code dir="ltr">agent, human, انسان, موظف, بشري, real person</code></p>

<p>ينبغي أن تضيف كلمات خاصة بنشاطك. فإذا كنت تدير شركة استضافة مثلًا، فأضف <code>السيرفر متوقف، عاجل، اختراق، مخترق</code>، فهذه تدل على مشكلات عالية الأولوية تحتاج إلى تدخل بشري فوري.</p>

<p>عند تفعيل التصعيد:</p>
<ol>
  <li>يتوقف الذكاء الاصطناعي عن الرد على جهة الاتصال هذه بشكل دائم (حتى تعيد تفعيله)</li>
  <li>تُميَّز جهة الاتصال بأولوية عالية في صندوق الوارد</li>
  <li>يصلك إشعار في لوحة التحكم</li>
  <li>تظهر المحادثة في أعلى قائمة الدردشة المباشرة</li>
</ol>

<h2>سجل المحادثة والسياق</h2>

<p>لا يرد الذكاء الاصطناعي في WABEK على آخر رسالة بمعزل عن غيرها، بل يقرأ آخر 10 رسائل في المحادثة لفهم السياق. وهذا يعني أن:</p>

<ul>
  <li>الذكاء الاصطناعي يتذكر ما نوقش سابقًا في المحادثة نفسها</li>
  <li>أسئلة المتابعة تُجاب في سياقها («وماذا عن باقة المؤسسات؟»، فيعرف الذكاء الاصطناعي أنكما كنتما تتحدثان عن الأسعار)</li>
  <li>يمكن للذكاء الاصطناعي الإشارة إلى معلومات قدّمها العميل سابقًا («ذكرتَ أنك مشترك في الباقة الاحترافية...»)</li>
</ul>

<h2>إدارة استخدام الذكاء الاصطناعي</h2>

<p>تتضمن كل باقة رصيدًا شهريًا من ردود الذكاء الاصطناعي. يمكنك متابعة الاستخدام من <strong>لوحة التحكم ← الرد الذكي</strong>، حيث يعرض شريط الاستخدام استهلاك الشهر الحالي بمؤشرات لونية:</p>

<ul>
  <li>🟢 أخضر — أقل من 60% مستخدم</li>
  <li>🟡 أصفر — من 60 إلى 85% مستخدم، فكّر في الترقية</li>
  <li>🔴 أحمر — أكثر من 85% مستخدم، تقترب من الحد</li>
</ul>

<p>عند بلوغ الحد، يتوقف الذكاء الاصطناعي عن الرد ويصلك إشعار. ويُعاد ضبط العدّاد في اليوم الأول من كل شهر.</p>

<h2>التحكم في الذكاء الاصطناعي لكل جهة اتصال</h2>

<p>يمكنك تعطيل الذكاء الاصطناعي لجهات اتصال محددة: انتقل إلى جهات الاتصال، وابحث عن جهة الاتصال، ثم اضغط «تعطيل الذكاء الاصطناعي». يفيد ذلك مع كبار العملاء، أو المفاوضات الجارية، أو أي شخص طلب صراحةً التواصل مع البشر فقط.</p>

<h2>نتائج واقعية في 2026</h2>

<p>تشير الشركات التي تستخدم الرد التلقائي بالذكاء الاصطناعي في WABEK باستمرار إلى ما يلي:</p>

<ul>
  <li><strong>انخفاض بنسبة 68 إلى 73%</strong> في رسائل الدعم التي تتطلب ردًا بشريًا يدويًا</li>
  <li><strong>انخفاض وقت الرد من ساعات إلى ثوانٍ</strong>، حتى في الثانية صباحًا في عطلات نهاية الأسبوع</li>
  <li><strong>ارتفاع رضا العملاء</strong>، إذ تتفوق الردود الذكية الفورية على الردود البشرية البطيئة في استطلاعات العملاء</li>
  <li><strong>تفرّغ فريق الدعم للمشكلات المعقدة</strong>، فبينما يتولى الذكاء الاصطناعي الأسئلة المعتادة، يركز الموظفون على التفاعلات عالية القيمة</li>
</ul>

<h2>ابدأ الآن</h2>

<p>يستغرق الإعداد أقل من 5 دقائق. انتقل إلى لوحة التحكم ← الرد الذكي، واختر رقم واتساب، والصق تعليمات النظام، ثم فعّل الذكاء الاصطناعي. استخدم مربع الاختبار للتحقق من الردود قبل التشغيل الفعلي. ابدأ بنموذج GPT-3.5 Turbo وانتقل إلى نموذج أعلى عند الحاجة.</p>
`,

    fr: `
<p>En 2026, le support client par IA n'est plus un avantage concurrentiel : c'est une attente de base. Les clients écrivent aux entreprises sur WhatsApp et attendent une réponse pertinente et exacte en quelques secondes, à toute heure. Recruter une équipe de support humaine pour couvrir le 24h/24, 7j/7 coûte cher et s'avère souvent impossible pour les TPE et PME.</p>

<p>La réponse automatique IA de WABEK, propulsée par les modèles GPT d'OpenAI, rend un support WhatsApp intelligent 24h/24 accessible à toutes les entreprises, de l'entrepreneur indépendant au grand groupe.</p>

<h2>Comment fonctionne la réponse automatique IA</h2>

<p>Le système fonctionne en deux niveaux :</p>

<ol>
  <li><strong>Niveau chatbot (en premier)</strong> — à l'arrivée d'un message, WABEK vérifie si un flux de chatbot actif correspond. Si un client tape « prix » et que vous avez un flux déclenché par ce mot-clé, c'est le chatbot qui répond.</li>
  <li><strong>Niveau IA (en repli)</strong> — si aucun flux ne correspond, l'IA prend le relais. Elle lit l'historique de la conversation, votre prompt système et le message du client, puis génère une réponse adaptée au contexte.</li>
</ol>

<p>Grâce à cette architecture à deux niveaux, les questions structurées obtiennent des réponses rapides et cohérentes du chatbot, tandis que les questions ouvertes ou complexes reçoivent des réponses intelligentes de l'IA : le meilleur des deux mondes.</p>

<h2>Rédiger un prompt système efficace</h2>

<p>Le prompt système est l'élément le plus important de votre configuration IA. Il indique à GPT qui il est, ce que fait votre entreprise et comment se comporter. Un prompt vague produit des réponses vagues ; un prompt précis produit des réponses d'expert.</p>

<p>Voici un modèle que vous pouvez adapter :</p>

<pre>Tu es un assistant de support client serviable pour [Nom de l'entreprise], [décrivez votre activité].

== Produits et services ==
[Listez chaque produit/service avec son nom, son prix et une description d'une ligne]

== Tarifs ==
[Listez clairement toutes les formules tarifaires]

== Règles ==
- Remboursements : [votre politique de remboursement]
- Résiliations : [votre politique de résiliation]
- Horaires du support : [vos horaires et fuseau horaire]

== Gestion des situations courantes ==
- Problèmes de facturation : demande l'e-mail du compte, puis indique qu'un membre de l'équipe facturation examinera la demande sous 24 heures
- Problèmes techniques : demande au client de décrire le problème et d'indiquer son type d'offre
- Réclamations : reconnais la frustration, présente des excuses sincères, puis propose une solution ou transmets à un responsable
- Demandes de passage à une offre supérieure : explique les avantages et fournis le lien de mise à niveau

== Ton et style ==
- Sois toujours aimable, empathique et professionnel
- Réponds en moins de 3 phrases, sauf si une explication détaillée est vraiment nécessaire
- N'invente jamais une information que tu n'as pas : dis « Je vérifie et je reviens vers vous »
- Réponds toujours dans la langue utilisée par le client
- Utilise le prénom du client lorsque tu le connais</pre>

<p>Plus votre prompt système est précis, meilleurs sont les résultats. Indiquez vos vrais prix, vos vraies règles et des consignes concrètes pour les situations courantes.</p>

<h2>Choisir le bon modèle d'IA</h2>

<p>WABEK prend en charge trois modèles OpenAI, chacun avec un compromis coût/performance différent :</p>

<ul>
  <li><strong>GPT-3.5 Turbo</strong> — le plus rapide et le moins cher. Gère bien les questions de support courantes. Recommandé pour la plupart des entreprises qui débutent.</li>
  <li><strong>GPT-4o Mini</strong> — plus intelligent que 3.5 pour un coût modéré. Meilleur sur les questions complexes, les situations nuancées et le support multilingue.</li>
  <li><strong>GPT-4o</strong> — le modèle le plus performant. Idéal pour les activités où la qualité compte plus que le coût : services juridiques, médicaux, financiers.</li>
</ul>

<p>Pour la plupart des TPE et PME, GPT-3.5 Turbo traite parfaitement 90 % des questions. Passez à GPT-4o Mini si vous constatez des incompréhensions fréquentes ou des réponses incorrectes.</p>

<h2>Configurer les mots-clés d'escalade</h2>

<p>Les mots-clés d'escalade sont des mots qui arrêtent l'IA et vous préviennent afin que vous preniez le relais. Lorsqu'un client tape l'un de ces mots, l'IA cesse de répondre à ce contact et vous recevez une notification dans votre tableau de bord.</p>

<p>Mots-clés par défaut : <code>agent, human, انسان, موظف, بشري, real person</code></p>

<p>Ajoutez des mots-clés propres à votre activité. Par exemple, si vous gérez un hébergeur, ajoutez <code>serveur en panne, urgent, piraté, compromis</code> : ils signalent des problèmes prioritaires qui exigent une intervention humaine immédiate.</p>

<p>Lorsque l'escalade se déclenche :</p>
<ol>
  <li>L'IA cesse définitivement de répondre à ce contact (jusqu'à ce que vous la réactiviez)</li>
  <li>Le contact est marqué comme prioritaire dans votre boîte de réception</li>
  <li>Vous recevez une notification dans le tableau de bord</li>
  <li>La conversation apparaît en tête de votre file de Live Chat</li>
</ol>

<h2>Historique et contexte de la conversation</h2>

<p>L'IA de WABEK ne répond pas au dernier message de manière isolée : elle lit les 10 derniers messages de la conversation pour en saisir le contexte. Concrètement :</p>

<ul>
  <li>L'IA se souvient de ce qui a été dit plus tôt dans la même conversation</li>
  <li>Les questions de suivi sont traitées dans leur contexte (« Et l'offre entreprise ? » : l'IA sait que vous parliez des tarifs)</li>
  <li>L'IA peut reprendre des informations fournies plus tôt par le client (« Vous avez indiqué être sur l'offre Pro... »)</li>
</ul>

<h2>Gérer la consommation de l'IA</h2>

<p>Chaque offre inclut un quota mensuel de réponses IA. Vous pouvez suivre la consommation dans <strong>Tableau de bord → Réponse IA</strong>. La barre d'utilisation affiche la consommation du mois en cours avec un code couleur :</p>

<ul>
  <li>🟢 Vert — moins de 60 % utilisés</li>
  <li>🟡 Jaune — 60 à 85 % utilisés, envisagez une offre supérieure</li>
  <li>🔴 Rouge — plus de 85 % utilisés, limite bientôt atteinte</li>
</ul>

<p>Une fois la limite atteinte, l'IA cesse de répondre et vous recevez une notification. Le compteur est remis à zéro le 1er de chaque mois.</p>

<h2>Contrôle de l'IA par contact</h2>

<p>Vous pouvez désactiver l'IA pour certains contacts. Allez dans Contacts → recherchez le contact → cliquez sur « Désactiver l'IA ». C'est utile pour les clients VIP, les négociations en cours ou toute personne ayant explicitement demandé à échanger uniquement avec un humain.</p>

<h2>Des résultats concrets en 2026</h2>

<p>Les entreprises qui utilisent la réponse automatique IA de WABEK constatent régulièrement :</p>

<ul>
  <li><strong>68 à 73 % de messages de support en moins</strong> nécessitant une réponse humaine</li>
  <li><strong>Un délai de réponse qui passe de plusieurs heures à quelques secondes</strong>, même à 2 h du matin le week-end</li>
  <li><strong>Une satisfaction client en hausse</strong> : dans les enquêtes clients, des réponses intelligentes et instantanées l'emportent sur des réponses humaines lentes</li>
  <li><strong>Une équipe de support concentrée sur les cas complexes</strong> : pendant que l'IA traite les questions courantes, les agents se consacrent aux échanges à forte valeur</li>
</ul>

<h2>Pour commencer</h2>

<p>La configuration prend moins de 5 minutes. Allez dans Tableau de bord → Réponse IA, sélectionnez votre instance WhatsApp, collez votre prompt système et activez l'IA. Utilisez la zone de test pour vérifier les réponses avant la mise en service. Commencez avec GPT-3.5 Turbo et passez à un modèle supérieur si nécessaire.</p>
`,

    tr: `
<p>2026'da yapay zekâ destekli müşteri desteği artık bir rekabet avantajı değil, temel bir beklenti. Müşteriler işletmelere WhatsApp'tan yazıyor ve günün her saatinde, saniyeler içinde akıllı ve doğru bir yanıt bekliyor. 7/24 hizmet verecek bir insan destek ekibi kurmak pahalı; küçük ve orta ölçekli işletmeler için çoğu zaman imkânsız.</p>

<p>OpenAI'ın GPT modelleriyle çalışan WABEK yapay zekâ otomatik yanıtı, 7/24 akıllı WhatsApp desteğini tek kişilik girişimlerden büyük kurumlara kadar her işletmenin erişebileceği hale getiriyor.</p>

<h2>Yapay Zekâ Otomatik Yanıtı Nasıl Çalışır?</h2>

<p>Sistem iki katmanda çalışır:</p>

<ol>
  <li><strong>Sohbet botu katmanı (önce)</strong> — Bir mesaj geldiğinde WABEK, etkin sohbet botu akışlarından birinin eşleşip eşleşmediğini kontrol eder. Müşteri “fiyat” yazarsa ve bu anahtar kelimeyle tetiklenen bir akışınız varsa yanıtı sohbet botu verir.</li>
  <li><strong>Yapay zekâ katmanı (yedek)</strong> — Hiçbir akış eşleşmezse devreye yapay zekâ girer. Konuşma geçmişini, sistem isteminizi ve müşterinin mesajını okur, ardından bağlama uygun bir yanıt üretir.</li>
</ol>

<p>Bu iki katmanlı yapı sayesinde yapılandırılmış sorular sohbet botundan hızlı ve tutarlı yanıtlar alırken, açık uçlu veya karmaşık sorular yapay zekâdan akıllı yanıtlar alır. Böylece iki yaklaşımın en iyi yanlarını bir arada elde edersiniz.</p>

<h2>Etkili Bir Sistem İstemi Yazmak</h2>

<p>Sistem istemi (system prompt), yapay zekâ kurulumunuzun en önemli parçasıdır. GPT'ye kim olduğunu, işletmenizin ne yaptığını ve nasıl davranması gerektiğini anlatır. Belirsiz bir istem belirsiz yanıtlar, net bir istem uzman düzeyinde yanıtlar üretir.</p>

<p>Kendinize göre uyarlayabileceğiniz bir şablon:</p>

<pre>Sen [Şirket Adı] için çalışan yardımsever bir müşteri destek asistanısın. [İşletmenizi tanımlayın].

== Ürünler ve Hizmetler ==
[Her ürünü/hizmeti adı, fiyatı ve tek satırlık açıklamasıyla listeleyin]

== Fiyatlandırma ==
[Tüm fiyat seviyelerini açıkça listeleyin]

== Politikalar ==
- İadeler: [İade politikanız]
- İptaller: [İptal politikanız]
- Destek saatleri: [Çalışma saatleriniz ve saat diliminiz]

== Sık Karşılaşılan Durumlar ==
- Fatura sorunları: Hesap e-postasını iste, ardından fatura ekibinden birinin 24 saat içinde inceleyeceğini söyle
- Teknik sorunlar: Sorunu ve kullandığı paket türünü anlatmasını iste
- Şikâyetler: Yaşadığı sıkıntıyı kabul et, içtenlikle özür dile ve bir çözüm sun ya da bir yöneticiye aktar
- Paket yükseltme talepleri: Yükseltmenin avantajlarını açıkla ve yükseltme bağlantısını paylaş

== Üslup ve Tarz ==
- Her zaman güler yüzlü, empatik ve profesyonel ol
- Ayrıntılı bir açıklama gerçekten gerekmedikçe yanıtları 3 cümlenin altında tut
- Sahip olmadığın bilgiyi asla uydurma; “Bunu sizin için kontrol edip size döneceğim” de
- Her zaman müşterinin kullandığı dilde yanıt ver
- Biliyorsan müşterinin adını kullan</pre>

<p>Sistem isteminiz ne kadar net olursa sonuç o kadar iyi olur. Gerçek fiyatlarınızı, gerçek politikalarınızı ve sık karşılaşılan durumlar için somut talimatları ekleyin.</p>

<h2>Doğru Yapay Zekâ Modelini Seçmek</h2>

<p>WABEK, her biri farklı maliyet-performans dengesi sunan üç OpenAI modelini destekler:</p>

<ul>
  <li><strong>GPT-3.5 Turbo</strong> — En hızlı ve en ucuz model. Rutin destek sorularını iyi yönetir. Yeni başlayan çoğu işletme için önerilir.</li>
  <li><strong>GPT-4o Mini</strong> — 3.5'ten daha akıllı, maliyeti orta düzeyde. Karmaşık sorularda, ince ayrım gerektiren durumlarda ve çok dilli destekte daha başarılıdır.</li>
  <li><strong>GPT-4o</strong> — En yetenekli model. Kalitenin maliyetten daha önemli olduğu işletmeler için en iyisidir: hukuk, sağlık, finans hizmetleri.</li>
</ul>

<p>Küçük ve orta ölçekli işletmelerin çoğunda GPT-3.5 Turbo soruların %90'ını kusursuz şekilde yanıtlar. Sık sık yanlış anlamalar veya hatalı yanıtlar fark ederseniz GPT-4o Mini'ye geçin.</p>

<h2>Yönlendirme Anahtar Kelimelerini Ayarlamak</h2>

<p>Yönlendirme anahtar kelimeleri, yapay zekâyı durdurup konuşmayı devralmanız için sizi uyaran kelimelerdir. Müşteri bu kelimelerden birini yazdığında yapay zekâ o kişiye yanıt vermeyi bırakır ve panelinize bir bildirim düşer.</p>

<p>Varsayılan anahtar kelimeler: <code>agent, human, انسان, موظف, بشري, real person</code></p>

<p>İşletmenize özel anahtar kelimeler de eklemelisiniz. Örneğin bir hosting şirketi işletiyorsanız <code>sunucu çöktü, acil, hacklendi, ele geçirildi</code> ekleyin; bunlar anında insan müdahalesi gerektiren yüksek öncelikli sorunlara işaret eder.</p>

<p>Yönlendirme tetiklendiğinde:</p>
<ol>
  <li>Yapay zekâ o kişiye kalıcı olarak yanıt vermeyi bırakır (siz yeniden etkinleştirene kadar)</li>
  <li>Kişi gelen kutunuzda yüksek öncelikli olarak işaretlenir</li>
  <li>Panelde bir bildirim alırsınız</li>
  <li>Konuşma Canlı Sohbet kuyruğunuzun en üstünde görünür</li>
</ol>

<h2>Konuşma Geçmişi ve Bağlam</h2>

<p>WABEK yapay zekâsı yalnızca son mesaja tek başına yanıt vermez; bağlamı anlamak için konuşmadaki son 10 mesajı okur. Bu şu anlama gelir:</p>

<ul>
  <li>Yapay zekâ aynı konuşmada daha önce konuşulanları hatırlar</li>
  <li>Takip soruları bağlamı içinde yanıtlanır (“Peki ya kurumsal paket?” sorusunda yapay zekâ fiyatlardan bahsettiğinizi bilir)</li>
  <li>Yapay zekâ müşterinin daha önce verdiği bilgilere atıfta bulunabilir (“Pro paketinde olduğunuzu belirtmiştiniz...”)</li>
</ul>

<h2>Yapay Zekâ Kullanımını Yönetmek</h2>

<p>Her paket aylık bir yapay zekâ yanıt kotası içerir. Kullanımı <strong>Kontrol Paneli → Yapay zekâ yanıtı</strong> bölümünden takip edebilirsiniz. Kullanım çubuğu, içinde bulunulan ayın tüketimini renkli göstergelerle gösterir:</p>

<ul>
  <li>🟢 Yeşil — %60'ın altında kullanıldı</li>
  <li>🟡 Sarı — %60-85 kullanıldı, paket yükseltmeyi düşünün</li>
  <li>🔴 Kırmızı — %85'in üzerinde kullanıldı, sınıra yaklaşılıyor</li>
</ul>

<p>Sınıra ulaşıldığında yapay zekâ yanıt vermeyi durdurur ve size bildirim gelir. Sayaç her ayın 1'inde sıfırlanır.</p>

<h2>Kişi Bazında Yapay Zekâ Kontrolü</h2>

<p>Belirli kişiler için yapay zekâyı devre dışı bırakabilirsiniz. Kişiler bölümüne gidin → kişiyi bulun → “Yapay zekâyı devre dışı bırak” seçeneğine tıklayın. Bu; VIP müşteriler, devam eden pazarlıklar veya yalnızca bir insanla iletişim kurmayı açıkça talep eden herkes için kullanışlıdır.</p>

<h2>2026'dan Gerçek Sonuçlar</h2>

<p>WABEK yapay zekâ otomatik yanıtını kullanan işletmeler düzenli olarak şunları bildiriyor:</p>

<ul>
  <li><strong>İnsan yanıtı gerektiren destek mesajlarında %68-73 azalma</strong></li>
  <li><strong>Saatlerden saniyelere inen yanıt süresi</strong> — hafta sonu gece saat 2'de bile</li>
  <li><strong>Artan müşteri memnuniyeti</strong> — müşteri anketlerinde anında gelen akıllı yanıtlar, yavaş insan yanıtlarının önüne geçiyor</li>
  <li><strong>Karmaşık sorunlara odaklanan destek ekibi</strong> — rutin soruları yapay zekâ üstlenirken temsilciler yüksek değerli etkileşimlere odaklanıyor</li>
</ul>

<h2>Hemen Başlayın</h2>

<p>Kurulum 5 dakikadan kısa sürer. Kontrol Paneli → Yapay zekâ yanıtı bölümüne gidin, WhatsApp hesabınızı seçin, sistem isteminizi yapıştırın ve yapay zekâyı açın. Yayına almadan önce yanıtları Test kutusuyla doğrulayın. GPT-3.5 Turbo ile başlayın, gerekirse daha üst bir modele geçin.</p>
`,
  },

  // ── POST 4: Bulk Campaigns ─────────────────────────────────────────
  'whatsapp-bulk-campaigns-2026': {
    ar: `
<p>يوفّر الإرسال الجماعي على واتساب أعلى معدلات تفاعل بين قنوات التسويق كافة في 2026. لكن أنظمة واتساب لكشف الرسائل المزعجة أصبحت أكثر تطورًا بكثير خلال العام الماضي، والأرقام التي كانت ستصمد أمام الإرسال المكثف في 2024 باتت تُحظر اليوم خلال ساعات.</p>

<p>يغطي هذا الدليل كل ما تحتاج إلى معرفته لتنفيذ حملات واتساب كبيرة الحجم تصل فعلًا إلى المستلمين، دون تعريض رقمك للخطر.</p>

<h2>لماذا تُحظر الأرقام في 2026</h2>

<p>يعتمد نظام واتساب لكشف الرسائل المزعجة في 2026 على عدة مؤشرات في وقت واحد:</p>

<ul>
  <li><strong>بلاغات الإزعاج</strong> — كثرة المستلمين الذين يضغطون «إبلاغ» أو «حظر» هي أسرع طريق إلى الحظر</li>
  <li><strong>سرعة الإرسال</strong> — إرسال 500 رسالة خلال 10 دقائق يطلق تنبيهات آلية</li>
  <li><strong>تشابه الرسائل</strong> — رسائل متطابقة تُرسل إلى أرقام كثيرة في الوقت نفسه</li>
  <li><strong>العلاقة مع المستلم</strong> — مراسلة أرقام لم تراسلك من قبل قط</li>
  <li><strong>أنماط المحتوى</strong> — عبارات أو أنماط روابط أو أنواع مرفقات معينة تُفعّل عوامل التصفية</li>
</ul>

<h2>القاعدة 1: موافقة الاشتراك شرط لا تنازل عنه</h2>

<p>في 2026، يُعد إرسال رسائل واتساب غير مرغوب فيها مخالفة لشروط الخدمة، ومخالفة قانونية كذلك في كثير من الدول بموجب اللائحة العامة لحماية البيانات (GDPR) وقانون CCPA والتشريعات المماثلة. يجب أن تكون كل جهة اتصال تراسلها قد وافقت صراحةً على تلقي رسائل واتساب منك.</p>

<p>طرق الحصول على موافقة مشروعة:</p>
<ul>
  <li>نموذج على موقعك يتضمن خانة اختيار لواتساب: «أرسلوا لي التحديثات عبر واتساب»</li>
  <li>رمز QR في نقطة البيع مع توضيح صريح للغرض منه</li>
  <li>روابط «انقر للدردشة» على واتساب حيث يبدأ العميل التواصل بنفسه</li>
  <li>علاقة قائمة مع العميل مع موافقة صريحة على التواصل</li>
  <li>محتوى مجاني جاذب يكون استلامه عبر واتساب هو المقابل الصريح للموافقة</li>
</ul>

<h2>القاعدة 2: التزم بالفواصل الزمنية الذكية</h2>

<p>لا ترسل الرسائل الجماعية دفعة واحدة أبدًا. يضيف WABEK تلقائيًا فواصل زمنية عشوائية بين الرسائل (الافتراضي: من 3 إلى 8 ثوانٍ لكل رسالة). وهذا يعني أن إيصال 1,000 رسالة يستغرق نحو 50 إلى 80 دقيقة، وهذا هو السلوك الصحيح. لا تعطّل هذه الفواصل ولا تقلّصها.</p>

<p>في الحملات الكبيرة جدًا (أكثر من 10,000 جهة اتصال)، وزّع الإرسال على عدة أيام. تتيح لك أداة الجدولة في WABEK تحديد حدود يومية للإرسال لهذا الغرض تحديدًا.</p>

<h2>القاعدة 3: خصّص كل رسالة</h2>

<p>الرسائل المخصصة تحصل على معدلات بلاغات إزعاج أقل بكثير. فالعميل الذي يتلقى رسالة تخاطبه باسمه بوضوح وتشير إلى وضعه تحديدًا أقل ميلًا بكثير للإبلاغ عنها كرسالة مزعجة.</p>

<p>يدعم WABEK المتغيرات الديناميكية في جميع رسائل الحملات:</p>

<pre>مرحبًا {{name}}،

ينتهي اشتراكك في {{plan}} خلال {{days_left}} يومًا.
للتجديد بالسعر الحالي، اضغط هنا: {{renewal_link}}

— فريق {{company_name}}</pre>

<p>الحد الأدنى من التخصيص: استخدم اسم العميل دائمًا. والتخصيص الأفضل: أشر إلى المنتج الذي يستخدمه تحديدًا، أو سجل مشترياته، أو سلوكه.</p>

<h2>القاعدة 4: قسّم جمهورك قبل الإرسال</h2>

<p>إرسال الرسالة نفسها إلى قائمة جهات الاتصال بالكامل هو الخطأ الأكثر شيوعًا في التسويق عبر واتساب. فجهات اتصالك تختلف في اهتماماتها وسجل مشترياتها وعلاقتها بنشاطك التجاري، والرسائل غير ذات الصلة تُتجاهل ويُبلَّغ عنها.</p>

<p>تتيح لك أداة بناء الشرائح في WABEK تصفية جهات الاتصال حسب:</p>
<ul>
  <li>الوسوم التي أضفتها (عميل مميز، عميل محتمل، عميل، عميل مفقود)</li>
  <li>الحقول المخصصة (نوع الباقة، المجال، الموقع)</li>
  <li>النشاط (تاريخ آخر رسالة، حالة إلغاء الاشتراك)</li>
  <li>منطق «و/أو» (AND/OR) للشرائح المعقدة</li>
</ul>

<h2>القاعدة 5: اختر توقيت رسائلك بعناية</h2>

<p>حتى مع محتوى مثالي وموافقة اشتراك، يظل التوقيت مهمًا. تجنّب:</p>
<ul>
  <li>الصباح الباكر (قبل 9 صباحًا بالتوقيت المحلي)</li>
  <li>وقت متأخر من الليل (بعد 9 مساءً بالتوقيت المحلي)</li>
  <li>العطلات الرسمية في السوق المستهدفة</li>
  <li>بعد ظهر يوم الجمعة في أسواق الشرق الأوسط</li>
</ul>

<p>أفضل أوقات الإرسال وفق أبحاث 2026: من الثلاثاء إلى الخميس، من 10 صباحًا إلى 12 ظهرًا أو من 2 إلى 5 مساءً بتوقيت المستلم.</p>

<h2>القاعدة 6: استخدم Cloud API عند التوسع</h2>

<p>إذا كنت ترسل أكثر من 500 رسالة يوميًا، فاستخدم WhatsApp Cloud API (الرسمية من Meta) بدلًا من واتساب ويب، إذ إن واجهة Cloud API مصممة لمراسلات الأعمال على نطاق واسع، وتوفّر حدودًا أعلى بكثير، وإيصالًا أفضل للرسائل، ودعمًا رسميًا من Meta.</p>

<p>يجعل WABEK الربط عبر Cloud API بسيطًا بزر «Connect with Meta»، وهو تدفق تفويض OAuth بنقرة واحدة يُعدّ كل شيء تلقائيًا.</p>

<h2>قائمة التحقق قبل الحملة</h2>

<ul>
  <li>✅ وافقت جميع جهات الاتصال صراحةً على تلقي رسائل واتساب</li>
  <li>✅ الرسالة ذات صلة ومخصصة باسم العميل على الأقل</li>
  <li>✅ الفواصل الزمنية الذكية مفعّلة في إعدادات الحملة</li>
  <li>✅ الرسالة تتضمن تعليمات لإلغاء الاشتراك («أرسل STOP لإلغاء الاشتراك»)</li>
  <li>✅ أجريت اختبارًا أوليًا على دفعة صغيرة من 10 إلى 20 جهة اتصال</li>
  <li>✅ الإرسال خلال ساعات العمل بتوقيت المستلم</li>
  <li>✅ تم تحديد حد يومي للإرسال في الحملات الكبيرة</li>
</ul>

<h2>ماذا تفعل عندما يتلقى رقمك تحذيرًا</h2>

<p>إذا تلقى رقمك تحذيرًا من واتساب: أوقف فورًا كل عمليات الإرسال الجماعي، وراجع حملاتك الأخيرة بحثًا عن مخالفات للسياسات، وانتظر من 48 إلى 72 ساعة قبل الإرسال مجددًا، ثم خفّض حجم الإرسال اليومي بشكل كبير عند الاستئناف. فالرقم الذي تلقى تحذيرًا واستمر في الإرسال المكثف سيُحظر نهائيًا.</p>
`,

    fr: `
<p>L'envoi de messages WhatsApp en masse offre en 2026 les taux d'engagement les plus élevés de tous les canaux marketing. Mais la détection du spam par WhatsApp est devenue nettement plus sophistiquée au cours de l'année écoulée : des numéros qui auraient résisté à des envois massifs en 2024 sont aujourd'hui bannis en quelques heures.</p>

<p>Ce guide couvre tout ce qu'il faut savoir pour mener des campagnes WhatsApp à fort volume qui arrivent réellement à destination, sans mettre votre numéro en danger.</p>

<h2>Pourquoi des numéros sont bannis en 2026</h2>

<p>En 2026, la détection du spam de WhatsApp s'appuie simultanément sur plusieurs signaux :</p>

<ul>
  <li><strong>Signalements pour spam</strong> — trop de destinataires qui appuient sur « Signaler » ou « Bloquer », c'est le chemin le plus rapide vers le bannissement</li>
  <li><strong>Vitesse d'envoi</strong> — envoyer 500 messages en 10 minutes déclenche des alertes automatiques</li>
  <li><strong>Similarité des messages</strong> — des messages identiques envoyés simultanément à de nombreux numéros</li>
  <li><strong>Relation avec le destinataire</strong> — écrire à des numéros qui ne vous ont jamais contacté</li>
  <li><strong>Schémas de contenu</strong> — certaines formulations, certains types de liens ou de pièces jointes déclenchent les filtres</li>
</ul>

<h2>Règle 1 : l'opt-in n'est pas négociable</h2>

<p>En 2026, envoyer des messages WhatsApp non sollicités constitue à la fois une violation des conditions d'utilisation et, dans de nombreuses juridictions, une infraction légale au regard du RGPD, du CCPA et de réglementations similaires. Chaque contact à qui vous écrivez doit avoir explicitement accepté de recevoir vos communications WhatsApp.</p>

<p>Comment recueillir un consentement légitime :</p>
<ul>
  <li>Un formulaire sur votre site avec une case à cocher WhatsApp : « Envoyez-moi les nouveautés sur WhatsApp »</li>
  <li>Un code QR en point de vente accompagné d'une mention claire de sa finalité</li>
  <li>Des liens WhatsApp « click-to-chat » où c'est le client qui engage la conversation</li>
  <li>Une relation client existante avec un consentement explicite aux communications</li>
  <li>Un contenu offert (lead magnet) dont la remise par WhatsApp constitue explicitement la contrepartie</li>
</ul>

<h2>Règle 2 : respectez les délais intelligents</h2>

<p>N'envoyez jamais des messages en masse tous en même temps. WABEK ajoute automatiquement des délais aléatoires entre les messages (par défaut : 3 à 8 secondes par message). Envoyer 1 000 messages prend donc environ 50 à 80 minutes, et c'est le bon comportement. Ne désactivez pas ces délais et ne les réduisez pas.</p>

<p>Pour les très grosses campagnes (plus de 10 000 contacts), étalez l'envoi sur plusieurs jours. Le planificateur de WABEK vous permet de fixer des limites d'envoi quotidiennes précisément dans ce but.</p>

<h2>Règle 3 : personnalisez chaque message</h2>

<p>Les messages personnalisés génèrent nettement moins de signalements pour spam. Un client qui reçoit un message qui l'appelle clairement par son nom et évoque sa situation précise est bien moins enclin à le signaler comme spam.</p>

<p>WABEK prend en charge des variables dynamiques dans tous les messages de campagne :</p>

<pre>Bonjour {{name}},

Votre abonnement {{plan}} expire dans {{days_left}} jours.
Pour le renouveler à votre tarif actuel, cliquez ici : {{renewal_link}}

— L'équipe {{company_name}}</pre>

<p>Personnalisation minimale : utilisez toujours le nom du client. Personnalisation avancée : faites référence à son produit, à son historique d'achat ou à son comportement.</p>

<h2>Règle 4 : segmentez avant d'envoyer</h2>

<p>Envoyer le même message à toute votre liste de contacts est l'erreur la plus fréquente du marketing WhatsApp. Vos contacts ont des centres d'intérêt, des historiques d'achat et des relations différents avec votre entreprise. Les messages hors sujet sont ignorés et signalés.</p>

<p>L'outil de segmentation de WABEK vous permet de filtrer les contacts selon :</p>
<ul>
  <li>Les étiquettes que vous avez attribuées (VIP, prospect, client, client perdu)</li>
  <li>Les champs personnalisés (type d'offre, secteur, localisation)</li>
  <li>L'activité (date du dernier message, statut de désinscription)</li>
  <li>Une logique ET/OU pour les segments complexes</li>
</ul>

<h2>Règle 5 : choisissez le bon moment</h2>

<p>Même avec un contenu parfait et un consentement en règle, le moment d'envoi compte. Évitez :</p>
<ul>
  <li>Le petit matin (avant 9 h, heure locale)</li>
  <li>La fin de soirée (après 21 h, heure locale)</li>
  <li>Les jours fériés de votre marché cible</li>
  <li>Le vendredi après-midi sur les marchés du Moyen-Orient</li>
</ul>

<p>Meilleurs créneaux d'envoi selon les études de 2026 : du mardi au jeudi, de 10 h à 12 h ou de 14 h à 17 h dans le fuseau horaire du destinataire.</p>

<h2>Règle 6 : passez à la Cloud API pour monter en charge</h2>

<p>Si vous envoyez plus de 500 messages par jour, utilisez WhatsApp Cloud API (officielle Meta) plutôt que WhatsApp Web. La Cloud API est conçue pour la messagerie professionnelle à grande échelle : limites nettement plus élevées, meilleure délivrabilité et support officiel de Meta.</p>

<p>WABEK simplifie la connexion via la Cloud API grâce au bouton « Connect with Meta » : un parcours OAuth en un clic qui configure tout automatiquement.</p>

<h2>Check-list avant campagne</h2>

<ul>
  <li>✅ Tous les contacts ont explicitement accepté de recevoir des messages WhatsApp</li>
  <li>✅ Le message est pertinent et personnalisé, au minimum avec le nom du client</li>
  <li>✅ Les délais intelligents sont activés dans les paramètres de la campagne</li>
  <li>✅ Une instruction de désinscription est incluse (« Répondez STOP pour vous désabonner »)</li>
  <li>✅ Un test a d'abord été fait sur un petit lot de 10 à 20 contacts</li>
  <li>✅ L'envoi a lieu pendant les heures ouvrables dans le fuseau horaire du destinataire</li>
  <li>✅ Une limite d'envoi quotidienne est définie pour les grosses campagnes</li>
</ul>

<h2>Que faire si votre numéro reçoit un avertissement</h2>

<p>Si votre numéro reçoit un avertissement de WhatsApp : arrêtez immédiatement tout envoi en masse, passez en revue vos campagnes récentes pour repérer d'éventuelles infractions aux règles, attendez 48 à 72 heures avant de renvoyer des messages et réduisez fortement votre volume quotidien à la reprise. Un numéro averti qui continue d'envoyer de manière agressive sera banni définitivement.</p>
`,

    tr: `
<p>WhatsApp toplu mesajlaşma, 2026'da tüm pazarlama kanalları arasında en yüksek etkileşim oranlarını sunuyor. Ancak WhatsApp'ın spam tespiti geçen yıl içinde çok daha gelişmiş hale geldi. 2024'te toplu gönderime dayanabilecek numaralar bugün birkaç saat içinde yasaklanıyor.</p>

<p>Bu rehber, numaranızı riske atmadan gerçekten hedefine ulaşan yüksek hacimli WhatsApp kampanyaları yürütmek için bilmeniz gereken her şeyi ele alıyor.</p>

<h2>2026'da Numaralar Neden Yasaklanıyor?</h2>

<p>WhatsApp'ın 2026'daki spam tespiti aynı anda birden fazla sinyale dayanıyor:</p>

<ul>
  <li><strong>Spam şikâyetleri</strong> — Çok sayıda alıcının “Şikâyet et” veya “Engelle”ye dokunması, yasaklanmanın en hızlı yoludur</li>
  <li><strong>Gönderim hızı</strong> — 10 dakikada 500 mesaj göndermek otomatik uyarıları tetikler</li>
  <li><strong>Mesaj benzerliği</strong> — Çok sayıda numaraya aynı anda gönderilen birebir aynı mesajlar</li>
  <li><strong>Alıcıyla ilişki</strong> — Size daha önce hiç yazmamış numaralara mesaj göndermek</li>
  <li><strong>İçerik kalıpları</strong> — Bazı ifadeler, bağlantı kalıpları veya ek türleri filtreleri tetikler</li>
</ul>

<h2>Kural 1: Abonelik Onayı (Opt-in) Pazarlık Konusu Değildir</h2>

<p>2026'da istenmeyen WhatsApp mesajları göndermek hem hizmet şartlarının ihlalidir hem de birçok ülkede GDPR, CCPA ve benzeri düzenlemeler kapsamında yasal bir ihlaldir. Mesaj gönderdiğiniz her kişinin, sizden WhatsApp iletileri almayı açıkça kabul etmiş olması gerekir.</p>

<p>Meşru onay toplamanın yolları:</p>
<ul>
  <li>Web sitenizde WhatsApp onay kutusu içeren bir form: “Güncellemeleri bana WhatsApp'tan gönderin”</li>
  <li>Satış noktasında, amacı açıkça belirtilmiş bir QR kod</li>
  <li>İletişimi müşterinin başlattığı WhatsApp “tıkla-sohbet et” bağlantıları</li>
  <li>İletişim için açık onay verilmiş mevcut bir müşteri ilişkisi</li>
  <li>WhatsApp üzerinden teslimin açıkça karşılık olarak sunulduğu bir “lead magnet” (ücretsiz içerik)</li>
</ul>

<h2>Kural 2: Akıllı Gecikmelere Uyun</h2>

<p>Toplu mesajları asla aynı anda göndermeyin. WABEK, mesajlar arasına otomatik olarak rastgele gecikmeler ekler (varsayılan: mesaj başına 3-8 saniye). Bu, 1.000 mesajın teslim edilmesinin yaklaşık 50-80 dakika sürmesi demektir ve doğru davranış da budur. Bu gecikmeleri kapatmayın veya kısaltmayın.</p>

<p>Çok büyük kampanyalarda (10.000'den fazla kişi) gönderimi birkaç güne yayın. WABEK'in zamanlayıcısı tam da bu amaçla günlük gönderim limitleri belirlemenizi sağlar.</p>

<h2>Kural 3: Her Mesajı Kişiselleştirin</h2>

<p>Kişiselleştirilmiş mesajlar çok daha düşük spam şikâyeti oranlarına sahiptir. Kendisine açıkça adıyla hitap eden ve kendi durumuna değinen bir mesaj alan müşterinin bunu spam olarak bildirme olasılığı çok daha düşüktür.</p>

<p>WABEK, tüm kampanya mesajlarında dinamik değişkenleri destekler:</p>

<pre>Merhaba {{name}},

{{plan}} aboneliğinizin bitmesine {{days_left}} gün kaldı.
Mevcut fiyatınızla yenilemek için buraya tıklayın: {{renewal_link}}

— {{company_name}} Ekibi</pre>

<p>Asgari kişiselleştirme: her zaman müşterinin adını kullanın. Daha iyi kişiselleştirme: kullandığı ürüne, satın alma geçmişine veya davranışına atıfta bulunun.</p>

<h2>Kural 4: Göndermeden Önce Segmentlere Ayırın</h2>

<p>Aynı mesajı tüm kişi listenize göndermek, WhatsApp pazarlamasındaki en yaygın hatadır. Kişilerinizin ilgi alanları, satın alma geçmişleri ve işletmenizle ilişkileri birbirinden farklıdır. Alakasız mesajlar görmezden gelinir ve şikâyet edilir.</p>

<p>WABEK'in segment oluşturucusu, kişileri şunlara göre filtrelemenizi sağlar:</p>
<ul>
  <li>Atadığınız etiketler (VIP, potansiyel müşteri, müşteri, kaybedilen müşteri)</li>
  <li>Özel alanlar (paket türü, sektör, konum)</li>
  <li>Etkinlik (son mesaj tarihi, abonelikten çıkma durumu)</li>
  <li>Karmaşık segmentler için VE/VEYA mantığı</li>
</ul>

<h2>Kural 5: Mesajlarınızı Doğru Zamanda Gönderin</h2>

<p>Kusursuz içerik ve abonelik onayı olsa bile zamanlama önemlidir. Şu zamanlardan kaçının:</p>
<ul>
  <li>Sabahın erken saatleri (yerel saatle 09.00'dan önce)</li>
  <li>Gece geç saatler (yerel saatle 21.00'den sonra)</li>
  <li>Hedef pazarınızdaki resmî tatiller</li>
  <li>Orta Doğu pazarlarında cuma öğleden sonraları</li>
</ul>

<p>2026 araştırmalarına göre en iyi gönderim aralıkları: alıcının saat diliminde salı-perşembe arası, 10.00-12.00 veya 14.00-17.00.</p>

<h2>Kural 6: Ölçeklenmek İçin Cloud API Kullanın</h2>

<p>Günde 500'den fazla mesaj gönderiyorsanız WhatsApp Web yerine WhatsApp Cloud API'yi (Meta resmî) kullanın. Cloud API, ölçekli iş mesajlaşması için tasarlanmıştır; çok daha yüksek limitler, daha iyi teslim oranları ve resmî Meta desteği sunar.</p>

<p>WABEK, “Connect with Meta” düğmesiyle Cloud API bağlantısını kolaylaştırır: her şeyi otomatik olarak kuran tek tıklamalık bir OAuth akışı.</p>

<h2>Kampanya Öncesi Kontrol Listesi</h2>

<ul>
  <li>✅ Tüm kişiler WhatsApp mesajları almayı açıkça kabul etti</li>
  <li>✅ Mesaj alakalı ve en azından müşterinin adıyla kişiselleştirilmiş</li>
  <li>✅ Kampanya ayarlarında akıllı gecikmeler etkin</li>
  <li>✅ Abonelikten çıkma talimatı eklendi (“Abonelikten çıkmak için STOP yazın”)</li>
  <li>✅ Önce 10-20 kişilik küçük bir grupla test edildi</li>
  <li>✅ Gönderim, alıcının saat dilimindeki mesai saatlerinde yapılıyor</li>
  <li>✅ Büyük kampanyalar için günlük gönderim limiti belirlendi</li>
</ul>

<h2>Numaranız İşaretlendiğinde Ne Yapmalı?</h2>

<p>Numaranız WhatsApp'tan bir uyarı alırsa: tüm toplu gönderimleri hemen durdurun, son kampanyalarınızı politika ihlalleri açısından gözden geçirin, yeniden göndermeden önce 48-72 saat bekleyin ve devam ettiğinizde günlük gönderim hacminizi önemli ölçüde azaltın. Uyarı almış bir numara agresif gönderime devam ederse kalıcı olarak yasaklanır.</p>
`,
  },

  // ── POST 5: Cloud API vs WhatsApp Web ──────────────────────────────
  'whatsapp-cloud-api-vs-web-2026': {
    ar: `
<p>يدعم WABEK طريقتين لربط واتساب: واجهة Cloud API الرسمية من Meta، وواتساب ويب (عبر رمز QR). ويعتمد الخيار الصحيح على حجم نشاطك التجاري وحجم رسائلك ومتطلباتك التقنية. يقدّم لك هذا الدليل كل ما تحتاج إليه لاتخاذ القرار بثقة.</p>

<h2>واتساب ويب (الربط عبر رمز QR)</h2>

<p>يعمل واتساب ويب عبر الحفاظ على اتصال دائم بهاتفك من خلال جلسة المتصفح، وهي التقنية نفسها التي يعمل بها موقع web.whatsapp.com. ويستخدم WABEK هذا الاتصال لإرسال الرسائل واستقبالها برمجيًا.</p>

<h3>كيف يتم الإعداد</h3>
<p>انتقل إلى لوحة التحكم ← حسابات واتساب ← مسح رمز QR. افتح واتساب على هاتفك، وانتقل إلى «الأجهزة المرتبطة»، ثم امسح الرمز. يتم الاتصال في أقل من 60 ثانية.</p>

<h3>المزايا</h3>
<ul>
  <li>لا يتطلب موافقة Meta ولا توثيق النشاط التجاري</li>
  <li>يعمل مع أي رقم واتساب لديك</li>
  <li>يستغرق الإعداد أقل من دقيقتين</li>
  <li>لا رسوم لكل رسالة أو لكل محادثة</li>
  <li>مثالي للتجربة وحالات الاستخدام منخفضة الحجم</li>
  <li>لا تخضع محتويات الرسائل لمراجعة Meta</li>
</ul>

<h3>القيود</h3>
<ul>
  <li>يجب أن يبقى الهاتف متصلًا بالإنترنت وواتساب يعمل عليه</li>
  <li>تنتهي الجلسات أحيانًا وتتطلب إعادة المسح</li>
  <li>حدود يومية للرسائل (نحو 500 إلى 1,000 رسالة يوميًا قبل أن يرتفع خطر التنبيه على الرقم)</li>
  <li>غير مدعوم رسميًا من Meta (ويخالف شروط خدمة واتساب فيما يخص الأتمتة)</li>
  <li>خطر أعلى لتعرّض الرقم للتنبيه عند الإرسال بكميات كبيرة</li>
</ul>

<h3>لمن يناسب؟</h3>
<p>الشركات الصغيرة التي بدأت للتو في أتمتة واتساب، والشركات التي ترسل أقل من 500 رسالة يوميًا، وتجربة روبوتات المحادثة ومسارات الأتمتة قبل الاستثمار في إعداد Cloud API، والشركات التي يتعذر عليها إتمام توثيق Meta.</p>

<h2>WhatsApp Cloud API (الرسمية من Meta)</h2>

<p>واجهة Cloud API هي منصة Meta الرسمية لمراسلات الأعمال. تُرسل الرسائل عبر خوادم Meta لا عبر هاتفك، وتحصل على ملف تعريف رسمي لنشاطك التجاري، وعلامة توثيق خضراء (للأنشطة المؤهلة)، وحدود أعلى بكثير.</p>

<h3>كيف يتم الإعداد</h3>
<p>اضغط «Connect with Meta» في لوحة تحكم WABEK. ستُحوَّل إلى تدفق تفويض OAuth من فيسبوك حيث تمنح صلاحية الوصول إلى حساب واتساب للأعمال (WhatsApp Business Account). يجلب WABEK أرقام هواتفك ورموز الوصول تلقائيًا، وتستغرق العملية نحو 5 دقائق.</p>

<p>تحتاج إلى: حساب أعمال على فيسبوك، ورقم هاتف غير مسجّل مسبقًا في واتساب (أو رقم جديد)، وتوثيق نشاطك التجاري لدى Meta للإرسال بكميات كبيرة.</p>

<h3>المزايا</h3>
<ul>
  <li>مدعومة رسميًا ومتوافقة مع شروط Meta</li>
  <li>لا حاجة لبقاء الهاتف متصلًا، فكل شيء يعمل عبر خوادم Meta</li>
  <li>حدود إرسال ترتفع تلقائيًا ما دام الرقم يحافظ على تقييم جودة جيد</li>
  <li>إمكانية استخدام قوالب الرسائل للمراسلة الاستباقية</li>
  <li>علامة التوثيق الخضراء للأنشطة المؤهلة</li>
  <li>إيصال أفضل للرسائل وموثوقية أعلى</li>
  <li>Webhooks رسمية لمعرفة حالة تسليم الرسائل لحظيًا</li>
</ul>

<h3>القيود</h3>
<ul>
  <li>تتطلب إعداد حساب أعمال على Meta وتوثيقه</li>
  <li>رسائل القوالب مدفوعة لكل رسالة (يختلف السعر بحسب الدولة ونوع القالب)</li>
  <li>الرسائل الصادرة (إلى من لم يراسلك أولًا) تتطلب قوالب معتمدة</li>
  <li>لا يمكن أن يكون رقم الهاتف مستخدمًا بالفعل في واتساب الشخصي</li>
</ul>

<h3>لمن يناسب؟</h3>
<p>الشركات القائمة ذات حجم الرسائل المنتظم، ومتاجر التجارة الإلكترونية التي تحتاج إلى إشعارات الطلبات، والشركات التي تقدم دعم العملاء على نطاق واسع، وأي نشاط يخطط لتوسيع عملياته على واتساب بشكل كبير.</p>

<h2>أسعار Cloud API في 2026</h2>

<p>منذ يوليو 2025 تحاسب Meta على كل رسالة قالب يتم تسليمها بدلًا من المحاسبة على المحادثة:</p>
<ul>
  <li><strong>ردود خدمة العملاء</strong> — مجانية. أي رسالة غير القوالب ترسلها خلال 24 ساعة من آخر رسالة للعميل لا تكلّف شيئًا.</li>
  <li><strong>قوالب الخدمات</strong> (تحديثات الطلبات والتذكيرات) — مجانية إذا أُرسلت داخل نافذة الـ 24 ساعة، ومدفوعة خارجها.</li>
  <li><strong>قوالب التسويق والمصادقة</strong> — مدفوعة دائمًا لكل رسالة. يختلف السعر بحسب دولة المستلم، وتنشره Meta في صفحة الأسعار الخاصة بها.</li>
</ul>

<p>إذا كانت أغلب محادثاتك على واتساب يبدأها العملاء، فردودك عليهم لا تكلّف شيئًا. تبدأ التكلفة عندما ترسل قوالب تسويقية أو إشعارات استباقية، لذا راجع أسعار Meta الحالية للدول التي تستهدفها قبل التخطيط لأي حملة.</p>

<h2>مقارنة جنبًا إلى جنب</h2>

<table>
<thead>
<tr><th>الميزة</th><th>واتساب ويب</th><th>Cloud API</th></tr>
</thead>
<tbody>
<tr><td>وقت الإعداد</td><td>دقيقتان</td><td>من 5 إلى 10 دقائق</td></tr>
<tr><td>يتطلب موافقة Meta</td><td>لا</td><td>نعم</td></tr>
<tr><td>يجب أن يبقى الهاتف متصلًا</td><td>نعم</td><td>لا</td></tr>
<tr><td>الحد اليومي للرسائل</td><td>نحو 500 إلى 1,000</td><td>غير محدود</td></tr>
<tr><td>انتهاء الجلسة</td><td>أحيانًا</td><td>أبدًا</td></tr>
<tr><td>تكلفة الرسالة</td><td>لا شيء</td><td>رسائل القوالب فقط</td></tr>
<tr><td>التوافق مع الشروط</td><td>منطقة رمادية</td><td>متوافق تمامًا</td></tr>
<tr><td>الموثوقية</td><td>جيدة</td><td>ممتازة</td></tr>
<tr><td>شارة التوثيق</td><td>لا</td><td>نعم (للمؤهلين)</td></tr>
</tbody>
</table>

<h2>توصيتنا</h2>

<p><strong>ابدأ بواتساب ويب.</strong> جهّز الأتمتة، واختبر روبوتات المحادثة، وحسّن تعليمات الذكاء الاصطناعي، وتحقق من صحة مسارات العمل. يستغرق ذلك من بضعة أيام إلى بضعة أسابيع.</p>

<p><strong>انتقل إلى Cloud API عندما:</strong> ترسل باستمرار أكثر من 300 رسالة يوميًا، أو تحتاج إلى موثوقية أعلى، أو تريد التوافق التام مع شروط Meta.</p>

<p>يجعل WABEK الانتقال بين الطريقتين سلسًا، إذ تعمل روبوتات المحادثة والحملات وإعدادات الذكاء الاصطناعي بالطريقة نفسها تمامًا مع نوعي الربط.</p>
`,

    fr: `
<p>WABEK propose deux façons de connecter WhatsApp : la Cloud API officielle de Meta et WhatsApp Web (via code QR). Le bon choix dépend de la taille de votre entreprise, de votre volume de messages et de vos exigences techniques. Ce guide vous donne tous les éléments pour décider en toute confiance.</p>

<h2>WhatsApp Web (connexion par code QR)</h2>

<p>WhatsApp Web fonctionne en maintenant une connexion permanente avec votre téléphone via une session de navigateur, la même technologie que web.whatsapp.com. WABEK utilise cette connexion pour envoyer et recevoir des messages de manière programmatique.</p>

<h3>La configuration</h3>
<p>Allez dans Tableau de bord → Comptes WhatsApp → Scanner le code QR. Ouvrez WhatsApp sur votre téléphone, allez dans Appareils connectés et scannez le code. La connexion est établie en moins de 60 secondes.</p>

<h3>Avantages</h3>
<ul>
  <li>Aucune approbation Meta ni vérification d'entreprise requise</li>
  <li>Fonctionne avec n'importe quel numéro WhatsApp existant</li>
  <li>Configuration en moins de 2 minutes</li>
  <li>Aucuns frais par message ou par conversation</li>
  <li>Idéal pour les tests et les faibles volumes</li>
  <li>Pas de validation du contenu des messages par Meta</li>
</ul>

<h3>Limites</h3>
<ul>
  <li>Le téléphone doit rester connecté à Internet, avec WhatsApp en fonctionnement</li>
  <li>Les sessions expirent parfois et nécessitent un nouveau scan</li>
  <li>Limites d'envoi quotidiennes (environ 500 à 1 000 messages par jour avant un risque de signalement)</li>
  <li>Non pris en charge officiellement par Meta (contraire aux conditions d'utilisation de WhatsApp en matière d'automatisation)</li>
  <li>Risque plus élevé de signalement du numéro à grande échelle</li>
</ul>

<h3>Idéal pour</h3>
<p>Les petites entreprises qui débutent avec l'automatisation WhatsApp, les entreprises qui envoient moins de 500 messages par jour, le test des chatbots et des flux d'automatisation avant d'investir dans la configuration de la Cloud API, et les entreprises pour qui la vérification Meta n'est pas envisageable.</p>

<h2>WhatsApp Cloud API (officielle Meta)</h2>

<p>La Cloud API est la plateforme officielle de messagerie professionnelle de Meta. Les messages passent par les serveurs de Meta et non par votre téléphone. Vous bénéficiez d'un profil professionnel officiel, d'une coche verte de vérification (pour les entreprises éligibles) et de limites nettement plus élevées.</p>

<h3>La configuration</h3>
<p>Cliquez sur « Connect with Meta » dans le tableau de bord WABEK. Vous êtes redirigé vers le parcours OAuth de Facebook, où vous autorisez l'accès à votre compte WhatsApp Business (WhatsApp Business Account). WABEK récupère automatiquement vos numéros de téléphone et vos jetons d'accès. L'opération prend environ 5 minutes.</p>

<p>Il vous faut : un compte Facebook Business, un numéro de téléphone qui n'est pas déjà enregistré sur WhatsApp (ou un nouveau numéro) et une vérification d'entreprise chez Meta pour les envois à fort volume.</p>

<h3>Avantages</h3>
<ul>
  <li>Officiellement prise en charge et conforme aux conditions de Meta</li>
  <li>Aucun téléphone à garder connecté : tout passe par les serveurs de Meta</li>
  <li>Des limites d'envoi qui augmentent automatiquement tant que votre numéro garde une bonne note de qualité</li>
  <li>Accès aux modèles de messages (templates) pour les envois proactifs</li>
  <li>Coche verte de vérification pour les entreprises éligibles</li>
  <li>Meilleure délivrabilité et meilleure fiabilité</li>
  <li>Webhooks officiels pour suivre en temps réel le statut de remise des messages</li>
</ul>

<h3>Limites</h3>
<ul>
  <li>Nécessite la création et la vérification d'un compte Meta Business</li>
  <li>Les messages modèles sont facturés à l'unité (tarif selon le pays et la catégorie)</li>
  <li>Les messages sortants (vers des personnes qui ne vous ont pas écrit en premier) nécessitent des modèles approuvés</li>
  <li>Le numéro ne peut pas déjà être utilisé sur un WhatsApp personnel</li>
</ul>

<h3>Idéal pour</h3>
<p>Les entreprises établies avec un volume de messages régulier, les boutiques en ligne qui ont besoin de notifications de commande, les entreprises qui assurent un support client à grande échelle et toute entreprise qui prévoit de développer fortement son activité sur WhatsApp.</p>

<h2>Tarifs de la Cloud API en 2026</h2>

<p>Depuis juillet 2025, Meta facture chaque message modèle livré, et non plus chaque conversation :</p>
<ul>
  <li><strong>Réponses du service client</strong> — gratuites. Tout message non modèle envoyé dans les 24 heures suivant le dernier message du client ne coûte rien.</li>
  <li><strong>Modèles utilitaires</strong> (suivi de commande, rappels) — gratuits s'ils sont envoyés dans cette fenêtre de 24 heures, payants en dehors.</li>
  <li><strong>Modèles marketing et d'authentification</strong> — toujours facturés à l'unité. Le tarif dépend du pays du destinataire et figure sur la page de tarification de Meta.</li>
</ul>

<p>Si la plupart de vos échanges WhatsApp viennent de clients qui vous écrivent, vos réponses ne coûtent rien. Les frais commencent quand vous envoyez des modèles marketing ou des notifications proactives : vérifiez les tarifs actuels de Meta pour vos pays avant de planifier une campagne.</p>

<h2>Comparatif</h2>

<table>
<thead>
<tr><th>Critère</th><th>WhatsApp Web</th><th>Cloud API</th></tr>
</thead>
<tbody>
<tr><td>Temps de configuration</td><td>2 minutes</td><td>5 à 10 minutes</td></tr>
<tr><td>Approbation Meta requise</td><td>Non</td><td>Oui</td></tr>
<tr><td>Téléphone toujours connecté</td><td>Oui</td><td>Non</td></tr>
<tr><td>Limite quotidienne de messages</td><td>~500 à 1 000</td><td>Illimitée</td></tr>
<tr><td>Expiration de session</td><td>Occasionnelle</td><td>Jamais</td></tr>
<tr><td>Coût par message</td><td>Aucun</td><td>Messages modèles uniquement</td></tr>
<tr><td>Conformité aux conditions</td><td>Zone grise</td><td>Entièrement conforme</td></tr>
<tr><td>Fiabilité</td><td>Bonne</td><td>Excellente</td></tr>
<tr><td>Badge vérifié</td><td>Non</td><td>Oui (si éligible)</td></tr>
</tbody>
</table>

<h2>Notre recommandation</h2>

<p><strong>Commencez avec WhatsApp Web.</strong> Mettez en place votre automatisation, testez vos chatbots, affinez vos prompts IA et validez vos workflows. Comptez de quelques jours à quelques semaines.</p>

<p><strong>Passez à la Cloud API lorsque :</strong> vous envoyez régulièrement plus de 300 messages par jour, vous avez besoin d'une fiabilité accrue ou vous souhaitez être pleinement conforme aux conditions de Meta.</p>

<p>Avec WABEK, la migration de l'un à l'autre se fait sans accroc. Vos chatbots, campagnes et réglages IA fonctionnent exactement de la même manière avec les deux types de connexion.</p>
`,

    tr: `
<p>WABEK, WhatsApp'ı bağlamak için iki yolu destekler: Meta'nın resmî Cloud API'si ve WhatsApp Web (QR kod ile). Doğru seçim; işletmenizin büyüklüğüne, mesaj hacminize ve teknik gereksinimlerinize bağlıdır. Bu rehber, kararınızı güvenle vermeniz için ihtiyacınız olan her şeyi sunuyor.</p>

<h2>WhatsApp Web (QR Kod Bağlantısı)</h2>

<p>WhatsApp Web, tarayıcı oturumunuz üzerinden telefonunuzla sürekli bir bağlantı kurarak çalışır; web.whatsapp.com'u çalıştıran teknolojinin aynısıdır. WABEK, bu bağlantıyı mesajları programatik olarak göndermek ve almak için kullanır.</p>

<h3>Kurulum Nasıl Yapılır?</h3>
<p>Kontrol Paneli → WhatsApp Hesapları → QR Kodu Tara yolunu izleyin. Telefonunuzda WhatsApp'ı açın, Bağlı Cihazlar bölümüne gidin ve kodu taratın. Bağlantı 60 saniyeden kısa sürede kurulur.</p>

<h3>Avantajlar</h3>
<ul>
  <li>Meta onayı veya işletme doğrulaması gerekmez</li>
  <li>Mevcut herhangi bir WhatsApp numarasıyla çalışır</li>
  <li>Kurulum 2 dakikadan kısa sürer</li>
  <li>Mesaj veya konuşma başına ücret yoktur</li>
  <li>Testler ve düşük hacimli kullanım için idealdir</li>
  <li>Mesaj içerikleri için Meta inceleme süreci yoktur</li>
</ul>

<h3>Sınırlamalar</h3>
<ul>
  <li>Telefonun internete bağlı kalması ve WhatsApp'ın çalışır durumda olması gerekir</li>
  <li>Oturumların süresi zaman zaman dolar ve yeniden taratma gerekir</li>
  <li>Günlük mesaj limitleri (işaretlenme riski doğmadan önce günde yaklaşık 500-1.000 mesaj)</li>
  <li>Meta tarafından resmî olarak desteklenmez (otomasyon konusunda WhatsApp hizmet şartlarına aykırıdır)</li>
  <li>Yüksek hacimde numaranın işaretlenme riski daha yüksektir</li>
</ul>

<h3>Kimler İçin Uygun?</h3>
<p>WhatsApp otomasyonuna yeni başlayan küçük işletmeler, günde 500'den az mesaj gönderen işletmeler, Cloud API kurulumuna yatırım yapmadan önce sohbet botlarını ve otomasyon akışlarını test etmek isteyenler ve Meta doğrulamasının mümkün olmadığı işletmeler.</p>

<h2>WhatsApp Cloud API (Meta Resmî)</h2>

<p>Cloud API, Meta'nın resmî iş mesajlaşma platformudur. Mesajlar telefonunuz üzerinden değil, Meta'nın sunucuları üzerinden gönderilir. Resmî bir işletme profili, (uygun işletmeler için) yeşil doğrulama işareti ve çok daha yüksek limitler elde edersiniz.</p>

<h3>Kurulum Nasıl Yapılır?</h3>
<p>WABEK panelinde “Connect with Meta” düğmesine tıklayın. WhatsApp Business Hesabınıza (WhatsApp Business Account) erişim izni verdiğiniz Facebook OAuth akışına yönlendirilirsiniz. WABEK telefon numaralarınızı ve erişim belirteçlerinizi otomatik olarak alır. İşlem yaklaşık 5 dakika sürer.</p>

<p>İhtiyacınız olanlar: bir Facebook Business hesabı, WhatsApp'a daha önce kaydedilmemiş bir telefon numarası (veya yeni bir numara) ve yüksek hacimli gönderim için Meta'da işletme doğrulaması.</p>

<h3>Avantajlar</h3>
<ul>
  <li>Resmî olarak desteklenir ve Meta şartlarıyla uyumludur</li>
  <li>Telefonun bağlı kalması gerekmez; her şey Meta'nın sunucularında çalışır</li>
  <li>Numaranız iyi bir kalite puanını korudukça otomatik olarak artan gönderim limitleri</li>
  <li>Proaktif mesajlaşma için mesaj şablonlarına erişim</li>
  <li>Uygun işletmeler için yeşil doğrulama işareti</li>
  <li>Daha iyi teslim oranı ve güvenilirlik</li>
  <li>Mesaj teslim durumunu gerçek zamanlı izlemek için resmî webhook'lar</li>
</ul>

<h3>Sınırlamalar</h3>
<ul>
  <li>Meta Business hesabı kurulumu ve doğrulaması gerektirir</li>
  <li>Şablon mesajlar mesaj başına ücretlendirilir (ücret ülkeye ve kategoriye göre değişir)</li>
  <li>Giden mesajlar (size önce yazmamış kişilere) onaylı şablon gerektirir</li>
  <li>Telefon numarası halihazırda kişisel WhatsApp'ta kullanılıyor olamaz</li>
</ul>

<h3>Kimler İçin Uygun?</h3>
<p>Düzenli mesaj hacmine sahip yerleşik işletmeler, sipariş bildirimlerine ihtiyaç duyan e-ticaret mağazaları, büyük ölçekte müşteri desteği veren işletmeler ve WhatsApp operasyonlarını önemli ölçüde büyütmeyi planlayan her işletme.</p>

<h2>2026 Cloud API Fiyatlandırması</h2>

<p>Temmuz 2025'ten beri Meta, konuşma başına değil, teslim edilen her şablon mesaj başına ücret alıyor:</p>
<ul>
  <li><strong>Müşteri hizmetleri yanıtları</strong> — ücretsiz. Müşterinin son mesajından sonraki 24 saat içinde gönderdiğiniz şablon dışı her mesaj ücretsizdir.</li>
  <li><strong>Hizmet şablonları</strong> (sipariş güncellemeleri, hatırlatmalar) — bu 24 saatlik pencere içinde gönderilirse ücretsiz, dışında ücretli.</li>
  <li><strong>Pazarlama ve kimlik doğrulama şablonları</strong> — her zaman mesaj başına ücretli. Ücret alıcının ülkesine göre değişir ve Meta'nın fiyat sayfasında yayınlanır.</li>
</ul>

<p>WhatsApp trafiğinizin çoğu size yazan müşterilerden geliyorsa yanıtlarınız ücretsizdir. Maliyet, pazarlama şablonları veya proaktif bildirimler gönderdiğinizde başlar; bir kampanya planlamadan önce hedef ülkeleriniz için Meta'nın güncel ücretlerini kontrol edin.</p>

<h2>Yan Yana Karşılaştırma</h2>

<table>
<thead>
<tr><th>Özellik</th><th>WhatsApp Web</th><th>Cloud API</th></tr>
</thead>
<tbody>
<tr><td>Kurulum süresi</td><td>2 dakika</td><td>5-10 dakika</td></tr>
<tr><td>Meta onayı gerekir</td><td>Hayır</td><td>Evet</td></tr>
<tr><td>Telefon açık kalmalı</td><td>Evet</td><td>Hayır</td></tr>
<tr><td>Günlük mesaj limiti</td><td>~500-1.000</td><td>Sınırsız</td></tr>
<tr><td>Oturum süresinin dolması</td><td>Ara sıra</td><td>Asla</td></tr>
<tr><td>Mesaj başına maliyet</td><td>Yok</td><td>Yalnızca şablon mesajlar</td></tr>
<tr><td>Şartlara uyum</td><td>Gri alan</td><td>Tamamen uyumlu</td></tr>
<tr><td>Güvenilirlik</td><td>İyi</td><td>Mükemmel</td></tr>
<tr><td>Doğrulanmış rozet</td><td>Hayır</td><td>Evet (uygunsa)</td></tr>
</tbody>
</table>

<h2>Önerimiz</h2>

<p><strong>WhatsApp Web ile başlayın.</strong> Otomasyonunuzu kurun, sohbet botlarınızı test edin, yapay zekâ istemlerinizi iyileştirin ve iş akışlarınızı doğrulayın. Bu süreç birkaç günden birkaç haftaya kadar sürer.</p>

<p><strong>Şu durumlarda Cloud API'ye geçin:</strong> düzenli olarak günde 300'den fazla mesaj gönderiyorsanız, daha yüksek güvenilirliğe ihtiyacınız varsa veya Meta şartlarına tam uyum istiyorsanız.</p>

<p>WABEK, iki yöntem arasında geçişi sorunsuz hale getirir. Sohbet botlarınız, kampanyalarınız ve yapay zekâ ayarlarınız her iki bağlantı türünde de birebir aynı şekilde çalışır.</p>
`,
  },

  // ── POST 6: Reseller Business ──────────────────────────────────────
  'whatsapp-reseller-business-2026': {
    ar: `
<p>أتمتة واتساب من أسرع فئات البرمجيات كخدمة (SaaS) نموًا في 2026. فكل نشاط تجاري لديه قاعدة عملاء، من المطاعم والعيادات ووكالات العقارات إلى متاجر التجارة الإلكترونية والمؤسسات التعليمية، يحتاج إلى أتمتة واتساب، لكنه يفتقر إلى المعرفة التقنية اللازمة لإعدادها.</p>

<p>هذه الفجوة هي فرصتك التجارية.</p>

<h2>شرح نموذج إعادة البيع</h2>

<p>بصفتك موزّعًا لمنصة WABEK، تحصل على ترخيص المنصة بأسعار الجملة وتعيد بيعها لعملائك تحت علامتك التجارية الخاصة. أنت من يحدد الأسعار، ويتحكم في العلاقة مع العميل، ويحتفظ بهامش الربح. بينما يتولى WABEK البنية التحتية والتحديثات والدعم الفني.</p>

<p>إنه نموذج SaaS بعلامة بيضاء: لا يرى عملاؤك WABEK أبدًا، بل يرون منتجك وعلامتك وأسعارك.</p>

<h2>الحسابات الاقتصادية</h2>

<p>لنلقِ نظرة على أرقام واقعية:</p>

<ul>
  <li>تكلفتك كموزّع: X دولار شهريًا تدفعها إلى WABEK (بحسب باقة الموزّع لديك)</li>
  <li>مثال على أسعار العملاء: باقة Starter بسعر 49 دولارًا شهريًا، وباقة Growth بسعر 99 دولارًا شهريًا، وباقة Agency بسعر 199 دولارًا شهريًا</li>
  <li>20 عميلًا بمتوسط 79 دولارًا شهريًا = <strong>1,580 دولارًا شهريًا</strong></li>
  <li>50 عميلًا بمتوسط 79 دولارًا شهريًا = <strong>3,950 دولارًا شهريًا</strong></li>
  <li>100 عميل بمتوسط 79 دولارًا شهريًا = <strong>7,900 دولار شهريًا</strong></li>
</ul>

<p>بعد خصم تكلفة الموزّع والوقت الذي تستثمره، يصبح هذا دخلًا سلبيًا إلى حد كبير. فالعملاء نادرًا ما يتركون أدوات أتمتة واتساب بسرعة، لأن تكلفة الانتقال مرتفعة: سيضطرون إلى إعادة بناء روبوتات المحادثة والمسارات في مكان آخر.</p>

<h2>الخطوة 1: قدّم طلب الحصول على صلاحية الموزّع</h2>

<p>انتقل إلى <strong>لوحة التحكم ← برنامج الموزّعين</strong> وقدّم طلبك. ستحتاج إلى تحديد طريقة الدفع المفضلة وبيانات استلام الأرباح. وبعد موافقة أحد مسؤولي المنصة، تُفعَّل لوحة تحكم الموزّع الخاصة بك.</p>

<h2>الخطوة 2: جهّز علامتك التجارية</h2>

<p>انتقل إلى <strong>لوحة التحكم ← العلامة البيضاء</strong> واضبط ما يلي:</p>
<ul>
  <li>اسم علامتك التجارية وشعارها</li>
  <li>لون العلامة (اللون الأساسي المميز لك)</li>
  <li>نطاق مخصص (مثل app.youragency.com)</li>
  <li>أيقونة الموقع (Favicon)</li>
  <li>خيار إخفاء عبارة «Powered by WABEK»</li>
</ul>

<p>سيرى عملاؤك اسم علامتك وشعارك وألوانك في كل مكان: صفحة تسجيل الدخول، ولوحة التحكم، والرسائل الإلكترونية، والإشعارات.</p>

<h2>الخطوة 3: أنشئ باقاتك</h2>

<p>انتقل إلى <strong>لوحة التحكم ← برنامج الموزّعين ← الباقات</strong> وأنشئ مستويات خدماتك. فكّر جيدًا فيما يميّز كل مستوى عن غيره:</p>

<ul>
  <li><strong>Starter</strong> (من 29 إلى 49 دولارًا شهريًا) — رقم واتساب واحد، و1,000 رسالة شهريًا، وروبوت محادثة أساسي</li>
  <li><strong>Growth</strong> (من 79 إلى 99 دولارًا شهريًا) — 3 أرقام، ورسائل غير محدودة، وردود بالذكاء الاصطناعي، وحملات</li>
  <li><strong>Agency</strong> (من 149 إلى 199 دولارًا شهريًا) — 10 أرقام، وعلامة بيضاء، ووصول للفريق، وحسابات فرعية</li>
</ul>

<p>حدّد السعر بناءً على القيمة التي تقدمها، لا على الميزات وحدها. فالمطعم الذي يوفّر 5 ساعات أسبوعيًا في الرد على رسائل واتساب يرى في الخدمة قيمة تفوق بكثير 49 دولارًا شهريًا.</p>

<h2>الخطوة 4: أنشئ روابط الدعوة</h2>

<p>انتقل إلى <strong>لوحة التحكم ← برنامج الموزّعين ← روابط الدعوة</strong> وأنشئ روابط فريدة لكل عميل أو حملة. عندما يسجّل العملاء عبر رابطك، يُربطون تلقائيًا بحساب الموزّع الخاص بك وتحصل على عمولات من مدفوعاتهم.</p>

<p>يمكنك أيضًا تحديد أيام تجريبية على روابط الدعوة، كأن تقدّم 14 يومًا مجانًا لتسهيل قرار التسجيل.</p>

<h2>الخطوة 5: تهيئة العملاء الجدد</h2>

<p>عملية تهيئة قوية تقلّل بشكل كبير من فقدان العملاء. ويجب أن تتضمن عملية التهيئة لديك:</p>

<ol>
  <li>مكالمة إعداد (من 30 إلى 45 دقيقة): ربط واتساب الخاص بهم، واستيراد جهات الاتصال، وإعداد أول روبوت محادثة</li>
  <li>مكتبة قوالب: قدّم من 5 إلى 10 مسارات جاهزة لروبوت المحادثة تناسب مجالهم</li>
  <li>الحملة الأولى: ساعدهم على إرسال أول رسالة جماعية إلى جهات الاتصال الحالية</li>
  <li>إعداد الذكاء الاصطناعي: اكتبوا معًا تعليمات النظام الخاصة بهم أثناء التهيئة</li>
  <li>مراجعة بعد 30 يومًا: راجع التحليلات وحسّن مسارات روبوت المحادثة</li>
</ol>

<h2>أين تجد العملاء</h2>

<ul>
  <li><strong>الأنشطة المحلية</strong> — المطاعم، وصالونات التجميل، والعيادات، والصالات الرياضية، ووكلاء العقارات. ادخل ومعك هاتفك، واعرض نموذجًا حيًا، وأغلق الصفقة في 20 دقيقة.</li>
  <li><strong>متاجر التجارة الإلكترونية</strong> — تحتاج إلى إشعارات الطلبات، واسترجاع السلال المتروكة، ودعم العملاء. قيمة عالية، ومن السهل إثبات العائد على الاستثمار.</li>
  <li><strong>الخدمات المهنية</strong> — المحامون، والمحاسبون، والاستشاريون. لديهم عملاء ذوو قيمة عالية وأدوات تواصل ضعيفة.</li>
  <li><strong>المؤسسات التعليمية</strong> — المدارس، ومراكز الدروس الخصوصية، والدورات الإلكترونية. إشعارات التسجيل، وتذكيرات الدفع، والتواصل مع الطلاب.</li>
  <li><strong>التواصل عبر LinkedIn</strong> — استهدف مديري العمليات، ومديري التسويق، وأصحاب الأعمال في المجالات التي تستهدفها.</li>
</ul>

<h2>استراتيجية الاحتفاظ بالعملاء</h2>

<p>لا قيمة للإيرادات الشهرية المتكررة إلا إذا بقي العملاء. احتفظ بعملائك على المدى الطويل من خلال:</p>
<ul>
  <li>إرسال «تقرير واتساب» شهري يعرض إحصاءات رسائلهم، ومرات تشغيل روبوت المحادثة، وردود الذكاء الاصطناعي</li>
  <li>اقتراح التحسينات بشكل استباقي: «يمكن إضافة قسم للأسعار إلى روبوت الأسئلة الشائعة لديكم»</li>
  <li>الاحتفاء بالنجاحات: «حققت حملتكم الأسبوع الماضي معدل فتح 94%!»</li>
  <li>سرعة الاستجابة: الرد على طلبات الدعم خلال ساعتين</li>
</ul>
`,

    fr: `
<p>L'automatisation WhatsApp est l'une des catégories SaaS à la croissance la plus rapide en 2026. Toute entreprise qui a une clientèle (restaurants, cliniques, agences immobilières, boutiques en ligne, établissements d'enseignement) a besoin d'automatiser WhatsApp, mais n'a pas les compétences techniques pour le mettre en place.</p>

<p>Ce manque, c'est votre opportunité.</p>

<h2>Le modèle revendeur expliqué</h2>

<p>En tant que revendeur WABEK, vous obtenez une licence de la plateforme à prix de gros et vous la revendez à vos clients sous votre propre marque. Vous fixez les prix, vous maîtrisez la relation client et vous gardez la marge. WABEK s'occupe de l'infrastructure, des mises à jour et du support technique.</p>

<p>C'est un modèle SaaS en marque blanche : vos clients ne voient jamais WABEK. Ils voient votre produit, votre marque, vos tarifs.</p>

<h2>Les chiffres</h2>

<p>Voyons des chiffres réalistes :</p>

<ul>
  <li>Votre coût de revendeur : X $/mois versés à WABEK (selon votre offre revendeur)</li>
  <li>Exemple de grille pour vos clients : Starter 49 $/mois, Growth 99 $/mois, Agency 199 $/mois</li>
  <li>20 clients à 79 $/mois en moyenne = <strong>1 580 $/mois</strong></li>
  <li>50 clients à 79 $/mois en moyenne = <strong>3 950 $/mois</strong></li>
  <li>100 clients à 79 $/mois en moyenne = <strong>7 900 $/mois</strong></li>
</ul>

<p>Une fois déduits votre coût de revendeur et le temps investi, il s'agit en grande partie d'un revenu passif. Les clients quittent rarement leurs outils d'automatisation WhatsApp, car le coût de changement est élevé : ils devraient reconstruire ailleurs leurs chatbots et leurs flux.</p>

<h2>Étape 1 : demandez l'accès revendeur</h2>

<p>Allez dans <strong>Tableau de bord → Revendeur</strong> et envoyez votre candidature. Vous devrez indiquer votre mode de paiement préféré et vos coordonnées de versement. Une fois votre demande approuvée par un administrateur de la plateforme, votre tableau de bord revendeur est activé.</p>

<h2>Étape 2 : configurez votre marque</h2>

<p>Allez dans <strong>Tableau de bord → Marque blanche</strong> et configurez :</p>
<ul>
  <li>Le nom et le logo de votre marque</li>
  <li>La couleur de marque (votre couleur d'accent principale)</li>
  <li>Un domaine personnalisé (par ex. app.youragency.com)</li>
  <li>Le favicon</li>
  <li>L'option pour masquer « Powered by WABEK »</li>
</ul>

<p>Vos clients verront votre nom, votre logo et vos couleurs partout : page de connexion, tableau de bord, e-mails, notifications.</p>

<h2>Étape 3 : créez vos offres</h2>

<p>Allez dans <strong>Tableau de bord → Revendeur → Offres</strong> et créez vos niveaux de service. Réfléchissez bien à ce qui distingue chaque niveau :</p>

<ul>
  <li><strong>Starter</strong> (29 à 49 $/mois) — 1 numéro WhatsApp, 1 000 messages/mois, chatbot de base</li>
  <li><strong>Growth</strong> (79 à 99 $/mois) — 3 numéros, messages illimités, réponses IA, campagnes</li>
  <li><strong>Agency</strong> (149 à 199 $/mois) — 10 numéros, marque blanche, accès équipe, sous-comptes</li>
</ul>

<p>Fixez vos prix en fonction de la valeur apportée, pas seulement des fonctionnalités. Pour un restaurant qui gagne 5 heures par semaine sur ses réponses WhatsApp, le service vaut bien plus que 49 $/mois.</p>

<h2>Étape 4 : générez des liens d'invitation</h2>

<p>Allez dans <strong>Tableau de bord → Revendeur → Liens d'invitation</strong> et créez des liens uniques pour chaque client ou campagne. Lorsque des clients s'inscrivent via votre lien, ils sont automatiquement rattachés à votre compte revendeur et vous touchez des commissions sur leurs paiements.</p>

<p>Vous pouvez aussi définir des jours d'essai sur les liens d'invitation, par exemple offrir 14 jours gratuits pour faciliter l'inscription.</p>

<h2>Étape 5 : l'onboarding des clients</h2>

<p>Un onboarding solide réduit considérablement l'attrition. Le vôtre devrait comprendre :</p>

<ol>
  <li>Un appel de configuration (30 à 45 minutes) : connecter leur WhatsApp, importer leurs contacts, configurer leur premier chatbot</li>
  <li>Une bibliothèque de modèles : fournir 5 à 10 flux de chatbot prêts à l'emploi adaptés à leur secteur</li>
  <li>Une première campagne : les aider à envoyer leur premier message en masse à leurs contacts existants</li>
  <li>La configuration de l'IA : rédiger ensemble leur prompt système pendant l'onboarding</li>
  <li>Un point à 30 jours : analyser les statistiques et optimiser les flux de chatbot</li>
</ol>

<h2>Où trouver des clients</h2>

<ul>
  <li><strong>Commerces de proximité</strong> — restaurants, salons, cliniques, salles de sport, agents immobiliers. Présentez-vous avec votre téléphone, faites une démo en direct et concluez en 20 minutes.</li>
  <li><strong>Boutiques en ligne</strong> — elles ont besoin de notifications de commande, de relance de paniers abandonnés et de support client. Forte valeur, ROI facile à démontrer.</li>
  <li><strong>Professions libérales et services</strong> — avocats, experts-comptables, consultants. Leurs clients ont une forte valeur et leurs outils de communication sont médiocres.</li>
  <li><strong>Établissements d'enseignement</strong> — écoles, centres de soutien scolaire, formations en ligne. Notifications d'inscription, rappels de paiement, communication avec les élèves.</li>
  <li><strong>Prospection sur LinkedIn</strong> — ciblez les responsables des opérations, les directeurs marketing et les dirigeants d'entreprise dans vos secteurs cibles.</li>
</ul>

<h2>Stratégie de fidélisation</h2>

<p>Le revenu mensuel récurrent n'a de valeur que si les clients restent. Fidélisez-les sur le long terme :</p>
<ul>
  <li>En envoyant un « Rapport WhatsApp » mensuel : statistiques de messages, déclenchements du chatbot, réponses IA</li>
  <li>En proposant des améliorations de manière proactive : « Votre chatbot FAQ pourrait intégrer une rubrique tarifs »</li>
  <li>En célébrant les réussites : « Votre campagne de la semaine dernière a obtenu 94 % de taux d'ouverture ! »</li>
  <li>En étant réactif : répondez aux demandes de support sous 2 heures</li>
</ul>
`,

    tr: `
<p>WhatsApp otomasyonu, 2026'nın en hızlı büyüyen SaaS kategorilerinden biri. Müşteri tabanı olan her işletmenin (restoranlar, klinikler, emlak ofisleri, e-ticaret mağazaları, eğitim kurumları) WhatsApp otomasyonuna ihtiyacı var; ancak çoğunun bunu kuracak teknik bilgisi yok.</p>

<p>İşte bu boşluk sizin iş fırsatınız.</p>

<h2>Bayilik Modeli Nasıl İşler?</h2>

<p>Bir WABEK bayisi olarak platformu toptan fiyatlarla lisanslar ve kendi markanız altında müşterilerinize yeniden satarsınız. Fiyatları siz belirler, müşteri ilişkisini siz yönetir ve kâr marjını siz alırsınız. Altyapı, güncellemeler ve teknik destek WABEK'e aittir.</p>

<p>Bu bir beyaz etiketli SaaS modelidir: müşterileriniz WABEK'i hiçbir zaman görmez. Sizin ürününüzü, markanızı ve fiyatlarınızı görürler.</p>

<h2>Ekonomik Tablo</h2>

<p>Gerçekçi rakamlara bakalım:</p>

<ul>
  <li>Bayilik maliyetiniz: WABEK'e aylık X $ (bayilik paketinize göre)</li>
  <li>Örnek müşteri fiyatları: Starter aylık 49 $, Growth aylık 99 $, Agency aylık 199 $</li>
  <li>Ortalama aylık 79 $'dan 20 müşteri = <strong>aylık 1.580 $</strong></li>
  <li>Ortalama aylık 79 $'dan 50 müşteri = <strong>aylık 3.950 $</strong></li>
  <li>Ortalama aylık 79 $'dan 100 müşteri = <strong>aylık 7.900 $</strong></li>
</ul>

<p>Bayilik maliyetiniz ve harcadığınız zaman düşüldükten sonra bu, büyük ölçüde pasif bir gelirdir. Müşteriler WhatsApp otomasyon araçlarını kolay kolay bırakmaz, çünkü geçiş maliyeti yüksektir: sohbet botlarını ve akışlarını başka bir yerde yeniden kurmaları gerekir.</p>

<h2>1. Adım: Bayilik Erişimi İçin Başvurun</h2>

<p><strong>Kontrol Paneli → Bayilik</strong> bölümüne gidin ve başvurunuzu gönderin. Tercih ettiğiniz ödeme yöntemini ve ödeme alma bilgilerinizi girmeniz gerekir. Bir platform yöneticisi onayladığında bayi paneliniz etkinleşir.</p>

<h2>2. Adım: Markanızı Kurun</h2>

<p><strong>Kontrol Paneli → Beyaz etiket</strong> bölümüne gidin ve şunları yapılandırın:</p>
<ul>
  <li>Marka adınız ve logonuz</li>
  <li>Marka renginiz (ana vurgu renginiz)</li>
  <li>Özel alan adı (ör. app.youragency.com)</li>
  <li>Favicon</li>
  <li>“Powered by WABEK” ibaresini gizleme seçeneği</li>
</ul>

<p>Müşterileriniz marka adınızı, logonuzu ve renklerinizi her yerde görür: giriş sayfası, panel, e-postalar, bildirimler.</p>

<h2>3. Adım: Paketlerinizi Oluşturun</h2>

<p><strong>Kontrol Paneli → Bayilik → Paketler</strong> bölümüne gidin ve hizmet seviyelerinizi oluşturun. Her seviyeyi neyin farklılaştırdığını dikkatle düşünün:</p>

<ul>
  <li><strong>Starter</strong> (aylık 29-49 $) — 1 WhatsApp numarası, ayda 1.000 mesaj, temel sohbet botu</li>
  <li><strong>Growth</strong> (aylık 79-99 $) — 3 numara, sınırsız mesaj, yapay zekâ yanıtları, kampanyalar</li>
  <li><strong>Agency</strong> (aylık 149-199 $) — 10 numara, beyaz etiket, ekip erişimi, alt hesaplar</li>
</ul>

<p>Fiyatı yalnızca özelliklere göre değil, sağlanan değere göre belirleyin. WhatsApp yanıtlarında haftada 5 saat tasarruf eden bir restoran için bu hizmet aylık 49 $'dan çok daha değerlidir.</p>

<h2>4. Adım: Davet Bağlantıları Oluşturun</h2>

<p><strong>Kontrol Paneli → Bayilik → Davet Bağlantıları</strong> bölümüne gidin ve her müşteri ya da kampanya için benzersiz bağlantılar oluşturun. Müşteriler bağlantınız üzerinden kaydolduğunda otomatik olarak bayi hesabınıza bağlanır ve ödemelerinden komisyon kazanırsınız.</p>

<p>Davet bağlantılarında deneme günleri de belirleyebilirsiniz; örneğin kayıt engelini düşürmek için 14 gün ücretsiz sunabilirsiniz.</p>

<h2>5. Adım: Müşteri Katılım Süreci</h2>

<p>Güçlü bir katılım (onboarding) süreci müşteri kaybını önemli ölçüde azaltır. Sürecinizde şunlar olmalı:</p>

<ol>
  <li>Kurulum görüşmesi (30-45 dakika) — WhatsApp'larını bağlayın, kişileri içe aktarın, ilk sohbet botunu yapılandırın</li>
  <li>Şablon kütüphanesi — sektörlerine uygun 5-10 hazır sohbet botu akışı sunun</li>
  <li>İlk kampanya — mevcut kişilerine ilk toplu mesajlarını göndermelerine yardımcı olun</li>
  <li>Yapay zekâ yapılandırması — sistem istemlerini katılım sürecinde birlikte yazın</li>
  <li>30. gün değerlendirmesi — analitiği inceleyin, sohbet botu akışlarını iyileştirin</li>
</ol>

<h2>Müşteri Nerede Bulunur?</h2>

<ul>
  <li><strong>Yerel işletmeler</strong> — Restoranlar, kuaförler, klinikler, spor salonları, emlakçılar. Telefonunuzla içeri girin, canlı bir demo gösterin ve 20 dakikada satışı kapatın.</li>
  <li><strong>E-ticaret mağazaları</strong> — Sipariş bildirimlerine, terk edilmiş sepetleri geri kazanmaya ve müşteri desteğine ihtiyaç duyarlar. Yüksek değerli, yatırım getirisini göstermesi kolay.</li>
  <li><strong>Profesyonel hizmetler</strong> — Avukatlar, muhasebeciler, danışmanlar. Müşteri değerleri yüksek, iletişim araçları ise zayıftır.</li>
  <li><strong>Eğitim kurumları</strong> — Okullar, dershaneler, çevrimiçi kurslar. Kayıt bildirimleri, ödeme hatırlatmaları, öğrenci iletişimi.</li>
  <li><strong>LinkedIn üzerinden erişim</strong> — Hedef sektörlerinizdeki operasyon müdürlerini, pazarlama direktörlerini ve işletme sahiplerini hedefleyin.</li>
</ul>

<h2>Müşteriyi Elde Tutma Stratejisi</h2>

<p>Aylık yinelenen gelir ancak müşteriler kalırsa değerlidir. Müşterilerinizi uzun vadede elde tutmak için:</p>
<ul>
  <li>Aylık “WhatsApp Raporu” gönderin — mesaj istatistiklerini, sohbet botu tetiklemelerini, yapay zekâ yanıtlarını gösterin</li>
  <li>Proaktif olarak iyileştirme önerin — “SSS sohbet botunuza bir fiyatlandırma bölümü eklenebilir”</li>
  <li>Başarıları kutlayın — “Geçen haftaki kampanyanız %94 açılma oranına ulaştı!”</li>
  <li>Hızlı yanıt verin — destek taleplerine 2 saat içinde dönün</li>
</ul>
`,
  },

  // ── POST 7: WHMCS Integration ──────────────────────────────────────
  'whmcs-whatsapp-integration-2026': {
    ar: `
<p>تتراوح معدلات فتح إشعارات البريد الإلكتروني لفواتير WHMCS وتذاكره بين 20 و30%، بينما تتجاوز معدلات فتح إشعارات واتساب للرسائل نفسها 95%. والفرق في الأثر على عملك كبير: دفعات أسرع، وفواتير متأخرة أقل، وعملاء أكثر رضا.</p>

<p>يرشدك هذا الدليل خلال تكامل WABEK مع WHMCS بالكامل، من التنزيل حتى إرسال أول رسالة فعلية.</p>

<h2>ما الذي يغطيه التكامل</h2>

<p>ترسل وحدة WABEK لنظام WHMCS إشعارات واتساب تلقائية عند 14 حدثًا:</p>

<ul>
  <li>إنشاء فاتورة جديدة</li>
  <li>دفع فاتورة (إيصال الدفع)</li>
  <li>تذكير بالفاتورة (قبل X أيام من موعد الاستحقاق)</li>
  <li>تحذير من تأخر الفاتورة</li>
  <li>فتح تذكرة دعم</li>
  <li>الرد على تذكرة دعم (من فريق العمل)</li>
  <li>إغلاق تذكرة دعم</li>
  <li>تقديم طلب جديد</li>
  <li>تفعيل خدمة</li>
  <li>إيقاف خدمة مؤقتًا</li>
  <li>إنهاء خدمة</li>
  <li>تذكير بانتهاء النطاق</li>
  <li>رسالة ترحيب بالعملاء الجدد</li>
  <li>رمز تحقق لمرة واحدة (OTP) لإعادة تعيين كلمة المرور</li>
</ul>

<p>يمكن ضبط كل نوع من الإشعارات على حدة، ففعّل فقط ما يناسب نشاطك.</p>

<h2>المتطلبات المسبقة</h2>

<ul>
  <li>WHMCS 8.0 أو أحدث</li>
  <li>حساب WABEK مع رقم واتساب مرتبط ونشط</li>
  <li>مفتاح API من WABEK (من لوحة التحكم ← مفاتيح API)</li>
  <li>PHP 7.4 أو أحدث على خادم WHMCS</li>
  <li>رقم هاتف صالح في ملف كل عميل على WHMCS</li>
</ul>

<h2>التثبيت</h2>

<h3>الخطوة 1: نزّل الإضافة</h3>
<p>نزّل <a href="/downloads/wabek-whmcs-addon.zip">wabek-whmcs-addon.zip</a> (يتوفر الرابط أيضًا في <strong>لوحة التحكم ← WHMCS</strong>). يحتوي الملف على وحدة إضافية واحدة لنظام WHMCS، ولم يعد هناك ملف hooks منفصل يجب رفعه، إذ تسجّل الإضافة الـ hooks الخاصة بها بنفسها.</p>

<h3>الخطوة 2: ارفعها إلى المجلد الجذر لنظام WHMCS</h3>
<p>فكّ ضغط الملف وارفع المجلد <code>modules</code> إلى المجلد الجذر لنظام WHMCS (عبر FTP أو مدير الملفات في الاستضافة)، بحيث يصبح هذا الملف موجودًا:</p>
<pre dir="ltr">&lt;whmcs-root&gt;/modules/addons/wabek/wabek.php</pre>
<p>إذا كنت تستخدم ملف hook القديم من WABEK (<code dir="ltr">includes/hooks/wabek_notifications.php</code>)، فاحذفه حتى لا تُرسل الإشعارات مرتين.</p>

<h3>الخطوة 3: فعّل الإضافة</h3>
<p>في لوحة إدارة WHMCS انتقل إلى <strong>System Settings → Addon Modules</strong>، وابحث عن <strong>WABEK WhatsApp</strong> واضغط <strong>Activate</strong>. ثم اضغط <strong>Configure</strong> وامنح صلاحية الوصول لمجموعات أدوار المسؤولين التي ستستخدمها.</p>

<h3>الخطوة 4: الصق مفتاح API واختبر الاتصال</h3>
<p>أنشئ مفتاح API من <strong>WABEK ← لوحة التحكم ← مفاتيح API</strong>. وفي WHMCS افتح <strong>Addons → WABEK WhatsApp → Settings</strong>، والصق المفتاح، واضغط <strong>Test connection</strong>، ثم أرسل رسالة تجريبية إلى رقمك.</p>

<h3>الخطوة 5: اضبط الإشعارات</h3>
<p>افتح تبويب <strong>Notifications</strong> (الإشعارات). ولكل حدث:</p>
<ul>
  <li>فعّل الإشعار أو عطّله</li>
  <li>عدّل النصين الإنجليزي والعربي (مع حقول الدمج مثل <code>{client_name}</code> و<code>{invoice_total}</code> و<code>{invoice_url}</code>)</li>
  <li>حدّد اختياريًا اسم قالب واتساب معتمد، يُستخدم عندما يكون العميل خارج نافذة الأربع والعشرين ساعة</li>
</ul>

<h2>قوالب الرسائل</h2>

<p>يدعم كل قالب المتغيرات الديناميكية. إليك المتغيرات المتاحة وأمثلة على قوالب لأهم الإشعارات:</p>

<h3>إنشاء فاتورة</h3>
<pre>مرحبًا {{client_name}}،

تم إصدار فاتورة جديدة لحسابك:

الفاتورة رقم {{invoice_id}}
المبلغ: {{invoice_amount}} {{currency}}
تاريخ الاستحقاق: {{due_date}}

ادفع من هنا: {{invoice_url}}

— {{company_name}}</pre>

<h3>استلام الدفعة</h3>
<pre>✅ تم تأكيد الدفع يا {{client_name}}!

تم دفع الفاتورة رقم {{invoice_id}} بقيمة {{invoice_amount}} {{currency}} بنجاح.

شكرًا لك على الدفع. الإيصال متاح في منطقة العملاء الخاصة بك.

— {{company_name}}</pre>

<h3>فتح تذكرة</h3>
<pre>🎫 تم استلام التذكرة رقم {{ticket_id}}

مرحبًا {{client_name}}، استلمنا تذكرة الدعم الخاصة بك:

الموضوع: {{ticket_subject}}

سيرد فريقنا خلال {{reply_time}}، وستصلك رسالة هنا عند الرد.

— دعم {{company_name}}</pre>

<h3>انتهاء النطاق</h3>
<pre>⚠️ نطاقك على وشك الانتهاء

مرحبًا {{client_name}}،

ينتهي نطاقك {{domain_name}} خلال {{days_until_expiry}} يومًا ({{expiry_date}}).

جدّده الآن حتى لا تفقده: {{renewal_url}}

— {{company_name}}</pre>

<h2>تسجيل الدخول برمز OTP عبر واتساب</h2>

<p>تدعم وحدة WABEK لنظام WHMCS أيضًا تسجيل الدخول برمز تحقق لمرة واحدة (OTP) عبر واتساب. وعند تفعيلها، يمكن للعملاء تسجيل الدخول بإدخال رقم الهاتف واستلام رمز من 6 أرقام على واتساب بدلًا من استخدام كلمة المرور.</p>

<p>للتفعيل: انتقل إلى إعدادات إضافة WABEK ← تبويب OTP ← فعّل WhatsApp OTP ← اضبط مدة صلاحية الرمز.</p>

<p>تجربة العميل: يُدخل رقم الهاتف ← يستلم رسالة واتساب فيها الرمز ← يُدخل الرمز ← يسجّل الدخول. لا تذاكر دعم لإعادة تعيين كلمة المرور، ولا بيانات دخول منسية.</p>

<h2>الاختبار قبل التشغيل الفعلي</h2>

<p>اختبر دائمًا قبل التفعيل للعملاء الحقيقيين:</p>
<ol>
  <li>أنشئ حساب عميل تجريبيًا في WHMCS برقم هاتفك</li>
  <li>أنشئ فاتورة تجريبية لهذا العميل</li>
  <li>تحقق من وصول إشعار واتساب بالمحتوى الصحيح</li>
  <li>اختبر كل نوع من الإشعارات التي تنوي تفعيلها</li>
</ol>

<h2>حل المشكلات الشائعة</h2>

<ul>
  <li><strong>الرسائل لا تُرسل</strong> — تحقق من صحة مفتاح API ومن أن رقم واتساب متصل في WABEK</li>
  <li><strong>العميل لا يستلم الرسائل</strong> — تأكد من وجود رقم هاتف صالح مع رمز الدولة في ملف العميل على WHMCS</li>
  <li><strong>متغيرات القوالب لا تُستبدل</strong> — ابحث عن أخطاء إملائية في أسماء المتغيرات، فهي حساسة لحالة الأحرف</li>
  <li><strong>الوحدة لا تظهر في قائمة الإضافات</strong> — تحقق من صلاحيات الملفات ومن أن المجلد <code dir="ltr">wabek/</code> في المكان الصحيح</li>
</ul>

<h2>النتائج المتوقعة</h2>

<p>يشير مشغّلو WHMCS الذين يستخدمون إشعارات واتساب باستمرار إلى ما يلي:</p>
<ul>
  <li><strong>انخفاض الفواتير المتأخرة بنسبة 35 إلى 45%</strong> — يدفع العملاء أسرع عند تذكيرهم عبر واتساب مقارنةً بالبريد الإلكتروني</li>
  <li><strong>تذاكر أقل بكثير من نوع «لم يصلني البريد»</strong> — رسائل واتساب تُقرأ فعلًا</li>
  <li><strong>احتفاظ أعلى بالعملاء</strong> — يشعر العملاء بتفاعل أكبر عندما يكون التواصل عبر قناتهم المفضلة</li>
</ul>
`,

    fr: `
<p>Les taux d'ouverture des notifications par e-mail pour les factures et les tickets WHMCS tournent autour de 20 à 30 %. Pour les mêmes messages envoyés sur WhatsApp, ils dépassent 95 %. L'impact sur votre activité est spectaculaire : paiements plus rapides, moins de factures impayées, clients plus satisfaits.</p>

<p>Ce guide vous accompagne dans toute l'intégration WABEK-WHMCS, du téléchargement jusqu'au premier message en production.</p>

<h2>Ce que couvre l'intégration</h2>

<p>Le module WHMCS de WABEK envoie des notifications WhatsApp automatiques pour 14 événements :</p>

<ul>
  <li>Nouvelle facture créée</li>
  <li>Facture payée (reçu de paiement)</li>
  <li>Rappel de facture (X jours avant l'échéance)</li>
  <li>Avertissement de facture en retard</li>
  <li>Ticket de support ouvert</li>
  <li>Réponse à un ticket de support (par l'équipe)</li>
  <li>Ticket de support fermé</li>
  <li>Nouvelle commande passée</li>
  <li>Service activé</li>
  <li>Service suspendu</li>
  <li>Service résilié</li>
  <li>Rappel d'expiration de domaine</li>
  <li>Message de bienvenue pour les nouveaux clients</li>
  <li>Code OTP de réinitialisation du mot de passe</li>
</ul>

<p>Chaque type de notification se configure individuellement : activez uniquement celles qui ont du sens pour votre activité.</p>

<h2>Prérequis</h2>

<ul>
  <li>WHMCS 8.0 ou supérieur</li>
  <li>Un compte WABEK avec une instance WhatsApp active</li>
  <li>Une clé API WABEK (depuis Tableau de bord → Clés API)</li>
  <li>PHP 7.4+ sur votre serveur WHMCS</li>
  <li>Des clients avec un numéro de téléphone valide dans leur profil WHMCS</li>
</ul>

<h2>Installation</h2>

<h3>Étape 1 : téléchargez l'addon</h3>
<p>Téléchargez <a href="/downloads/wabek-whmcs-addon.zip">wabek-whmcs-addon.zip</a> (également accessible depuis <strong>Tableau de bord → WHMCS</strong>). Il contient un seul module addon WHMCS : il n'y a plus de fichier de hooks séparé à téléverser, l'addon enregistre lui-même ses hooks.</p>

<h3>Étape 2 : téléversez-le à la racine de WHMCS</h3>
<p>Décompressez le fichier et téléversez le dossier <code>modules</code> dans le répertoire racine de WHMCS (par FTP ou via le gestionnaire de fichiers de votre hébergeur), de sorte que ce fichier existe :</p>
<pre>&lt;whmcs-root&gt;/modules/addons/wabek/wabek.php</pre>
<p>Si vous utilisiez l'ancien fichier hook de WABEK (<code>includes/hooks/wabek_notifications.php</code>), supprimez-le pour que les notifications ne soient pas envoyées en double.</p>

<h3>Étape 3 : activez l'addon</h3>
<p>Dans l'administration WHMCS, allez dans <strong>System Settings → Addon Modules</strong>, repérez <strong>WABEK WhatsApp</strong> et cliquez sur <strong>Activate</strong>. Cliquez ensuite sur <strong>Configure</strong> et donnez l'accès aux groupes de rôles administrateurs qui doivent l'utiliser.</p>

<h3>Étape 4 : collez votre clé API et testez la connexion</h3>
<p>Créez une clé API dans <strong>WABEK → Tableau de bord → Clés API</strong>. Dans WHMCS, ouvrez <strong>Addons → WABEK WhatsApp → Settings</strong>, collez la clé, cliquez sur <strong>Test connection</strong>, puis envoyez un message de test à votre propre numéro.</p>

<h3>Étape 5 : configurez les notifications</h3>
<p>Ouvrez l'onglet <strong>Notifications</strong>. Pour chaque événement :</p>
<ul>
  <li>Activez ou désactivez la notification</li>
  <li>Modifiez les textes en anglais et en arabe (champs de fusion tels que <code>{client_name}</code>, <code>{invoice_total}</code>, <code>{invoice_url}</code>)</li>
  <li>Indiquez éventuellement le nom d'un modèle WhatsApp approuvé, utilisé lorsque le client est en dehors de la fenêtre de 24 heures</li>
</ul>

<h2>Modèles de messages</h2>

<p>Chaque modèle prend en charge des variables dynamiques. Voici les variables disponibles et des exemples de modèles pour les principales notifications :</p>

<h3>Facture créée</h3>
<pre>Bonjour {{client_name}},

Une nouvelle facture a été émise pour votre compte :

Facture n° {{invoice_id}}
Montant : {{invoice_amount}} {{currency}}
Échéance : {{due_date}}

Payer ici : {{invoice_url}}

— {{company_name}}</pre>

<h3>Paiement reçu</h3>
<pre>✅ Paiement confirmé, {{client_name}} !

La facture n° {{invoice_id}} d'un montant de {{invoice_amount}} {{currency}} a bien été réglée.

Merci pour votre paiement. Votre reçu est disponible dans votre espace client.

— {{company_name}}</pre>

<h3>Ticket ouvert</h3>
<pre>🎫 Ticket n° {{ticket_id}} reçu

Bonjour {{client_name}}, nous avons bien reçu votre ticket de support :

Objet : {{ticket_subject}}

Notre équipe vous répondra sous {{reply_time}}. Vous serez prévenu ici dès que nous aurons répondu.

— Support {{company_name}}</pre>

<h3>Expiration de domaine</h3>
<pre>⚠️ Votre domaine expire bientôt

Bonjour {{client_name}},

Votre domaine {{domain_name}} expire dans {{days_until_expiry}} jours ({{expiry_date}}).

Renouvelez-le dès maintenant pour ne pas le perdre : {{renewal_url}}

— {{company_name}}</pre>

<h2>Connexion par OTP WhatsApp</h2>

<p>Le module WHMCS de WABEK prend aussi en charge la connexion par OTP (mot de passe à usage unique) via WhatsApp. Une fois l'option activée, les clients peuvent se connecter en saisissant leur numéro de téléphone et en recevant un code à 6 chiffres sur WhatsApp, au lieu d'utiliser un mot de passe.</p>

<p>Pour l'activer : allez dans les paramètres de l'addon WABEK → onglet OTP → activez WhatsApp OTP → configurez la durée de validité du code.</p>

<p>Côté client : saisie du numéro de téléphone → réception d'un message WhatsApp avec le code → saisie du code → connecté. Plus de tickets de réinitialisation de mot de passe, plus d'identifiants oubliés.</p>

<h2>Tester avant la mise en service</h2>

<p>Testez toujours avant d'activer les notifications pour vos vrais clients :</p>
<ol>
  <li>Créez un compte client de test dans WHMCS avec votre propre numéro de téléphone</li>
  <li>Générez une facture de test pour ce client</li>
  <li>Vérifiez que la notification WhatsApp arrive avec le bon contenu</li>
  <li>Testez chaque type de notification que vous prévoyez d'activer</li>
</ol>

<h2>Dépannage courant</h2>

<ul>
  <li><strong>Les messages ne partent pas</strong> — vérifiez que votre clé API est correcte et que votre instance WhatsApp est connectée dans WABEK</li>
  <li><strong>Le client ne reçoit pas les messages</strong> — vérifiez que le client a un numéro de téléphone valide, avec l'indicatif du pays, dans son profil WHMCS</li>
  <li><strong>Les variables des modèles ne sont pas remplacées</strong> — cherchez les fautes de frappe dans les noms de variables : ils sont sensibles à la casse</li>
  <li><strong>Le module n'apparaît pas dans la liste des addons</strong> — vérifiez les permissions des fichiers et que le dossier wabek/ se trouve au bon endroit</li>
</ul>

<h2>Les résultats à attendre</h2>

<p>Les exploitants WHMCS qui utilisent les notifications WhatsApp constatent régulièrement :</p>
<ul>
  <li><strong>35 à 45 % de factures en retard en moins</strong> — les clients paient plus vite quand le rappel arrive sur WhatsApp plutôt que par e-mail</li>
  <li><strong>Nettement moins de tickets « Je n'ai pas reçu l'e-mail »</strong> — les messages WhatsApp sont réellement lus</li>
  <li><strong>Une meilleure fidélisation</strong> — les clients se sentent plus impliqués quand la communication passe par leur canal préféré</li>
</ul>
`,

    tr: `
<p>WHMCS faturaları ve destek talepleri için e-posta bildirimlerinin açılma oranları %20-30 civarında seyrediyor. Aynı mesajlar için WhatsApp bildirimlerinin açılma oranı ise %95'in üzerinde. İşinize etkisi çarpıcı: daha hızlı ödemeler, daha az gecikmiş fatura, daha memnun müşteriler.</p>

<p>Bu rehber, WABEK-WHMCS entegrasyonunu indirmeden ilk canlı mesaja kadar adım adım anlatıyor.</p>

<h2>Entegrasyon Neleri Kapsıyor?</h2>

<p>WABEK'in WHMCS modülü 14 olay için otomatik WhatsApp bildirimleri gönderir:</p>

<ul>
  <li>Yeni fatura oluşturuldu</li>
  <li>Fatura ödendi (ödeme makbuzu)</li>
  <li>Fatura hatırlatması (vadeden X gün önce)</li>
  <li>Gecikmiş fatura uyarısı</li>
  <li>Destek talebi açıldı</li>
  <li>Destek talebi yanıtlandı (personel tarafından)</li>
  <li>Destek talebi kapatıldı</li>
  <li>Yeni sipariş verildi</li>
  <li>Hizmet etkinleştirildi</li>
  <li>Hizmet askıya alındı</li>
  <li>Hizmet sonlandırıldı</li>
  <li>Alan adı süre sonu hatırlatması</li>
  <li>Yeni müşteriler için hoş geldin mesajı</li>
  <li>Şifre sıfırlama OTP'si</li>
</ul>

<p>Her bildirim türü ayrı ayrı yapılandırılabilir; yalnızca işletmeniz için anlamlı olanları etkinleştirin.</p>

<h2>Ön Koşullar</h2>

<ul>
  <li>WHMCS 8.0 veya üzeri</li>
  <li>Etkin bir WhatsApp hesabı bağlı WABEK hesabı</li>
  <li>WABEK API anahtarı (Kontrol Paneli → API anahtarları bölümünden)</li>
  <li>WHMCS sunucunuzda PHP 7.4+</li>
  <li>Müşterilerin WHMCS profillerinde geçerli bir telefon numarası olmalı</li>
</ul>

<h2>Kurulum</h2>

<h3>1. Adım: Eklentiyi İndirin</h3>
<p><a href="/downloads/wabek-whmcs-addon.zip">wabek-whmcs-addon.zip</a> dosyasını indirin (bağlantı <strong>Kontrol Paneli → WHMCS</strong> bölümünde de bulunur). Dosya tek bir WHMCS eklenti modülü içerir; artık ayrıca yüklenecek bir hooks dosyası yoktur, eklenti kendi hook'larını kendisi kaydeder.</p>

<h3>2. Adım: WHMCS Kök Dizinine Yükleyin</h3>
<p>Dosyayı açın ve <code>modules</code> klasörünü WHMCS kök dizininize yükleyin (FTP veya hosting dosya yöneticiniz aracılığıyla); sonuçta şu dosya bulunmalıdır:</p>
<pre>&lt;whmcs-root&gt;/modules/addons/wabek/wabek.php</pre>
<p>Eski WABEK hook dosyasını (<code>includes/hooks/wabek_notifications.php</code>) kullandıysanız, bildirimlerin iki kez gönderilmemesi için silin.</p>

<h3>3. Adım: Eklentiyi Etkinleştirin</h3>
<p>WHMCS yönetim panelinde <strong>System Settings → Addon Modules</strong> bölümüne gidin, <strong>WABEK WhatsApp</strong> modülünü bulun ve <strong>Activate</strong> düğmesine tıklayın. Ardından <strong>Configure</strong> düğmesine tıklayın ve modülü kullanacak yönetici rol gruplarına erişim verin.</p>

<h3>4. Adım: API Anahtarınızı Yapıştırın ve Bağlantıyı Test Edin</h3>
<p><strong>WABEK → Kontrol Paneli → API anahtarları</strong> bölümünde bir API anahtarı oluşturun. WHMCS'de <strong>Addons → WABEK WhatsApp → Settings</strong> sayfasını açın, anahtarı yapıştırın, <strong>Test connection</strong> düğmesine tıklayın ve ardından kendi numaranıza bir test mesajı gönderin.</p>

<h3>5. Adım: Bildirimleri Yapılandırın</h3>
<p><strong>Notifications</strong> (Bildirimler) sekmesini açın. Her olay için:</p>
<ul>
  <li>Bildirimi etkinleştirin veya devre dışı bırakın</li>
  <li>İngilizce ve Arapça metinleri düzenleyin (<code>{client_name}</code>, <code>{invoice_total}</code>, <code>{invoice_url}</code> gibi birleştirme alanlarıyla)</li>
  <li>İsteğe bağlı olarak, müşteri 24 saatlik pencerenin dışındayken kullanılacak onaylı bir WhatsApp şablon adı belirleyin</li>
</ul>

<h2>Mesaj Şablonları</h2>

<p>Her şablon dinamik değişkenleri destekler. Kullanılabilir değişkenler ve temel bildirimler için örnek şablonlar:</p>

<h3>Fatura Oluşturuldu</h3>
<pre>Merhaba {{client_name}},

Hesabınız için yeni bir fatura oluşturuldu:

Fatura No: {{invoice_id}}
Tutar: {{invoice_amount}} {{currency}}
Son Ödeme Tarihi: {{due_date}}

Buradan ödeyin: {{invoice_url}}

— {{company_name}}</pre>

<h3>Ödeme Alındı</h3>
<pre>✅ Ödemeniz Onaylandı, {{client_name}}!

{{invoice_amount}} {{currency}} tutarındaki {{invoice_id}} numaralı fatura başarıyla ödendi.

Ödemeniz için teşekkür ederiz. Makbuzunuz müşteri alanınızda mevcut.

— {{company_name}}</pre>

<h3>Destek Talebi Açıldı</h3>
<pre>🎫 {{ticket_id}} Numaralı Talep Alındı

Merhaba {{client_name}}, destek talebinizi aldık:

Konu: {{ticket_subject}}

Ekibimiz {{reply_time}} içinde yanıt verecek. Yanıtladığımızda buradan bilgilendirileceksiniz.

— {{company_name}} Destek</pre>

<h3>Alan Adı Süre Sonu</h3>
<pre>⚠️ Alan Adınızın Süresi Dolmak Üzere

Merhaba {{client_name}},

{{domain_name}} alan adınızın süresi {{days_until_expiry}} gün sonra ({{expiry_date}}) doluyor.

Alan adınızı kaybetmemek için hemen yenileyin: {{renewal_url}}

— {{company_name}}</pre>

<h2>WhatsApp OTP ile Giriş</h2>

<p>WABEK WHMCS modülü, WhatsApp üzerinden OTP (tek kullanımlık şifre) ile girişi de destekler. Etkinleştirildiğinde müşteriler, şifre kullanmak yerine telefon numaralarını girip WhatsApp'tan 6 haneli bir kod alarak giriş yapabilir.</p>

<p>Etkinleştirmek için: WABEK eklenti ayarları → OTP sekmesi → WhatsApp OTP'yi etkinleştirin → kodun geçerlilik süresini ayarlayın.</p>

<p>Müşteri deneyimi: Telefon numarasını girer → kodu içeren WhatsApp mesajını alır → kodu girer → giriş yapar. Şifre sıfırlama talepleri de unutulan kimlik bilgileri de ortadan kalkar.</p>

<h2>Canlıya Almadan Önce Test</h2>

<p>Gerçek müşteriler için etkinleştirmeden önce mutlaka test edin:</p>
<ol>
  <li>WHMCS'de kendi telefon numaranızla bir test müşteri hesabı oluşturun</li>
  <li>Bu müşteri için bir test faturası oluşturun</li>
  <li>WhatsApp bildiriminin doğru içerikle ulaştığını doğrulayın</li>
  <li>Etkinleştirmeyi planladığınız her bildirim türünü test edin</li>
</ol>

<h2>Sık Karşılaşılan Sorunlar</h2>

<ul>
  <li><strong>Mesajlar gönderilmiyor</strong> — API anahtarınızın doğru olduğunu ve WhatsApp hesabınızın WABEK'te bağlı olduğunu kontrol edin</li>
  <li><strong>Müşteri mesajları almıyor</strong> — Müşterinin WHMCS profilinde ülke koduyla birlikte geçerli bir telefon numarası olduğunu kontrol edin</li>
  <li><strong>Şablon değişkenleri değiştirilmiyor</strong> — Değişken adlarında yazım hatası olup olmadığını kontrol edin; büyük/küçük harfe duyarlıdırlar</li>
  <li><strong>Modül eklenti listesinde görünmüyor</strong> — Dosya izinlerini ve wabek/ klasörünün doğru konumda olduğunu kontrol edin</li>
</ul>

<h2>Bekleyebileceğiniz Sonuçlar</h2>

<p>WhatsApp bildirimlerini kullanan WHMCS işletmecileri düzenli olarak şunları bildiriyor:</p>
<ul>
  <li><strong>Gecikmiş faturalarda %35-45 azalma</strong> — Müşteriler, e-posta yerine WhatsApp'tan hatırlatıldıklarında daha hızlı ödüyor</li>
  <li><strong>“E-postayı almadım” taleplerinde belirgin düşüş</strong> — WhatsApp mesajları gerçekten okunuyor</li>
  <li><strong>Daha yüksek müşteri bağlılığı</strong> — İletişim tercih ettikleri kanaldan yapıldığında müşteriler kendilerini daha bağlı hissediyor</li>
</ul>
`,
  },
}

export function getPostContent(slug: string, lang: string): string | null {
  if (lang === 'en') return null // use original content
  return blogTranslations[slug]?.[lang] || null
}

/** Words in an HTML fragment (tags and entities stripped). */
export function wordCount(html: string): number {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&[#a-z0-9]+;/gi, ' ')
  return text.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length
}

/** Reading time of the text actually shown, in minutes (≈ 200 words a minute). */
export function readMinutes(html: string): number {
  return Math.max(1, Math.round(wordCount(html) / 200))
}

/** Below this share of the English word count a translation is a summary, not the article. */
export const FULL_TRANSLATION_MIN_RATIO = 0.5

/**
 * Whether the post is available as a full article in `lang`: always for
 * English; for ar/fr/tr only when the translation has at least half the
 * English word count (a shorter translation is treated as a summary).
 */
export function isFullTranslation(slug: string, lang: string, englishHtml: string): boolean {
  if (lang === 'en') return true
  const tr = blogTranslations[slug]?.[lang]
  if (!tr) return false
  return wordCount(tr) >= FULL_TRANSLATION_MIN_RATIO * wordCount(englishHtml)
}
