---
title: "مفاتيح المنصّة"
description: "كيف يدير مدير المنصّة مفاتيح Meta وGoogle والذكاء الاصطناعي وخدمة الصوت من لوحة الإدارة، وما الذي يُضبط لدى كل مزوّد."
section: security
order: 4
slug: security/platform-keys
---

# مفاتيح المنصّة

صفحة **مفاتيح المنصّة** (**الإدارة ← الإعدادات ← مفاتيح المنصّة**، `/admin/platform-keys`) تجمع مفاتيح تطبيقات المنصّة الخاصة لدى المزوّدين الخارجيين. كان كل مفتاح منها يُضبط سابقًا كمتغيّر بيئة على الخادم مع إعادة نشر الموقع.

> **من يراها:** مدير المنصّة فقط. لا يستطيع العملاء ولا أعضاء الفرق ولا حسابات الموزّعين فتح هذه الصفحة. أمّا مفاتيح العملاء الخاصة (رقم Twilio الخاص بهم، ومتجرهم، وتطبيق Meta الخاص برقم مربوط يدويًا) فتبقى في لوحة تحكمهم.

## كيف يُختار المفتاح

لكل مفتاح في الصفحة:

1. تُستخدم أولًا **القيمة المحفوظة في الصفحة**.
2. وإلا يُستخدم **متغيّر البيئة** الذي يحمل الاسم نفسه.
3. وإلا يكون المفتاح **غير موجود**، وتُظهر الميزة التي تحتاجه أنها غير مُعدّة.

بجانب كل مفتاح شارة تبيّن مصدر قيمته الفعّالة: **لوحة التحكم** أو **متغيّر بيئة** أو **غير موجود**. للعودة إلى متغيّر البيئة اضغط **حذف** على المفتاح.

تصل التغييرات إلى كل الخوادم خلال 30 ثانية، ولا حاجة إلى إعادة النشر.

## كيف تُحمى المفاتيح

- تُحفظ القيم **مشفّرة** (AES-256-GCM) بمفتاح الخادم `RESELLER_SECRETS_KEY`، وهو المفتاح نفسه الذي يحمي أسرار الدفع الخاصة بالموزّعين. وترتبط كل قيمة باسم مفتاحها، فلا يمكن نسخها إلى مفتاح آخر.
- **لا تُرسَل القيمة المحفوظة إلى المتصفح أبدًا**؛ تعرض الصفحة `••••` وآخر 4 أحرف فقط.
- يُسجَّل كل حفظ وحذف واختبار في **سجلات الإدارة** باسم المفتاح فقط، دون القيمة.
- إذا لم يُضبط `RESELLER_SECRETS_KEY` تنبّهك الصفحة: تُشفَّر القيم حينها بمفتاح مشتق من سرّ JWT، وتغيير ذلك السرّ يجعلها غير مقروءة. اضبط `RESELLER_SECRETS_KEY` ‏(`openssl rand -hex 32`) وأبقِه ثابتًا.

أسرار البنية الأساسية لا تُدار من هذه الصفحة وتبقى في متغيّرات البيئة فقط: قاعدة البيانات (Supabase)، وJWT، و`RESELLER_SECRETS_KEY`، و`CRON_SECRET`، وStripe، وإشعارات الجوال (APNs وFCM)، وNetlify. أما مفاتيح إشعارات المتصفح (VAPID) فتُنشأ من الإدارة ← الإعدادات ← التكاملات، وبيانات SMTP من الإدارة ← الإعدادات ← البريد.

## المزوّدون في الصفحة

