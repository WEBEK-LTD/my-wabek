---
title: "تطبيقات المتجر (للشركاء)"
description: "كيف يستقبل تطبيق الشريك عملية التثبيت: أحداث ويب هوك موقّعة، ورمز التثبيت لمرة واحدة و POST /api/v1/marketplace/token، و GET /api/v1/marketplace/installation."
section: api
order: 31
slug: api/marketplace
---

# تطبيقات المتجر (للشركاء)

```
POST /api/v1/marketplace/token
GET  /api/v1/marketplace/installation
```

ينشر شركاء WABEK المعتمدون تطبيقاتهم في **متجر التطبيقات** (لوحة التحكم ← التكاملات ← متجر التطبيقات ← انشر تطبيقًا). بعد أن يراجع فريق WABEK التطبيق ويوافق عليه، يمكن للحسابات تثبيته. تشرح هذه الصفحة ما يستقبله خادمك عندما يثبّت حساب تطبيقك أو يزيله، وكيف يحصل على مفتاح API الخاص بالحساب.

> **ملاحظة:** لا يرى التطبيق أبدًا كلمة مرور صاحب الحساب ولا مفاتيح API الأخرى. يحصل كل تثبيت على **مفتاح API خاص به ومحدود بالصلاحيات الموجودة في ملف التعريف**، ويتوقف هذا المفتاح، مع كل ويب هوك سُجّل به، فور إلغاء الحساب لتثبيت التطبيق.

## ملف التعريف (Manifest)

يصف ملف التعريف تطبيقك. تعدّله من خلال النموذج أو بصيغة JSON في صفحة النشر.

```json
{
  "name": "Shop Sync",
  "slug": "shop-sync",
  "version": "1.0.0",
  "kind": "integration",
  "category": "ecommerce",
  "tagline": { "en": "Order updates on WhatsApp", "ar": "تحديثات الطلبات على واتساب" },
  "description": { "en": "Sends order confirmations and shipping updates." },
  "pricing": { "model": "free" },
  "scopes": ["send", "contacts:write"],
  "install_webhook_url": "https://example.com/wabek/events",
  "support_email": "support@example.com",
  "privacy_url": "https://example.com/privacy"
}
```

| الحقل | ملاحظات |
|---|---|
| `kind` | `integration` أو `automation` (كلاهما يتطلب `install_webhook_url` وصلاحية واحدة على الأقل) أو `template` (حزمة ردود سريعة في `template.quick_replies`) |
| `category` | `ecommerce` و `crm` و `marketing` و `support` و `productivity` و `analytics` و `payments` و `other` |
| `tagline` و `description` | لكل لغة (`en` و `ar` و `fr` و `tr`)؛ الإنجليزية مطلوبة، وتعود اللغات الأخرى إلى الإنجليزية |
| `pricing` | `{ "model": "free" }` أو `{ "model": "one_time", "amount": 19, "currency": "USD" }` — يدفع الحساب لـ WABEK عند التثبيت، وتُدفع حصتك يدويًا |
| `scopes` | مجموعة جزئية من `send` و `contacts:read` و `contacts:write` و `otp` و `crm:read` و `crm:write` و `hooks` (صلاحيات مفاتيح API نفسها). اطلب فقط ما تستخدمه |
| `install_webhook_url` | HTTPS فقط، ومضيف عام |
| `privacy_url` | HTTPS؛ مطلوب عندما يطلب التطبيق أي صلاحية |

تعديل تطبيق معتمد يعيده إلى المراجعة، ويُخفى من المتجر حتى تتم الموافقة عليه مجددًا.

## أحداث الويب هوك

يرسل WABEK طلبات `POST` بمحتوى JSON إلى `install_webhook_url`:

| الحدث | متى | `data` |
|---|---|---|
| `app.ping` | يختبر مشرف الويب هوك أثناء المراجعة (`sandbox: true`، بلا بيانات حساب) | `{ "sandbox": true, "message": "…" }` |
| `app.installed` | ثبّت حساب التطبيق | `install_id` و `account_id` و `scopes` و `install_token` و `token_expires_in` و `exchange_url` |
| `app.uninstalled` | أزال الحساب التطبيق (المفتاح متوقف بالفعل) | `install_id` و `account_id` |

```json
{
  "id": "evt_6f1c0c2e5a8b4d6c9e7f1a2b3c4d5e6f",
  "event": "app.installed",
  "created": 1765450800,
  "app": { "id": "0d6e…", "slug": "shop-sync" },
  "data": {
    "install_id": "3b8f…",
    "account_id": "9a41…",
    "scopes": ["send", "contacts:write"],
    "install_token": "mkt_it_…",
    "token_expires_in": 600,
    "exchange_url": "https://waabek.com/api/v1/marketplace/token"
  }
}
```

