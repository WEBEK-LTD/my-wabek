import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { escapeHtml } from '@/lib/security'
import { BROADCAST_LANGS, appBaseUrl, getBrand, isMissingRelation, verifyUnsubscribe, type BroadcastLang } from '@/lib/email-broadcasts'

/**
 * Unsubscribe link of admin broadcast emails (lib/email-broadcasts.ts).
 *
 *   GET  ?u=<user id>&s=<signature>&l=<lang>  → confirmation page with an "Unsubscribe" button
 *   POST u, s, l (form or query)              → sets users.marketing_opt_out = true, "you're unsubscribed" page
 *
 * The GET does not change anything on purpose: mail security scanners open
 * every link in an email, which would otherwise unsubscribe people silently.
 * s = HMAC-SHA256 of the user id with a key from the JWT secret.
 */

const TEXT: Record<BroadcastLang, Record<'title' | 'question' | 'hint' | 'confirm' | 'doneTitle' | 'doneText' | 'invalid' | 'error' | 'back', string>> = {
  en: {
    title: 'Unsubscribe',
    question: 'Stop receiving news and offers from {brand}?',
    hint: 'You will still receive important emails about your account, such as password resets and billing.',
    confirm: 'Unsubscribe',
    doneTitle: 'You are unsubscribed',
    doneText: 'You will no longer receive news and offers from {brand}. Emails about your account (security, billing) are not affected.',
    invalid: 'This unsubscribe link is invalid or incomplete.',
    error: 'Something went wrong. Please try again later.',
    back: 'Go to {brand}',
  },
  ar: {
    title: 'إلغاء الاشتراك',
    question: 'هل تريد إيقاف رسائل الأخبار والعروض من {brand}؟',
    hint: 'ستستمر في تلقي الرسائل المهمة المتعلقة بحسابك، مثل إعادة تعيين كلمة المرور والفواتير.',
    confirm: 'إلغاء الاشتراك',
    doneTitle: 'تم إلغاء اشتراكك',
    doneText: 'لن تصلك بعد الآن رسائل الأخبار والعروض من {brand}. الرسائل المتعلقة بحسابك (الأمان والفواتير) لن تتأثر.',
    invalid: 'رابط إلغاء الاشتراك هذا غير صالح أو غير مكتمل.',
    error: 'حدث خطأ ما. يُرجى المحاولة لاحقًا.',
    back: 'الانتقال إلى {brand}',
  },
  fr: {
    title: 'Se désabonner',
    question: 'Ne plus recevoir les actualités et offres de {brand} ?',
    hint: 'Vous recevrez toujours les e-mails importants concernant votre compte, comme la réinitialisation du mot de passe et la facturation.',
    confirm: 'Se désabonner',
    doneTitle: 'Vous êtes désabonné',
    doneText: 'Vous ne recevrez plus les actualités et offres de {brand}. Les e-mails concernant votre compte (sécurité, facturation) ne sont pas concernés.',
    invalid: 'Ce lien de désabonnement est invalide ou incomplet.',
    error: 'Une erreur est survenue. Veuillez réessayer plus tard.',
    back: 'Aller sur {brand}',
  },
  tr: {
    title: 'Abonelikten çık',
    question: '{brand} haber ve kampanya e-postalarını almayı bırakmak istiyor musunuz?',
    hint: 'Şifre sıfırlama ve faturalandırma gibi hesabınızla ilgili önemli e-postaları almaya devam edeceksiniz.',
    confirm: 'Abonelikten çık',
    doneTitle: 'Abonelikten çıktınız',
    doneText: '{brand} haber ve kampanya e-postalarını artık almayacaksınız. Hesabınızla ilgili e-postalar (güvenlik, faturalandırma) etkilenmez.',
    invalid: 'Bu abonelikten çıkma bağlantısı geçersiz veya eksik.',
    error: 'Bir şeyler ters gitti. Lütfen daha sonra tekrar deneyin.',
    back: '{brand} sitesine git',
  },
}

const first = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '')