| المزوّد | المفاتيح | الاستخدام |
|---|---|---|
| Meta | `META_APP_ID` و`META_APP_SECRET` و`META_CONFIG_ID` و`WHATSAPP_WEBHOOK_VERIFY_TOKEN`؛ واختياريًا `META_CHANNELS_APP_ID` و`META_CHANNELS_APP_SECRET` و`META_CHANNELS_VERIFY_TOKEN` | التسجيل المضمّن في واتساب، وwebhooks لـ Cloud API والتحقق من توقيعها، ونماذج WhatsApp Flows، وMessenger وInstagram |
| ملف Google التجاري | `GOOGLE_BUSINESS_CLIENT_ID` و`GOOGLE_BUSINESS_CLIENT_SECRET` | مراجعات Google |
| تقويم Google | `GOOGLE_CALENDAR_CLIENT_ID` و`GOOGLE_CALENDAR_CLIENT_SECRET` | مزامنة المواعيد |
| جداول Google | `GOOGLE_SHEETS_CLIENT_ID` و`GOOGLE_SHEETS_CLIENT_SECRET` | مزامنة الجداول بتسجيل الدخول من Google |
| OpenAI | `OPENAI_API_KEY` | تفريغ الرسائل الصوتية، وقراءة الإيصالات والصور |
| Anthropic | `ANTHROPIC_API_KEY` | البديل لميزات الذكاء الاصطناعي وأدوات SEO |
| DeepSeek | `DEEPSEEK_API_KEY` | مزوّد الذكاء الاصطناعي الافتراضي عندما لا يُحفظ مفتاح في **إعدادات الذكاء الاصطناعي** |
| تحويل الكلام إلى نص | `AI_STT_BASE_URL` و`AI_STT_API_KEY` | أي خدمة متوافقة مع Whisper عند غياب مفتاح OpenAI |
| خدمة الصوت بالذكاء الاصطناعي | `VOICE_SERVICE_URL` و`VOICE_SERVICE_SECRET` | بوت الهاتف الفوري وفيديوهات التراكب |
| تطبيقات المتاجر والمحاسبة | معرّف العميل وسرّه لـ Salla وZid وXero وQuickBooks وFoodics وZoho؛ وأسرار webhooks لـ Salla وZid وبوسطة | زر **ربط** في تكاملات العملاء |
| فوترة Google Play | `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (مفتاح JSON الكامل لحساب الخدمة، يُلصق على عدة أسطر؛ بعد الحفظ يظهر `client_email` فقط) | التحقق من اشتراكات Android داخل التطبيق والإشعارات الفورية من Google Play |

يبقى المفتاح المحفوظ في **إعدادات الذكاء الاصطناعي** متقدّمًا على `DEEPSEEK_API_KEY` للمزوّد الرئيسي.

## روابط تلصقها لدى المزوّد

تعرض بطاقة كل مزوّد الروابط التي يطلبها، مبنية على عنوان موقعك (`NEXT_PUBLIC_APP_URL`)، ولكل رابط زر نسخ:

- **Meta:** رابط استدعاء webhook واتساب (`/api/whatsapp/webhook`)، ورابط استدعاء webhook ‏Messenger / Instagram ‏(`/api/channels/webhooks/meta`)، وروابط إعادة توجيه OAuth للتسجيل في واتساب ولـ Messenger / Instagram، ونطاق التطبيق.
- **Google:** رابط إعادة التوجيه المعتمد لكل عميل OAuth.
- **خدمة الصوت:** قيمة `APP_URL` التي تُضبط على الخدمة.
- **تطبيقات المتاجر والمحاسبة:** رابط إعادة التوجيه لكل تطبيق.
- **فوترة Google Play:** عنوان دفع Pub/Sub للإشعارات الفورية للمطوّرين (`/api/billing/google-notifications`).

إذا لم يُضبط `NEXT_PUBLIC_APP_URL` تنبّهك الصفحة إلى أن الروابط تستخدم النطاق الافتراضي.

## رموز التحقق والأسرار المشتركة

لـ `WHATSAPP_WEBHOOK_VERIFY_TOKEN` و`META_CHANNELS_VERIFY_TOKEN` و`VOICE_SERVICE_SECRET` اضغط **توليد** لإنشاء قيمة عشوائية في متصفحك. **انسخها قبل الحفظ**، فبعد الحفظ لن تظهر إلا مخفيّة. الصق القيمة نفسها لدى المزوّد (رمز التحقق في webhook ‏Meta) أو على خدمة الصوت.

## أزرار الاختبار

لكل بطاقة لها فحص مباشر خفيف زر **اختبار**. يستخدم الاختبار المفاتيح الفعّالة دون أن يعرضها:

| المزوّد | الفحص |
|---|---|
| Meta | يقرأ التطبيق برمز وصول التطبيق، ويفحص أيضًا تطبيق Messenger / Instagram المنفصل إن وُجد |
| Google (الثلاثة) | يطلب من نقطة الرموز في Google التحقق من عميل OAuth |
| OpenAI وAnthropic وDeepSeek | يسرد النماذج المتاحة للمفتاح |
| خدمة الصوت | يستدعي `/health` في الخدمة |
| فوترة Google Play | يحصل على رمز لحساب الخدمة ويعرض اشتراكات التطبيق في Google Play |

## خطوات الإعداد

في كل بطاقة قائمة خطوات قصيرة. باختصار:

**Meta.** في Meta for Developers أنشئ تطبيق Business مع منتج WhatsApp. الصق معرّف التطبيق وسرّه. اضبط رابط webhook ورمز التحقق، واشترك في `messages`. أضف Facebook Login for Business مع إعداد للتسجيل المضمّن، والصق معرّفه. أضف روابط إعادة توجيه OAuth ونطاق التطبيق. في App Review اطلب الوصول المتقدّم إلى `whatsapp_business_management` و`whatsapp_business_messaging` و`business_management`. ولـ Messenger وInstagram اطلب أيضًا `pages_messaging` و`pages_manage_metadata` و`pages_show_list` و`instagram_basic` و`instagram_manage_messages` وميزة Human Agent. ثم حوّل التطبيق إلى وضع Live.

**Google.** في Google Cloud Console فعّل الواجهة المطلوبة (واجهات Business Profile أو Calendar API أو Sheets API). اضبط شاشة موافقة OAuth بالنطاق المناسب وانشرها. أنشئ عميل OAuth من نوع *Web application* برابط إعادة التوجيه الظاهر في البطاقة. وتحتاج واجهات Business Profile أيضًا إلى موافقة من Google على الوصول.

**خدمة الصوت.** انشر مجلد `voice-service` من المستودع كخدمة مستقلة على Railway. اضبط عليها `APP_URL` و`VOICE_SERVICE_SECRET` بالقيمة نفسها. ثم الصق رابطها العام هنا في `VOICE_SERVICE_URL`.

**فوترة Google Play.** الصق مفتاح JSON لحساب خدمة Play الذي ينشر التطبيق (سرّ GitHub باسم `PLAY_SERVICE_ACCOUNT_JSON`). انشر التطبيق 1.2.0 على الاختبار الداخلي، وشغّل سير عمل GitHub **Google Play billing — setup** (ينشئ الاشتراكات والأسعار واشتراك Pub/Sub)، ثم ضع اسم الموضوع الذي يطبعه في Play Console ← إعداد تحقيق الربح، وأرسل إشعارًا تجريبيًا.

## صفحات ذات صلة

- [أمان المفاتيح](/docs/security/api-keys)
- [سياسات Meta وواتساب](/docs/security/meta-policies)
