/*! WABEK website embed — floating WhatsApp button, chat widget, lead forms.
 *  <script src="https://waabek.com/embed/wabek.js" data-key="SITE_KEY" async></script>
 *  <div data-wabek-form="FORM_ID"></div>
 *  No dependencies, no globals (one Symbol guard), every widget in its own
 *  shadow root. Account text is always set with textContent. */
(function () {
  'use strict'
  var GUARD = typeof Symbol === 'function' ? Symbol.for('wabek.embed') : '__wabek_embed__'
  if (window[GUARD]) return
  try { Object.defineProperty(window, GUARD, { value: true }) } catch (e) { return }

  var script = document.currentScript || document.querySelector('script[src*="/embed/wabek.js"]')
  if (!script) return
  var BASE = new URL(script.src, location.href).origin
  var KEY = script.getAttribute('data-key') || ''
  var PAGE_LANG = (document.documentElement.getAttribute('lang') || navigator.language || 'en').toLowerCase()

  /* ── Visitor-facing texts ──────────────────────────────────────────────── */
  var T = {
    en: {
      wa: 'Chat on WhatsApp', open_chat: 'Open chat', close: 'Close', chat_title: 'Chat with us',
      greeting: 'Hi! How can we help you today?', placeholder: 'Type your question…', send: 'Send', thinking: 'Looking for an answer…',
      to_wa: 'Thank you. Continue on WhatsApp and our team will reply.',
      no_answer: 'We could not find an answer here. Continue on WhatsApp and our team will reply.', related: 'These articles may help:',
      read_more: 'Read the full article', continue_wa: 'Continue on WhatsApp', name: 'Your name', phone: 'WhatsApp number',
      phone_hint: 'With country code, e.g. +44 7700 900123', email_opt: 'Email (optional)', open_wa: 'Open WhatsApp',
      handoff_done: 'Thanks! Continue the conversation on WhatsApp — your question is already there.', ref: 'Reference: {code}',
      back: 'Back', submit: 'Send', sending: 'Sending…', success: 'Thank you! We will be in touch soon.',
      consent: 'Send me a WhatsApp message about my request', choose: 'Choose…', err: 'Something went wrong. Please try again.',
      err_rate: 'Too many attempts. Please wait a few minutes and try again.', required: 'This field is required',
      invalid_email: 'Enter a valid email address', invalid_phone: 'Enter the number with its country code',
      invalid_number: 'Enter a number', invalid_date: 'Enter a valid date', not_an_option: 'Choose one of the options',
      too_long: 'This is too long', invalid_value: 'Check this field', yes: 'Yes',
    },
    ar: {
      wa: 'تواصل عبر واتساب', open_chat: 'افتح المحادثة', close: 'إغلاق', chat_title: 'تحدث معنا',
      greeting: 'مرحبًا! كيف يمكننا مساعدتك اليوم؟', placeholder: 'اكتب سؤالك…', send: 'إرسال', thinking: 'نبحث عن إجابة…',
      to_wa: 'شكرًا لك. تابع على واتساب وسيرد عليك فريقنا.',
      no_answer: 'لم نجد إجابة هنا. تابع على واتساب وسيرد عليك فريقنا.', related: 'قد تفيدك هذه المقالات:',
      read_more: 'اقرأ المقال كاملًا', continue_wa: 'تابع على واتساب', name: 'اسمك', phone: 'رقم واتساب',
      phone_hint: 'مع رمز الدولة، مثل ‎+971 50 123 4567', email_opt: 'البريد الإلكتروني (اختياري)', open_wa: 'افتح واتساب',
      handoff_done: 'شكرًا! تابع المحادثة على واتساب — سؤالك مكتوب هناك بالفعل.', ref: 'المرجع: {code}',
      back: 'رجوع', submit: 'إرسال', sending: 'جارٍ الإرسال…', success: 'شكرًا لك! سنتواصل معك قريبًا.',
      consent: 'أرسلوا لي رسالة واتساب بخصوص طلبي', choose: 'اختر…', err: 'حدث خطأ. حاول مرة أخرى.',
      err_rate: 'محاولات كثيرة. انتظر بضع دقائق ثم حاول مجددًا.', required: 'هذا الحقل مطلوب',
      invalid_email: 'أدخل بريدًا إلكترونيًا صحيحًا', invalid_phone: 'أدخل الرقم مع رمز الدولة',
      invalid_number: 'أدخل رقمًا', invalid_date: 'أدخل تاريخًا صحيحًا', not_an_option: 'اختر أحد الخيارات',
      too_long: 'النص طويل جدًا', invalid_value: 'تحقق من هذا الحقل', yes: 'نعم',
    },
    fr: {
      wa: 'Discuter sur WhatsApp', open_chat: 'Ouvrir le chat', close: 'Fermer', chat_title: 'Discutons',
      greeting: 'Bonjour ! Comment pouvons-nous vous aider ?', placeholder: 'Écrivez votre question…', send: 'Envoyer', thinking: 'Recherche d’une réponse…',
      to_wa: 'Merci. Continuez sur WhatsApp et notre équipe vous répondra.',
      no_answer: 'Nous n’avons pas trouvé de réponse ici. Continuez sur WhatsApp et notre équipe vous répondra.', related: 'Ces articles peuvent vous aider :',
      read_more: 'Lire l’article complet', continue_wa: 'Continuer sur WhatsApp', name: 'Votre nom', phone: 'Numéro WhatsApp',
      phone_hint: 'Avec l’indicatif, ex. +33 6 12 34 56 78', email_opt: 'E-mail (facultatif)', open_wa: 'Ouvrir WhatsApp',
      handoff_done: 'Merci ! Continuez la conversation sur WhatsApp — votre question y est déjà.', ref: 'Référence : {code}',
      back: 'Retour', submit: 'Envoyer', sending: 'Envoi…', success: 'Merci ! Nous vous recontactons très vite.',
      consent: 'Envoyez-moi un message WhatsApp au sujet de ma demande', choose: 'Choisir…', err: 'Une erreur est survenue. Réessayez.',
      err_rate: 'Trop de tentatives. Patientez quelques minutes.', required: 'Ce champ est obligatoire',
      invalid_email: 'Saisissez une adresse e-mail valide', invalid_phone: 'Saisissez le numéro avec l’indicatif du pays',
      invalid_number: 'Saisissez un nombre', invalid_date: 'Saisissez une date valide', not_an_option: 'Choisissez une option',
      too_long: 'Le texte est trop long', invalid_value: 'Vérifiez ce champ', yes: 'Oui',
    },
    tr: {
      wa: 'WhatsApp’tan yazın', open_chat: 'Sohbeti aç', close: 'Kapat', chat_title: 'Bize yazın',
      greeting: 'Merhaba! Size nasıl yardımcı olabiliriz?', placeholder: 'Sorunuzu yazın…', send: 'Gönder', thinking: 'Yanıt aranıyor…',
      to_wa: 'Teşekkürler. WhatsApp’ta devam edin, ekibimiz yanıtlasın.',
      no_answer: 'Burada bir yanıt bulamadık. WhatsApp’ta devam edin, ekibimiz yanıtlasın.', related: 'Bu makaleler yardımcı olabilir:',
      read_more: 'Makalenin tamamını okuyun', continue_wa: 'WhatsApp’ta devam et', name: 'Adınız', phone: 'WhatsApp numarası',
      phone_hint: 'Ülke koduyla, ör. +90 532 123 45 67', email_opt: 'E-posta (isteğe bağlı)', open_wa: 'WhatsApp’ı aç',
      handoff_done: 'Teşekkürler! Sohbete WhatsApp’ta devam edin — sorunuz orada hazır.', ref: 'Referans: {code}',
      back: 'Geri', submit: 'Gönder', sending: 'Gönderiliyor…', success: 'Teşekkürler! En kısa sürede size ulaşacağız.',
      consent: 'Talebimle ilgili bana WhatsApp mesajı gönderin', choose: 'Seçin…', err: 'Bir hata oluştu. Lütfen tekrar deneyin.',
      err_rate: 'Çok fazla deneme. Birkaç dakika bekleyip tekrar deneyin.', required: 'Bu alan zorunludur',
      invalid_email: 'Geçerli bir e-posta adresi girin', invalid_phone: 'Numarayı ülke koduyla girin',
      invalid_number: 'Bir sayı girin', invalid_date: 'Geçerli bir tarih girin', not_an_option: 'Seçeneklerden birini seçin',
      too_long: 'Metin çok uzun', invalid_value: 'Bu alanı kontrol edin', yes: 'Evet',
    },
  }
  function langOf(setting) {
    var pick = function (l) { l = String(l || '').slice(0, 2); return T[l] ? l : null }
    return (setting && setting !== 'auto' && pick(setting)) || pick(PAGE_LANG) || 'en'
  }
  function tr(lang, k, vars) {
    var s = (T[lang] && T[lang][k]) || T.en[k] || k
    if (vars) for (var v in vars) s = s.split('{' + v + '}').join(vars[v])
    return s
  }

  /* ── Small helpers ─────────────────────────────────────────────────────── */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag)
    if (attrs) for (var a in attrs) {
      if (a === 'text') n.textContent = attrs[a]
      else if (a === 'class') n.className = attrs[a]
      else if (a.slice(0, 2) === 'on') n.addEventListener(a.slice(2), attrs[a])
      else if (attrs[a] !== null && attrs[a] !== undefined && attrs[a] !== false) n.setAttribute(a, attrs[a] === true ? '' : attrs[a])
    }
    ;(kids || []).forEach(function (k) { if (k) n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k) })
    return n
  }
  // Static icon markup only (never account text).
  function icon(svgPath, size) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size || 26); s.setAttribute('height', size || 26)
    s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false')
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('d', svgPath); p.setAttribute('fill', 'currentColor'); s.appendChild(p)
    return s
  }
  var WA_ICON = 'M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.04c-.24.69-1.42 1.32-1.96 1.36-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.92-4.66-4.1-.13-.18-1.11-1.48-1.11-2.82 0-1.34.7-2 .95-2.27.25-.27.54-.34.72-.34l.52.01c.17 0 .39-.06.61.47.23.55.78 1.89.85 2.03.07.14.11.3.02.48-.09.18-.14.3-.27.46-.14.16-.29.36-.41.48-.14.14-.28.29-.12.56.16.27.71 1.17 1.52 1.9 1.05.93 1.93 1.22 2.2 1.36.27.14.43.11.59-.07.16-.18.68-.79.86-1.07.18-.27.36-.23.61-.14.25.09 1.59.75 1.86.89.27.14.45.2.52.32.07.11.07.66-.17 1.35Z'
  var CHAT_ICON = 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8.4L4 21.5V18a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm5 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'
  var X_ICON = 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4Z'
  var safeUrl = function (u) { try { var x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null } catch (e) { return null } }

  function api(path, body) {
    var opts = body ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body), credentials: 'omit' } : { credentials: 'omit' }
    return fetch(BASE + path, opts).then(function (r) {
      if (r.status === 204) return { ok: true, status: 204, data: {} }
      return r.json().catch(function () { return {} }).then(function (d) { return { ok: r.ok, status: r.status, data: d || {} } })
    })
  }
  function beacon(body) {
    if (!KEY) return
    var data = JSON.stringify(body)
    try { if (navigator.sendBeacon && navigator.sendBeacon(BASE + '/api/public/site/event', new Blob([data], { type: 'text/plain' }))) return } catch (e) { /* fall back */ }
    try { fetch(BASE + '/api/public/site/event', { method: 'POST', body: data, headers: { 'Content-Type': 'text/plain' }, keepalive: true, credentials: 'omit' }) } catch (e) { /* ignore */ }
  }
  var warned = {}
  function warn(code) { if (!warned[code] && window.console) { warned[code] = 1; console.warn('[WABEK] ' + code) } }
  function store(kind, k, v) {
    try { var s = window[kind]; if (v === undefined) return s.getItem(k); s.setItem(k, v) } catch (e) { return null }
  }
  function token() {
    var t = store('sessionStorage', 'wabek_chat_token')
    if (t && /^[A-Za-z0-9]{20,64}$/.test(t)) return t
    var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', a = new Uint8Array(32), out = ''
    ;(window.crypto || window.msCrypto).getRandomValues(a)
    for (var i = 0; i < a.length; i++) out += abc[a[i] % abc.length]
    store('sessionStorage', 'wabek_chat_token', out)
    return out
  }
  var pageInfo = function () { return { url: location.href, ref: document.referrer || '' } }
  function isMobile() { return window.matchMedia && window.matchMedia('(max-width: 767px)').matches }
  function readable(hex) { // white or near-black text for a background colour
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#fff'
    var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255
    return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#0b1f24' : '#fff'
  }

  var BASE_CSS =
    ':host{all:initial}*{box-sizing:border-box;font-family:inherit}' +
    '.w{font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",Tahoma,Arial,sans-serif;font-size:14px;line-height:1.45;color:#0b1f24}' +
    'button{font:inherit;cursor:pointer}a{color:inherit}' +
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
    ':focus-visible{outline:3px solid #12B5BE;outline-offset:2px}'

  /* ── Floating layer (button + chat) ────────────────────────────────────── */
  function floating(position) {
    var host = el('div', { 'data-wabek': 'floating' })
    host.style.cssText = 'position:fixed;z-index:2147483000;bottom:0;' + (position === 'left' ? 'left:0' : 'right:0')
    document.body.appendChild(host)
    var root = host.attachShadow({ mode: 'closed' })
    root.host_ = host
    return root
  }

  var buttonHost = null // hidden while the chat panel is open (no overlap on small screens)
  function renderButton(cfg, chatBelow) {
    var lang = langOf('auto')
    var root = floating(cfg.position)
    buttonHost = root.host_
    var side = cfg.position === 'left' ? 'left' : 'right'
    var bottom = chatBelow ? 92 : 20
    var style = el('style', { text: BASE_CSS +
      '.wrap{position:fixed;' + side + ':20px;bottom:' + bottom + 'px;display:flex;flex-direction:column;align-items:' + (side === 'left' ? 'flex-start' : 'flex-end') + ';gap:10px;opacity:0;transform:translateY(12px);transition:opacity .3s,transform .3s}' +
      '.wrap.on{opacity:1;transform:none}' +
      '.btn{display:inline-flex;align-items:center;gap:10px;height:58px;min-width:58px;padding:0 16px;justify-content:center;border:0;border-radius:999px;box-shadow:0 10px 30px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12);text-decoration:none;font-weight:600;font-size:15px;transition:transform .15s}' +
      '.btn:hover{transform:translateY(-2px)}.btn.icon{padding:0;width:58px}' +
      '.bubble{position:relative;max-width:260px;background:#fff;color:#0b1f24;border-radius:16px;padding:12px 34px 12px 14px;box-shadow:0 10px 30px rgba(0,0,0,.16);font-size:14px}' +
      '.bubble[dir=rtl]{padding:12px 14px 12px 34px}' +
      '.bx{position:absolute;top:6px;right:6px;width:24px;height:24px;border:0;background:transparent;color:#5b6b70;border-radius:8px;display:flex;align-items:center;justify-content:center}' +
      '.bubble[dir=rtl] .bx{right:auto;left:6px}' +
      '@media (prefers-reduced-motion:reduce){.wrap,.btn{transition:none}}'
    })
    var wrap = el('div', { class: 'wrap w' })
    var a = el('a', { class: 'btn' + (cfg.label ? '' : ' icon'), href: cfg.href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': cfg.label || tr(lang, 'wa') })
    a.style.background = cfg.color; a.style.color = cfg.text_color
    a.appendChild(icon(WA_ICON, 28))
    if (cfg.label) a.appendChild(el('span', { text: cfg.label }))
    a.addEventListener('click', function () { var p = pageInfo(); beacon({ key: KEY, kind: 'button_click', url: p.url, ref: p.ref }) })
    if (cfg.greeting && store('sessionStorage', 'wabek_greet_closed') !== '1') {
      var dir = /[؀-ۿ]/.test(cfg.greeting) ? 'rtl' : 'ltr'
      var bubble = el('div', { class: 'bubble', dir: dir, role: 'status' }, [
        el('span', { text: cfg.greeting }),
        el('button', { class: 'bx', type: 'button', 'aria-label': tr(lang, 'close'), onclick: function () { bubble.remove(); store('sessionStorage', 'wabek_greet_closed', '1') } }, [icon(X_ICON, 14)]),
      ])
      bubble.style.display = 'none'
      wrap.appendChild(bubble)
      setTimeout(function () { bubble.style.display = '' }, (cfg.delay_s || 0) * 1000 + 2500)
    }
    wrap.appendChild(a)
    root.appendChild(style); root.appendChild(wrap)
    setTimeout(function () { wrap.classList.add('on') }, (cfg.delay_s || 0) * 1000 + 50)
  }

  /* ── Chat widget ───────────────────────────────────────────────────────── */
  function renderChat(cfg) {
    var lang = langOf(cfg.language)
    var rtl = lang === 'ar'
    var root = floating(cfg.position)
    var side = cfg.position === 'left' ? 'left' : 'right'
    var c = cfg.color, ink = readable(c)
    root.appendChild(el('style', { text: BASE_CSS +
      '.fab{position:fixed;' + side + ':20px;bottom:20px;width:58px;height:58px;border-radius:999px;border:0;background:' + c + ';color:' + ink + ';display:flex;align-items:center;justify-content:center;box-shadow:0 10px 30px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.12)}' +
      '.panel{position:fixed;' + side + ':20px;bottom:92px;width:370px;max-width:calc(100vw - 24px);height:560px;max-height:calc(100vh - 120px);background:#fff;border-radius:20px;box-shadow:0 24px 60px rgba(0,0,0,.22);display:flex;flex-direction:column;overflow:hidden}' +
      '.panel[hidden]{display:none}' +
      '@media (max-width:480px){.panel{' + side + ':12px;bottom:84px;width:calc(100vw - 24px);height:calc(100vh - 110px)}}' +
      '.hd{background:' + c + ';color:' + ink + ';padding:16px 18px;display:flex;align-items:center;gap:12px}' +
      '.hd h2{margin:0;font-size:16px;font-weight:700;flex:1}' +
      '.ib{width:32px;height:32px;border:0;border-radius:10px;background:rgba(255,255,255,.18);color:inherit;display:flex;align-items:center;justify-content:center}' +
      '.body{flex:1;overflow:auto;padding:16px;display:flex;flex-direction:column;gap:10px;background:#f5f8f9}' +
      '.msg{max-width:85%;padding:10px 12px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}' +
      '.bot{background:#fff;border:1px solid #e3eaec;align-self:flex-start;border-start-start-radius:4px}' +
      '.me{background:' + c + ';color:' + ink + ';align-self:flex-end;border-start-end-radius:4px}' +
      '.msg b{display:block;margin-bottom:4px}.msg>a{display:block;margin-top:8px;font-weight:600;color:#0d7f86}.links a{font-weight:600;color:#0d7f86}' +
      '.muted{color:#5b6b70;font-size:13px}.links{margin:6px 0 0;padding:0;list-style:none}.links li{margin-top:4px}' +
      '.cta{align-self:stretch;display:flex;align-items:center;justify-content:center;gap:8px;height:44px;border:0;border-radius:12px;background:#25D366;color:#fff;font-weight:700;text-decoration:none}' +
      '.ft{display:flex;gap:8px;padding:12px;border-top:1px solid #e3eaec;background:#fff}' +
      '.ft input{flex:1;height:42px;border:1px solid #cfdadd;border-radius:12px;padding:0 12px;font:inherit;color:#0b1f24;background:#fff}' +
      '.ft button{height:42px;padding:0 14px;border:0;border-radius:12px;background:' + c + ';color:' + ink + ';font-weight:600}' +
      '.ft button:disabled{opacity:.6;cursor:default}' +
      '.frm{display:flex;flex-direction:column;gap:10px;background:#fff;border:1px solid #e3eaec;border-radius:14px;padding:14px}' +
      '.frm label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600}' +
      '.frm input{height:40px;border:1px solid #cfdadd;border-radius:10px;padding:0 10px;font:inherit;font-weight:400;color:#0b1f24;background:#fff}' +
      '.frm input[aria-invalid=true]{border-color:#d92d20}.err{color:#d92d20;font-size:12px;font-weight:500}' +
      '.hint{color:#5b6b70;font-size:12px;font-weight:400}.row{display:flex;gap:8px}.row>*{flex:1}' +
      '.ghost{height:40px;border:1px solid #cfdadd;border-radius:10px;background:#fff;color:#0b1f24}'
    }))
    var t = function (k, v) { return tr(lang, k, v) }
    var panel = el('div', { class: 'panel w', hidden: true, role: 'dialog', 'aria-label': cfg.title || t('chat_title'), dir: rtl ? 'rtl' : 'ltr', lang: lang })
    var body = el('div', { class: 'body', 'aria-live': 'polite' })
    var input = el('input', { type: 'text', maxlength: '1000', placeholder: t('placeholder'), 'aria-label': t('placeholder') })
    var sendBtn = el('button', { type: 'submit', text: t('send') })
    var foot = el('form', { class: 'ft' }, [input, sendBtn])
    var fab = el('button', { class: 'fab', type: 'button', 'aria-label': t('open_chat'), 'aria-expanded': 'false' }, [icon(CHAT_ICON, 26)])
    var lastQuestion = '', opened = false, offered = false
    panel.appendChild(el('div', { class: 'hd' }, [
      el('h2', { text: cfg.title || t('chat_title') }),
      el('button', { class: 'ib', type: 'button', 'aria-label': t('close'), onclick: toggle }, [icon(X_ICON, 18)]),
    ]))
    panel.appendChild(body); panel.appendChild(foot)
    root.appendChild(panel); root.appendChild(fab)
    fab.addEventListener('click', toggle)

    function bot(nodes) { var m = el('div', { class: 'msg bot', dir: 'auto' }, nodes); body.appendChild(m); body.scrollTop = body.scrollHeight; return m }
    function me(text) { body.appendChild(el('div', { class: 'msg me', dir: 'auto', text: text })); body.scrollTop = body.scrollHeight }
    function toggle() {
      var show = panel.hidden
      panel.hidden = !show
      fab.setAttribute('aria-expanded', String(show))
      fab.replaceChildren(icon(show ? X_ICON : CHAT_ICON, 26))
      if (buttonHost) buttonHost.style.display = show ? 'none' : ''
      if (show && !opened) {
        opened = true
        bot([el('span', { text: cfg.greeting || t('greeting') })])
        var p = pageInfo(); beacon({ key: KEY, kind: 'chat_open', url: p.url, ref: p.ref })
      }
      if (show) setTimeout(function () { input.focus() }, 30)
    }
    function offer() {
      if (offered) return
      offered = true
      var btn = el('button', { class: 'cta', type: 'button' }, [icon(WA_ICON, 20), el('span', { text: t('continue_wa') })])
      btn.addEventListener('click', function () { btn.remove(); offered = false; handoffForm() })
      body.appendChild(btn); body.scrollTop = body.scrollHeight
    }
    foot.addEventListener('submit', function (e) {
      e.preventDefault()
      var q = input.value.trim()
      if (q.length < 2) return
      lastQuestion = q; input.value = ''; me(q)
      var p = pageInfo()
      var ask = { action: 'ask', key: KEY, token: token(), question: q, url: p.url, ref: p.ref, lang: lang }
      if (!cfg.kb) {
        // Nothing to look up: the question is kept for the team, the visitor goes on at once.
        api('/api/public/site/chat', ask).catch(function () { /* the hand-off sends it again */ })
        bot([el('span', { text: cfg.offline_text || t('to_wa') })]); offer(); return
      }
      sendBtn.disabled = true
      var wait = bot([el('span', { class: 'muted', text: t('thinking') })])
      api('/api/public/site/chat', ask).then(function (r) {
        wait.remove()
        if (!r.ok) { bot([el('span', { text: r.status === 429 ? t('err_rate') : t('err') })]); offer(); return }
        var d = r.data
        if (d.answer) {
          var kids = [el('b', { text: d.answer.title }), el('span', { text: d.answer.text })]
          var u = d.answer.url && safeUrl(d.answer.url)
          if (u) kids.push(el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: t('read_more') }))
          bot(kids)
        } else {
          var nodes = [el('span', { text: cfg.offline_text || t('no_answer') })]
          var rel = (d.related || []).filter(function (x) { return x.url && safeUrl(x.url) })
          if (rel.length) {
            nodes.push(el('div', { class: 'muted', text: t('related') }))
            nodes.push(el('ul', { class: 'links' }, rel.map(function (x) { return el('li', null, [el('a', { href: safeUrl(x.url), target: '_blank', rel: 'noopener noreferrer', text: x.title })]) })))
          }
          bot(nodes)
        }
        offer()
      }).catch(function () { wait.remove(); bot([el('span', { text: t('err') })]); offer() }).then(function () { sendBtn.disabled = false })
    })

    function handoffForm() {
      foot.hidden = true
      var err = {}
      function fld(name, label, type, extra) {
        var attrs = Object.assign({ name: name, type: type, autocomplete: name === 'phone' ? 'tel' : name }, extra || {})
        delete attrs.hint
        var inp = el('input', attrs)
        var e = el('span', { class: 'err', role: 'alert' })
        err[name] = { inp: inp, e: e }
        return el('label', null, [el('span', { text: label }), inp, extra && extra.hint ? el('span', { class: 'hint', text: extra.hint }) : null, e])
      }
      var form = el('form', { class: 'frm', novalidate: true }, [
        fld('name', t('name'), 'text', { maxlength: '120', required: true }),
        fld('phone', t('phone'), 'tel', { maxlength: '32', required: true, dir: 'ltr', hint: t('phone_hint') }),
        cfg.ask_email ? fld('email', t('email_opt'), 'email', { maxlength: '200', dir: 'ltr' }) : null,
      ])
      var go = el('button', { class: 'cta', type: 'submit' }, [icon(WA_ICON, 20), el('span', { text: t('continue_wa') })])
      var back = el('button', { class: 'ghost', type: 'button', text: t('back') })
      form.appendChild(el('div', { class: 'row' }, [back, go]))
      back.addEventListener('click', function () { form.remove(); foot.hidden = false; offer() })
      body.appendChild(form); body.scrollTop = body.scrollHeight
      err.name.inp.focus()
      form.addEventListener('submit', function (e) {
        e.preventDefault()
        var v = function (n) { return err[n] ? err[n].inp.value.trim() : '' }
        var bad = false
        Object.keys(err).forEach(function (n) { err[n].e.textContent = ''; err[n].inp.removeAttribute('aria-invalid') })
        if (!v('name')) { err.name.e.textContent = t('required'); err.name.inp.setAttribute('aria-invalid', 'true'); bad = true }
        if (!v('phone')) { err.phone.e.textContent = t('required'); err.phone.inp.setAttribute('aria-invalid', 'true'); bad = true }
        if (bad) return
        go.disabled = true
        var p = pageInfo()
        api('/api/public/site/chat', { action: 'handoff', key: KEY, token: token(), name: v('name'), phone: v('phone'), email: v('email') || undefined, question: lastQuestion || undefined, url: p.url, ref: p.ref, lang: lang }).then(function (r) {
          go.disabled = false
          if (!r.ok) {
            var f = (r.data && r.data.fields) || {}
            var any = false
            Object.keys(f).forEach(function (n) { if (err[n]) { any = true; err[n].e.textContent = t(f[n]); err[n].inp.setAttribute('aria-invalid', 'true') } })
            if (!any) bot([el('span', { text: r.status === 429 ? t('err_rate') : t('err') })])
            return
          }
          var href = safeUrl(r.data.href)
          form.remove()
          var link = href ? el('a', { class: 'cta', href: href, target: '_blank', rel: 'noopener noreferrer' }, [icon(WA_ICON, 20), el('span', { text: t('open_wa') })]) : null
          bot([el('span', { text: t('handoff_done') }), el('div', { class: 'muted', text: t('ref', { code: r.data.code || '' }) })])
          if (link) { body.appendChild(link); body.scrollTop = body.scrollHeight; try { window.open(href, '_blank', 'noopener') } catch (x) { /* the link stays */ } }
        }).catch(function () { go.disabled = false; bot([el('span', { text: t('err') })]) })
      })
    }
  }

  /* ── Lead forms ────────────────────────────────────────────────────────── */
  function renderForm(div) {
    if (div.getAttribute('data-wabek-ready')) return
    div.setAttribute('data-wabek-ready', '1')
    var id = div.getAttribute('data-wabek-form') || ''
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return warn('invalid form id')
    var p = pageInfo()
    api('/api/public/site/form?id=' + encodeURIComponent(id) + '&url=' + encodeURIComponent(p.url)).then(function (r) {
      if (!r.ok || !r.data.form) return warn(r.data && r.data.code === 'domain_not_allowed' ? 'this website is not in the allowed domains' : 'form not available')
      buildForm(div, r.data.form)
      beacon({ key: KEY, kind: 'form_view', form: id, url: p.url, ref: p.ref })
    }).catch(function () { warn('form could not be loaded') })
  }

  function buildForm(div, f) {
    var s = f.style || {}
    var lang = langOf(s.language)
    var t = function (k, v) { return tr(lang, k, v) }
    var dark = s.theme === 'dark' || (s.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
    var c = s.color || '#12B5BE', ink = readable(c), r = Math.max(0, Math.min(24, s.radius == null ? 12 : s.radius))
    var bg = dark ? '#0f1c20' : '#ffffff', fg = dark ? '#e8f1f2' : '#0b1f24', line = dark ? '#2a3b40' : '#cfdadd', muted = dark ? '#9fb2b6' : '#5b6b70', field = dark ? '#16262b' : '#ffffff'
    var root = div.shadowRoot || div.attachShadow({ mode: 'open' })
    root.replaceChildren()
    root.appendChild(el('style', { text: BASE_CSS +
      '.f{position:relative;display:flex;flex-direction:column;gap:14px;background:' + bg + ';color:' + fg + ';border:1px solid ' + line + ';border-radius:' + (r + 4) + 'px;padding:20px;max-width:560px}' +
      '.fl{display:flex;flex-direction:column;gap:6px}.lb{font-weight:600;font-size:14px}.rq{color:#d92d20;margin-inline-start:2px}' +
      'input,select,textarea{width:100%;border:1px solid ' + line + ';border-radius:' + r + 'px;background:' + field + ';color:' + fg + ';font:inherit;padding:10px 12px;min-height:44px}' +
      'textarea{min-height:96px;resize:vertical}input:focus,select:focus,textarea:focus{outline:none;border-color:' + c + ';box-shadow:0 0 0 3px ' + c + '33}' +
      '[aria-invalid=true]{border-color:#d92d20}.err{color:#d92d20;font-size:12.5px}.chk{display:flex;gap:10px;align-items:flex-start;font-size:14px}' +
      '.chk input{width:18px;height:18px;min-height:0;margin-top:2px;flex:none;accent-color:' + c + '}' +
      '.sb{height:48px;border:0;border-radius:' + r + 'px;background:' + c + ';color:' + ink + ';font-weight:700;font-size:15px}.sb:disabled{opacity:.65;cursor:default}' +
      '.ok{padding:18px;border-radius:' + r + 'px;background:' + c + '1f;color:' + fg + ';font-weight:600}.gen{color:#d92d20;font-size:13.5px}' +
      '.hp{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;opacity:0;pointer-events:none}.ph{color:' + muted + '}'
    }))
    var form = el('form', { class: 'f w', novalidate: true, dir: lang === 'ar' ? 'rtl' : 'ltr', lang: lang })
    form.style.color = fg
    var controls = {}
    var uid = 'wf' + Math.random().toString(36).slice(2, 8)
    ;(f.fields || []).forEach(function (fd) {
      var cid = uid + '-' + fd.key, eid = cid + '-e'
      var inp
      var common = { id: cid, name: fd.key, 'aria-describedby': eid, required: fd.required || null }
      if (fd.type === 'textarea') inp = el('textarea', Object.assign({ maxlength: '2000', placeholder: fd.placeholder || null }, common))
      else if (fd.type === 'select') {
        inp = el('select', common, [el('option', { value: '', text: fd.placeholder || t('choose') })].concat((fd.options || []).map(function (o) { return el('option', { value: o, text: o }) })))
      } else if (fd.type === 'checkbox') inp = el('input', Object.assign({ type: 'checkbox' }, common))
      else {
        var type = { email: 'email', phone: 'tel', number: 'text', date: 'date', text: 'text' }[fd.type] || 'text'
        inp = el('input', Object.assign({ type: type, maxlength: fd.type === 'phone' ? '32' : '200', placeholder: fd.placeholder || (fd.type === 'phone' ? t('phone_hint') : null),
          inputmode: fd.type === 'number' ? 'decimal' : fd.type === 'phone' ? 'tel' : null, dir: fd.type === 'email' ? 'ltr' : fd.type === 'phone' && lang === 'ar' ? 'rtl' : null,
          autocomplete: fd.type === 'phone' ? 'tel' : fd.type === 'email' ? 'email' : fd.key === 'name' ? 'name' : null }, common))
      }
      var e = el('div', { class: 'err', id: eid, role: 'alert' })
      controls[fd.key] = { inp: inp, e: e, fd: fd }
      var label = el('label', { for: cid, class: fd.type === 'checkbox' ? '' : 'lb' }, [fd.label, fd.required ? el('span', { class: 'rq', 'aria-hidden': 'true', text: '*' }) : null])
      form.appendChild(fd.type === 'checkbox'
        ? el('div', { class: 'fl' }, [el('div', { class: 'chk' }, [inp, label]), e])
        : el('div', { class: 'fl' }, [label, inp, e]))
    })
    // Honeypot (bots fill every input).
    var hp = el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' })
    form.appendChild(el('div', { class: 'hp', 'aria-hidden': 'true' }, [hp]))
    var consent = null
    if (f.consent !== null && f.consent !== undefined) {
      consent = el('input', { type: 'checkbox', id: uid + '-consent' })
      form.appendChild(el('div', { class: 'chk' }, [consent, el('label', { for: uid + '-consent', text: f.consent || t('consent') })]))
    }
    var gen = el('div', { class: 'gen', role: 'alert' })
    var btn = el('button', { class: 'sb', type: 'submit', text: f.submit_label || t('submit') })
    form.appendChild(gen); form.appendChild(btn)
    root.appendChild(form)
    var shownAt = Date.now()

    function setErr(key, code) {
      var cx = controls[key]; if (!cx) return
      cx.e.textContent = code ? t(code) : ''
      if (code) cx.inp.setAttribute('aria-invalid', 'true'); else cx.inp.removeAttribute('aria-invalid')
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault()
      gen.textContent = ''
      var values = {}, first = null
      Object.keys(controls).forEach(function (k) {
        var cx = controls[k], v = cx.fd.type === 'checkbox' ? cx.inp.checked : cx.inp.value.trim()
        values[k] = v
        var missing = cx.fd.required && (v === '' || v === false)
        setErr(k, missing ? 'required' : '')
        if (missing && !first) first = cx.inp
      })
      if (first) { first.focus(); return }
      btn.disabled = true; btn.textContent = t('sending')
      var p = pageInfo()
      api('/api/public/site/submit', { form: f.id, values: values, consent: consent ? consent.checked : false, url: p.url, ref: p.ref, website: hp.value, elapsed: Date.now() - shownAt }).then(function (res) {
        if (res.ok) {
          var done = el('div', { class: 'ok', role: 'status', text: (res.data && res.data.message) || f.success_message || t('success') })
          form.replaceWith(done)
          var to = res.data && res.data.redirect_url && safeUrl(res.data.redirect_url)
          if (to) setTimeout(function () { location.href = to }, 1200)
          return
        }
        var errs = (res.data && res.data.fields) || null
        if (errs) { var firstBad = null; Object.keys(errs).forEach(function (k) { setErr(k, errs[k]); if (!firstBad && controls[k]) firstBad = controls[k].inp }); if (firstBad) firstBad.focus() }
        else gen.textContent = res.status === 429 ? t('err_rate') : t('err')
      }).catch(function () { gen.textContent = t('err') }).then(function () {
        if (btn.isConnected) { btn.disabled = false; btn.textContent = f.submit_label || t('submit') }
      })
    })
  }

  function scanForms(rootNode) {
    var list = (rootNode || document).querySelectorAll ? (rootNode || document).querySelectorAll('[data-wabek-form]') : []
    for (var i = 0; i < list.length; i++) renderForm(list[i])
  }

  /* ── Start ─────────────────────────────────────────────────────────────── */
  function start() {
    scanForms(document)
    if (window.MutationObserver) {
      var pending = false
      new MutationObserver(function () {
        if (pending) return
        pending = true
        setTimeout(function () { pending = false; scanForms(document) }, 300)
      }).observe(document.body, { childList: true, subtree: true })
    }
    if (!/^[A-Za-z0-9]{16,40}$/.test(KEY)) { if (KEY) warn('invalid data-key'); return }
    var p = pageInfo()
    api('/api/public/site/config?key=' + encodeURIComponent(KEY) + '&url=' + encodeURIComponent(p.url) + '&ref=' + encodeURIComponent(p.ref)).then(function (r) {
      if (!r.ok) return warn(r.data && r.data.code === 'domain_not_allowed' ? 'this website is not in the allowed domains' : 'site key not found')
      var b = r.data.button, ch = r.data.chat
      var deviceOk = b && (isMobile() ? b.mobile : b.desktop)
      if (ch) renderChat(ch)
      if (b && deviceOk && b.href) renderButton(b, !!ch && ch.position === b.position)
    }).catch(function () { warn('could not load the site settings') })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
