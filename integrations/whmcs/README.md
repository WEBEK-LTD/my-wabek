# WABEK WhatsApp for WHMCS — v4.2.0

<div dir="rtl" lang="ar">

## العربية

وحدة إضافية (Addon) لنظام WHMCS ترسل إشعارات واتساب لعملائك وتنبيهات لفريق الإدارة عبر منصة [WABEK](https://waabek.com).

### المزايا

- **إشعارات العملاء:** الترحيب بالعميل الجديد، إصدار الفاتورة، تذكير WHMCS بالدفع، استلام الدفعة، إلغاء الفاتورة، تذكيرات قبل الاستحقاق وفي يومه وبعده، قبول الطلب، تفعيل الخدمة وتعليقها وإلغاء تعليقها وإنهاؤها، فتح التذاكر والرد عليها وتغيير حالتها، تذكير تجديد النطاقات، وتنبيه تغيير كلمة المرور.
- **تنبيهات الإدارة:** طلب جديد، تذكرة جديدة، دفعة جديدة — إلى أرقام الإدارة التي تحددها.
- **نصوص قابلة للتحرير** بالعربية والإنجليزية لكل حدث، مع حقول دمج مثل `{client_name}` و`{invoice_total}` و`{invoice_url}`، واسم قالب معتمد اختياري يُستخدم خارج نافذة واتساب البالغة 24 ساعة.
- **قائمة انتظار** تعالجها مهام WHMCS المجدولة، مع إعادة المحاولة بمهلة متزايدة عند أخطاء الخادم وانتهاء المهلة فقط، وإرسال فوري اختياري للرسائل الضرورية.
- **سجل إرسال** مع التصفية وإعادة الإرسال والإلغاء، و**أداة إرسال يدوي**، و**رسائل جماعية** حسب المنتج وحالة الخدمة وحالة العميل بمعدل محدود.
- **الموافقة وإلغاء الاشتراك:** صفحة في منطقة العملاء (الحساب ← إشعارات واتساب)، مع نمطَي «الإرسال ما لم يُلغَ الاشتراك» و«الإرسال بعد الموافقة»، وحقل مخصص اختياري.
- **مربع موافقة عند إتمام الطلب (اختياري):** مربع «أرسلوا إليّ تحديثات الطلبات والفواتير والدعم عبر واتساب» يظهر في جميع نماذج الطلب دون تعديل أي قالب، ويُسجَّل اختيار العميل بالمصدر `checkout`.
- **متوافقة مع قوالب منطقة العملاء:** تتعرف الوحدة على القالب النشط (ومنه القوالب الفرعية عبر `theme.yaml`) وتعرض صفحاتها بمكوّنات القالب نفسه: six وLagom 1.x (Bootstrap 3)، وtwenty-one وNexus (Bootstrap 4)، وLagom 2.x بنمطيه الفاتح والداكن، مع دعم كامل للاتجاه من اليمين إلى اليسار.
- **رمز تحقق عبر واتساب (اختياري):** توثيق رقم العميل، أو طلب رمز بعد كل تسجيل دخول، مع حدود محلية لعدد الطلبات.
- **الأمان:** مفتاح API مشفّر بـ `encrypt()` ومُقنّع في الواجهة ومحذوف من السجلات، ويُرسَل في الترويسة `X-API-Key` فقط؛ رمز CSRF لكل طلب POST؛ ترميز جميع المخرجات؛ HTTPS مع التحقق من الشهادة ومهلة زمنية.

### المتطلبات

- WHMCS 8.x، وPHP من 7.4 إلى 8.3 مع امتدادات `curl` و`json` و`mbstring`.
- مهام WHMCS المجدولة (cron) تعمل كل 5 دقائق.
- حساب WABEK مع رقم واتساب متصل ومفتاح API (لوحة التحكم ← مفاتيح API).

### التثبيت

1. فك ضغط الملف `wabek-whmcs-addon.zip`.
2. ارفع مجلد `modules` إلى المجلد الجذري لـ WHMCS، ليصبح المسار `modules/addons/wabek/wabek.php`.
3. من لوحة الإدارة: **System Settings ← Addon Modules**، فعّل **WABEK WhatsApp**، ثم اضغط **Configure** وحدد مجموعات المشرفين المسموح لها بالوصول.
4. افتح **Addons ← WABEK WhatsApp ← الإعدادات**، والصق مفتاح API، ثم اضغط **اختبار الاتصال** وأرسل رسالة تجريبية.
5. راجع تبويب **الإشعارات** لتفعيل الأحداث وتعديل النصوص.

### الترقية

- **من 4.x:** ارفع الملفات الجديدة فوق القديمة، ثم افتح صفحة الوحدة في لوحة الإدارة؛ سيُشغّل WHMCS الترقية تلقائيًا.
- **من الإصدار القديم 3.x:**
  1. احذف المجلد القديم `modules/addons/wabek/` بالكامل (لا يُحذف شيء من قاعدة البيانات).
  2. **احذف الملف** `includes/hooks/wabek_notifications.php` إن وُجد، وإلا فقد تصل رسائل مكررة.
  3. ارفع المجلد الجديد وافتح صفحة الوحدة. ستُنقل تلقائيًا إعدادات الاتصال (ويُشفَّر مفتاح API ويُحذف النص الصريح من `tbladdonmodules`) وقائمة إلغاء الاشتراك.
  4. جداول الإصدار 3.x لا تُستخدم ولا تُحذف؛ يمكنك حذف الجداول `mod_wabek_*` القديمة يدويًا بعد التأكد.

### القوالب ونماذج الطلب

| القالب | ملفات العرض | ملاحظات |
| --- | --- | --- |
| six وLagom 1.x وأي قالب مبني على Bootstrap 3 | `templates/bs3/` | لوحات `panel` وأزرار القالب؛ يعرض القالب عنوان الصفحة ومسار التنقل |
| twenty-one وNexus وأي قالب مبني على Bootstrap 4 أو 5 | `templates/bs4/` | بطاقات `card` وفئات Bootstrap 4؛ وهو الخيار الافتراضي لأي قالب غير معروف |
| Lagom 2.x وقوالبه الفرعية | `templates/lagom2/` | أقسام `section` الخاصة بـ Lagom، ويتبع ألوان العلامة والنمط الداكن واتجاه RTL |

- يُحدَّد القالب النشط من متغيرات WHMCS أو `Theme::factory()` أو الجلسة أو الإعداد `Template`، ثم تُتتبَّع القوالب الفرعية عبر المفتاح `parent:` في `theme.yaml`.
- عنصر «إشعارات واتساب» يُضاف إلى قائمة الحساب، ولوحة جانبية في صفحات الوحدة، عبر واجهة القوائم في WHMCS فقط.
- ملف الأنماط `assets/client.css` محصور في `.wabek-ca` و`.wabek-co`، ولا يُحمَّل إلا في صفحات الوحدة وصفحة إتمام الطلب.
- مربع الموافقة عند إتمام الطلب يُعرض عبر `ShoppingCartCheckoutOutput`، فيعمل مع standard_cart ونماذج المقارنة والمنزلق والصناديق وLagom وLagom One Step وNexus. فعّله من **الإعدادات ← الخصوصية والموافقة**.
- النصوص متوفرة بالعربية والإنجليزية كاملة، وبالفرنسية والألمانية والإسبانية والتركية لمنطقة العملاء.

### أين يظهر اختيار «استقبال إشعارات واتساب» (4.2.0)

| المكان | ما يظهر |
| --- | --- |
| لوحة الإدارة ← ملخص العميل | لوحة «إشعارات واتساب»: الرقم المستخدم ومصدره، الحالة (مفعّلة/موقوفة ونوع الاختيار)، شارة التوثيق، آخر رسالة (الوقت والحالة)، وأزرار «إيقاف/تفعيل إشعارات واتساب» و«إرسال رسالة» و«السجل» |
| لوحة الإدارة ← روابط الإجراءات | «إرسال رسالة واتساب» و«سجل واتساب» |
| لوحة الإدارة ← الملف الشخصي | الحقل المخصص «استقبال إشعارات واتساب» (أو قائمة نعم/لا إن لم يكن الحقل مفعّلًا) وحقل اختياري «رقم واتساب» يتقدّم على رقم الهاتف |
| التسجيل وإتمام الطلب لحساب جديد وصفحة بيانات الحساب | الحقل المخصص «استقبال إشعارات واتساب» تعرضه جميع القوالب تلقائيًا |
| الصفحة الرئيسية لمنطقة العملاء | لوحة «إشعارات واتساب» بالحالة والرقم وزر تفعيل/إيقاف بنقرة واحدة وزر «إدارة التفضيلات» |
| صفحات الحساب | عنصر «إشعارات واتساب» مع شارة الحالة في لوحة «حسابي» الجانبية |

- يُنشأ الحقل المخصص مرة واحدة عند التفعيل أو الترقية (الإعدادات ← الخصوصية والموافقة ← «إظهار حقل استقبال إشعارات واتساب للعملاء»، مفعّل افتراضيًا)، ويبقى متزامنًا في الاتجاهين مع سجل الموافقة: تغييره من صفحة البيانات أو من لوحة الإدارة يُسجَّل ويُزامَن مع منصة WABEK، وأي تغيير من صفحة التفضيلات أو زر الإدارة أو مربع إتمام الطلب يحدّث الحقل.
- إذا كان لديك حقل إلغاء اشتراك من الإصدار 4.0 / 4.1 (المربع المحدَّد = لا واتساب) فسيُستخدم كما هو دون إنشاء حقل ثانٍ.
- في نمط «الإرسال ما لم يُلغَ الاشتراك» يظهر المربع محدَّدًا مسبقًا في نموذج التسجيل؛ ويمكن للعميل إلغاء تحديده.
- إيقاف الخيار يُخفي الحقل عن العملاء مع الاحتفاظ بقيمه.
- لا تستقبل الوحدة ردود «STOP» الواردة (لا يوجد مسار وارد من المنصة)، ولا يُنقل إلغاء الاشتراك الذي يتم على منصة WABEK نفسها إلى WHMCS.

### ملاحظات

- خارج نافذة الـ 24 ساعة لا يُسلّم واتساب النص الحر؛ أدخل اسم قالب معتمد لكل حدث لاستخدامه بديلًا.
- إلغاء التفعيل يحتفظ بالبيانات افتراضيًا. فعّل خيار «Delete data on deactivate» في إعدادات الوحدة لحذف جداولها.

</div>

## English

A WHMCS addon module that sends WhatsApp notifications to your clients and alerts to your staff through the [WABEK](https://waabek.com) platform.

### Features

- **Client notifications:** welcome, invoice created, WHMCS payment reminder, payment received, invoice cancelled, reminders before / on / after the due date, order accepted, service activated / suspended / unsuspended / terminated, ticket opened / staff reply / status change, domain renewal reminders and a password-change alert.
- **Admin alerts:** new order, new ticket, payment received — to the phones you configure.
- **Editable English and Arabic texts** per event with merge fields (`{client_name}`, `{invoice_total}`, `{invoice_url}`, `{service_name}`, `{ticket_url}`, `{system_name}`, …) and an optional approved-template name per event for delivery outside the 24-hour WhatsApp window.
- **Queue** processed by the WHMCS cron with exponential backoff on 5xx, 429 and timeouts (never on other 4xx), plus an immediate-send option for critical messages that falls back to the queue.
- **Send log** with filters, resend and cancel; a **manual send** tool; **bulk messages** filtered by product, service status and client status, rate-limited per cron run.
- **Consent / opt-out:** client area page (Account → WhatsApp notifications), opt-out or opt-in mode, optional tickbox custom field; critical events are configurable per event.
- **Optional consent checkbox at checkout:** "Send me order, billing and support updates on WhatsApp" in every order form without template edits; the choice is recorded with source `checkout`.
- **Works with every client-area theme:** see *Themes and order forms* below.
- **WhatsApp OTP (on by default):** clients see the number codes go to, verify it, change it (the new number is used only after its code is confirmed), and — in *optional* mode — turn a WhatsApp code at sign-in on or off; *require* mode asks every client after login. Local rate limits.
- **Security:** API key encrypted with WHMCS `encrypt()`, masked in the UI, redacted from the module log and sent only in the `X-API-Key` header; CSRF token on every POST; all state changes POST-only; output escaped; HTTPS with certificate verification and timeouts; no raw SQL.

### Requirements

- WHMCS 8.x, PHP 7.4 – 8.3 with `curl`, `json`, `mbstring`.
- The WHMCS cron running every 5 minutes.
- A WABEK account with a connected WhatsApp number and an API key (Dashboard → API Keys).

### Install

1. Unzip `wabek-whmcs-addon.zip`.
2. Upload the `modules` folder into your WHMCS root so that `modules/addons/wabek/wabek.php` exists.
3. Admin area → **System Settings → Addon Modules** → activate **WABEK WhatsApp** → **Configure** → grant access to the admin role groups that should use it.
4. Open **Addons → WABEK WhatsApp → Settings**, paste the API key, click **Test connection** and send a test message.
5. Review the **Notifications** tab: enable events and adjust the texts.

### Upgrade

- **From 4.x:** upload the new files over the old ones and open the module page; WHMCS runs the upgrade.
- **From the legacy 3.x addon:**
  1. Delete the old `modules/addons/wabek/` folder completely (the database is untouched).
  2. **Delete `includes/hooks/wabek_notifications.php`** if it exists — otherwise clients may get duplicate messages.
  3. Upload the new folder and open the module page. The connection settings (API key re-encrypted, plaintext copy removed from `tbladdonmodules`) and the opt-out list are imported.
  4. The 3.x tables are no longer used and are not dropped; remove the old `mod_wabek_*` tables manually once you are satisfied.

### Themes and order forms

| Client-area theme | Templates | Notes |
| --- | --- | --- |
| six, Lagom 1.x, other Bootstrap 3 themes | `templates/bs3/` | panels, theme buttons; the theme prints the page title and breadcrumb |
| twenty-one, Nexus, other Bootstrap 4/5 themes | `templates/bs4/` | cards and Bootstrap 4 classes; also used for unknown themes |
| Lagom 2.x and its child themes | `templates/lagom2/` | Lagom `.section` layout; follows Lagom's brand colours, dark style and RTL |

- The active theme comes from the WHMCS template variables, `Theme::factory()`, the session (`?systpl=`) or the `Template` setting; child themes are followed through the `parent:` key of their `theme.yaml`, unknown ones are sniffed for their Bootstrap version.
- The **WhatsApp notifications** item is added to the Account menu (and a sidebar panel to the module pages) through the WHMCS menu API only.
- `assets/client.css` is scoped to `.wabek-ca` / `.wabek-co` and loaded only on `index.php?m=wabek` and the checkout step.
- The checkout checkbox is printed through `ShoppingCartCheckoutOutput`, so it works with standard_cart, premium/pure/supreme comparison, universal/cloud slider, boxes, Lagom, Lagom One Step and Nexus. Enable it under **Settings → Privacy & consent**.
- Texts: English and Arabic in full; French, German, Spanish and Turkish for the client area.
- WHMCS loads `templates/preferences.tpl` / `templates/verify.tpl` as before; they are thin shims that include the theme's variant from an absolute path (Bootstrap 4 set when unknown). Uploading 4.1.0 over 4.0.0 replaces them.

### Where the "Receive WhatsApp notifications" choice appears (4.2.0)

| Place | What you get |
| --- | --- |
| Admin → client summary | *WhatsApp notifications* box: number used and its source, on/off with the recorded state, verified badge, last message (time + status), buttons *Turn off / Turn on WhatsApp notifications*, *Send message*, *Log* |
| Admin → summary action links | *Send WhatsApp message*, *WhatsApp log* |
| Admin → client profile | the native *Receive WhatsApp notifications* field (or a Yes/No select when that field is off) and an optional *WhatsApp number* override |
| Registration, checkout of new accounts, Account details | the native *Receive WhatsApp notifications* custom field, printed by every theme |
| Client-area homepage | *WhatsApp notifications* panel: state, number, one-click on/off, *Manage preferences* |
| Account pages | *WhatsApp notifications* item with an On/Off badge in the *My Account* sidebar panel |

- The custom field is created once on activate / upgrade (**Settings → Privacy & consent → Show a native "Receive WhatsApp notifications" field to clients**, on by default) and kept in two-way sync with the consent table: a change on Account details or the admin profile is recorded and mirrored to WABEK (`contacts-opt-out`); a change on the preferences page, the admin toggle, the homepage panel or the checkout box updates the field.
- An opt-out field configured in 4.0 / 4.1 (*ticked = no WhatsApp*) is reused as is; no second field is created.
- In opt-out mode the box starts ticked on the registration / checkout form; the client can untick it.
- Turning the setting off hides the field from clients; its values are kept.
- Inbound "STOP" replies are not received by the addon (there is no inbound path from the platform); an opt-out made on WABEK itself is not written back to WHMCS.

### Tables

`mod_wabek_config`, `mod_wabek_events`, `mod_wabek_outbox` (queue + send log), `mod_wabek_consent` (choices, verified number, admin number override), `mod_wabek_otp_requests`, `mod_wabek_bulk`. Plus one WHMCS client custom field (tickbox) for the consent.

### WABEK API used

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/v1/send` | `{to, message, type: "notification", instance_id?, template?, template_language?, template_params?, customer_name?}` with `Idempotency-Key: whmcs-<install>-<outbox id>` |
| POST | `/api/v1/otp` | `{phone, purpose, instance_id?, brand_name}` → `{success, otpId}` or `{success:false, error, code}` |
| POST | `/api/v1/otp-verify` | `{otp_id, otp}` → `{valid, reason?}` |
| POST | `/api/v1/contacts-opt-out` | `{phone, opted_out}` — every client opt-in/opt-out is mirrored to WABEK |
| GET | `/api/v1/message-status?id=` | delivery status (sent / delivered / read / failed) from the send log |
| GET | `/api/v1/instances` | connection test and default-instance picker (older platforms answer `404 Unknown action`, which still proves the key is valid) |

All requests carry `X-API-Key`. Every message is rendered by the addon; the platform never needs to query your WHMCS. Template parameters are named (`name={field}` per line) or positional (one value per line for `{{1}}`, `{{2}}`, …). Retries of one queued message reuse its idempotency key, so a timeout can never cause a double send.

### Notes

- Outside the 24-hour window WhatsApp only delivers approved templates: set a template name per event to use as the fallback.
- Deactivating keeps the data by default. Tick **Delete data on deactivate** in the module configuration to drop the tables.
- The login OTP step guards the whole client area (`LoginGate`): it runs when WHMCS loads the hooks, before a request is handled, and again on `ClientAreaPage`; admin "login as client" sessions are not challenged.

### Build

```bash
integrations/whmcs/build.sh   # writes public/downloads/wabek-whmcs-addon.zip
```

### Theme tests

```bash
integrations/whmcs/tests/run.sh /tmp/wabek-theme-test   # consent sync (SQLite), render checks + Playwright screenshots (outside the repo)
```
