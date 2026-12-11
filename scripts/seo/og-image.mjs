#!/usr/bin/env node
// Renders the site's default share images (1200×630 JPEG, one per language)
// into public/og/: the logo mark and the tagline on the brand gradient.
//
//   node scripts/seo/og-image.mjs [--fonts <dir with readex-pro-*.woff2>]
//
// Uses the pre-installed Playwright Chromium. Readex Pro (the site font) is
// used when --fonts points at the @fontsource/readex-pro "files" folder;
// otherwise DejaVu Sans from public/fonts (it has Arabic glyphs too).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
// Playwright is pre-installed globally in CI/dev containers; it is not an app dependency.
const { chromium } = createRequire(import.meta.url)('playwright')

const ROOT = process.cwd()
const OUT_DIR = path.join(ROOT, 'public/og')
const argFonts = process.argv.indexOf('--fonts')
const fontsDir = argFonts > 0 ? process.argv[argFonts + 1] : null

const b64 = f => fs.readFileSync(f).toString('base64')
const logo = 'data:image/png;base64,' + b64(path.join(ROOT, 'public/brand/logo-mark-512.png'))

function fontFaces() {
  if (fontsDir && fs.existsSync(fontsDir)) {
    const faces = []
    for (const w of [500, 700]) {
      for (const sub of ['arabic', 'latin', 'latin-ext']) {
        const f = path.join(fontsDir, `readex-pro-${sub}-${w}-normal.woff2`)
        if (fs.existsSync(f)) faces.push(`@font-face{font-family:Brand;font-weight:${w};src:url(data:font/woff2;base64,${b64(f)}) format('woff2')}`)
      }
    }
    if (faces.length) return faces.join('\n')
  }
  return [
    `@font-face{font-family:Brand;font-weight:500;src:url(data:font/ttf;base64,${b64(path.join(ROOT, 'public/fonts/DejaVuSans.ttf'))}) format('truetype')}`,
    `@font-face{font-family:Brand;font-weight:700;src:url(data:font/ttf;base64,${b64(path.join(ROOT, 'public/fonts/DejaVuSans-Bold.ttf'))}) format('truetype')}`,
  ].join('\n')
}

// Product facts only (no numbers, no claims).
const COPY = {
  en: { dir: 'ltr', title: 'The WhatsApp-first CRM', sub: 'Inbox · Sales · Commerce · Support · AI · Automation' },
  ar: { dir: 'rtl', title: 'نظام CRM يبدأ من واتساب', sub: 'صندوق الوارد · المبيعات · التجارة · الدعم · الذكاء الاصطناعي · الأتمتة' },
  fr: { dir: 'ltr', title: 'Le CRM pensé pour WhatsApp', sub: 'Boîte de réception · Ventes · Commerce · Support · IA · Automatisation' },
  tr: { dir: 'ltr', title: 'WhatsApp öncelikli CRM', sub: 'Gelen kutusu · Satış · E-ticaret · Destek · Yapay zekâ · Otomasyon' },
}

const html = (lang, c) => `<!doctype html><html lang="${lang}" dir="${c.dir}"><head><meta charset="utf-8"><style>
${fontFaces()}
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:630px}
body{font-family:Brand,sans-serif;background:linear-gradient(135deg,#12B5BE 0%,#8BE07A 100%);color:#04282C;position:relative;overflow:hidden}
.glow{position:absolute;inset:auto -160px -260px auto;width:720px;height:720px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.35),rgba(255,255,255,0) 65%)}
.wrap{position:absolute;inset:0;padding:72px 84px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:22px}
.mark{width:104px;height:104px;border-radius:28px;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 14px 40px rgba(4,40,44,.18)}
.mark img{width:84px;height:84px}
.name{font-size:56px;font-weight:700;letter-spacing:.04em}
h1{font-size:${lang === 'ar' ? 74 : 70}px;line-height:1.15;font-weight:700;max-width:960px}
p{margin-top:22px;font-size:30px;font-weight:500;color:rgba(4,40,44,.82);max-width:1000px;line-height:1.4}
.url{font-size:28px;font-weight:700;direction:ltr;unicode-bidi:isolate;background:rgba(255,255,255,.55);padding:10px 22px;border-radius:999px;align-self:flex-start}
</style></head><body><div class="glow"></div><div class="wrap">
<div class="brand"><div class="mark"><img src="${logo}" alt=""></div><div class="name" dir="ltr">WABEK</div></div>
<div><h1>${c.title}</h1><p>${c.sub}</p></div>
<div class="url">waabek.com</div>
</div></body></html>`

fs.mkdirSync(OUT_DIR, { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  for (const [lang, c] of Object.entries(COPY)) {
    await page.setContent(html(lang, c), { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)
    const file = path.join(OUT_DIR, `wabek-og-${lang}.jpg`)
    await page.screenshot({ path: file, type: 'jpeg', quality: 86, clip: { x: 0, y: 0, width: 1200, height: 630 } })
    console.log(file, Math.round(fs.statSync(file).size / 1024) + ' KB')
  }
} finally {
  await browser.close()
}