function page(opts: {
  lang: BroadcastLang; brand: { name: string; color: string }; title: string; text: string; hint?: string
  form?: { u: string; s: string; label: string }; tone: 'ok' | 'ask' | 'error'
}): string {
  const { lang, brand } = opts
  const rtl = lang === 'ar'
  const tx = TEXT[lang]
  const icon = opts.tone === 'ok' ? '&#10003;' : opts.tone === 'error' ? '!' : '&#9993;'
  const iconBg = opts.tone === 'error' ? '#fee2e2' : '#e6f7f1'
  const iconFg = opts.tone === 'error' ? '#b91c1c' : '#047857'
  const home = appBaseUrl()
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(opts.title)} · ${escapeHtml(brand.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f4f4f5;
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Tahoma,sans-serif;color:#0f172a}
  .card{width:100%;max-width:440px;background:#fff;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,.08);overflow:hidden}
  .head{background:#0A0F1E;padding:20px;text-align:center;color:${brand.color};font-weight:700;font-size:20px}
  .body{padding:28px;text-align:center}
  .icon{width:52px;height:52px;border-radius:50%;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;
    font-size:24px;font-weight:700;background:${iconBg};color:${iconFg}}
  h1{margin:0 0 10px;font-size:20px}
  p{margin:0 0 12px;color:#475569;line-height:1.6;font-size:15px}
  .hint{font-size:13px;color:#94a3b8}
  button{margin-top:8px;border:0;border-radius:10px;padding:12px 26px;font-size:15px;font-weight:600;cursor:pointer;background:${brand.color};color:#000}
  a{color:#0f766e;font-size:14px}
</style>
</head>
<body>
<main class="card">
  <div class="head">${escapeHtml(brand.name)}</div>
  <div class="body">
    <div class="icon" aria-hidden="true">${icon}</div>
    <h1>${escapeHtml(opts.title)}</h1>
    <p>${escapeHtml(opts.text)}</p>
    ${opts.hint ? `<p class="hint">${escapeHtml(opts.hint)}</p>` : ''}
    ${opts.form ? `<form method="post" action="/api/email/unsubscribe">
      <input type="hidden" name="u" value="${escapeHtml(opts.form.u)}">
      <input type="hidden" name="s" value="${escapeHtml(opts.form.s)}">
      <input type="hidden" name="l" value="${lang}">
      <button type="submit">${escapeHtml(opts.form.label)}</button>
    </form>` : `<p style="margin-top:20px"><a href="${escapeHtml(home)}">${escapeHtml(tx.back.replace('{brand}', brand.name))}</a></p>`}
  </div>
</main>
</body>
</html>`
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const u = first(body.u) || first(req.query.u)
  const s = first(body.s) || first(req.query.s)
  const l = first(body.l) || first(req.query.l)
  const lang: BroadcastLang = (BROADCAST_LANGS as readonly string[]).includes(l) ? l as BroadcastLang : 'en'
  const tx = TEXT[lang]
  const brand = await getBrand()

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")

  const send = (status: number, html: string) => res.status(status).send(html)
  const errorPage = (status: number, text: string) => send(status, page({ lang, brand, title: tx.title, text, tone: 'error' }))
  const donePage = () => send(200, page({ lang, brand, title: tx.doneTitle, text: tx.doneText.replace('{brand}', brand.name), tone: 'ok' }))

  if (!verifyUnsubscribe(u, s)) return errorPage(400, tx.invalid)

  const db = supabaseAdmin()
  if (req.method === 'GET') {
    const { data, error } = await db.from('users').select('marketing_opt_out').eq('id', u).maybeSingle()
    if (error && !isMissingRelation(error, 'marketing_opt_out')) {
      console.error('[email unsubscribe] load failed:', error.message)
      return errorPage(500, tx.error)
    }
    if (!error && !data) return errorPage(400, tx.invalid)
    if ((data as { marketing_opt_out?: boolean } | null)?.marketing_opt_out === true) return donePage()
    return send(200, page({
      lang, brand, title: tx.title, text: tx.question.replace('{brand}', brand.name), hint: tx.hint, tone: 'ask',
      form: { u, s, label: tx.confirm },
    }))
  }

  const { error } = await db.from('users').update({ marketing_opt_out: true }).eq('id', u)
  if (error) {
    console.error('[email unsubscribe] update failed:', error.message)
    return errorPage(500, tx.error)
  }
  return donePage()
}