**أجب على `app.installed` بحالة `2xx` خلال 8 ثوانٍ.** وإلا يُلغى تثبيت التطبيق المجاني ويرى الحساب رسالة خطأ. لا تُتبَع عمليات إعادة التوجيه.

أما التطبيق المدفوع فيبقى مثبّتًا لأن الحساب دفع ثمنه بالفعل. ما دام خادمك لم يستبدل أي رمز، يعيد WABEK إرسال `app.installed`: بعد نحو 1 ثم 2 ثم 4 … ساعات (مرة واحدة يوميًا على الأكثر، و10 مرات إجمالًا)، وكذلك عندما يضغط الحساب على **إعادة الاتصال**. يحمل الحدث المكرر **قيمة `install_id` نفسها ورمز `install_token` جديدًا**، وتتوقف الرموز الأقدم عن العمل. تعامل معه على أنه التثبيت نفسه.

### التحقق من التوقيع

يحمل كل طلب الترويستين `X-WABEK-Event` و `X-WABEK-Signature: t=<الثواني>,v1=<hex>`. قيمة `v1` هي HMAC-SHA256 للنص `<t>.<محتوى الطلب الخام>` باستخدام **سرّ التوقيع** الخاص بتطبيقك (يظهر مرة واحدة عند إنشاء التطبيق أو تجديد السرّ). ارفض الطلبات التي لا يطابق توقيعها أو التي يزيد عمر `t` فيها عن 5 دقائق.

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

function verify(secret, header, rawBody) {
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')))
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest()
  const got = Buffer.from(parts.v1 || '', 'hex')
  return got.length === expected.length && timingSafeEqual(got, expected)
}
```

## استبدال رمز التثبيت

```
POST /api/v1/marketplace/token
```

لا يلزم مفتاح API — رمز `install_token` لمرة واحدة من حدث `app.installed` هو بيانات الاعتماد. يعمل **مرة واحدة** وتنتهي صلاحيته بعد **10 دقائق**.

```json
{ "install_token": "mkt_it_…" }
```

`200 OK`

```json
{
  "api_key": "wbk_…",
  "install_id": "3b8f…",
  "account_id": "9a41…",
  "scopes": ["send", "contacts:write"],
  "app": { "id": "0d6e…", "slug": "shop-sync" }
}
```

احفظ `api_key` بأمان واستخدمه مثل أي مفتاح API في WABEK (الترويسة `X-API-Key`) — يمكنه استدعاء النقاط المسموح بها في صلاحياته فقط، مثل [إرسال رسالة](/docs/api/send-message) بصلاحية `send`.

| الحالة | `code` | المعنى |
|---|---|---|
| `400` | `invalid_token` | رمز غير معروف، أو استُخدم سابقًا، أو أُلغي تثبيت التطبيق |
| `400` | `token_expired` | مرت أكثر من 10 دقائق. انتظر حدث `app.installed` التالي برمز جديد، أو اطلب من الحساب الضغط على **إعادة الاتصال** |
| `403` | `app_suspended` | تطبيقك موقوف |
| `429` | — | طلبات كثيرة جدًا (30 في الدقيقة لكل عنوان IP) |

## إيقاف التطبيق

عندما يوقف فريق WABEK تطبيقًا، تُرفض مفاتيح API الخاصة به (`401`) في كل الحسابات وتنتظر روابط الويب هوك التي سجّلها. لا يُحذف شيء: تعمل المفاتيح نفسها من جديد عند اعتماد التطبيق. وتُسقَط الأحداث التي تنتظر أكثر من 3 أيام.

## قراءة بيانات التثبيت

```
GET /api/v1/marketplace/installation
```

استدعها بمفتاح API الخاص بالتثبيت للتأكد من أن التثبيت ما زال نشطًا.

`200 OK`

```json
{
  "install_id": "3b8f…",
  "account_id": "9a41…",
  "status": "active",
  "scopes": ["send", "contacts:write"],
  "installed_at": "2026-12-11T10:20:00.000Z",
  "app": { "id": "0d6e…", "slug": "shop-sync", "name": "Shop Sync" }
}
```

`404` `install_not_found` يعني أن الحساب ألغى تثبيت تطبيقك؛ و `403` `not_marketplace_key` يعني أن المفتاح ليس مفتاح تثبيت. الأخطاء الأخرى تتبع [الأخطاء](/docs/api/errors).
