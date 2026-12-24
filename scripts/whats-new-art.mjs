// Draws the pictures of the "What's new" notice and email into public/brand/whats-new/.
// Mail clients do not show SVG, so everything is a PNG at twice its size.
//   node scripts/whats-new-art.mjs
import { createRequire } from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const icons = require('@heroicons/react/24/outline')
const OUT = path.resolve('public/brand/whats-new')

const ITEMS = { logs: 'ClipboardDocumentCheckIcon', reviews: 'SparklesIcon', quotes: 'DocumentTextIcon', look: 'MoonIcon', restore: 'ArrowUturnLeftIcon' }
const icon = (name, size, color, sw = 1.7) => renderToStaticMarkup(React.createElement(icons[name], { width: size, height: size, style: { color, display: 'block' }, strokeWidth: sw }))
const bar = (w, o = 0.8, h = 8) => `<i style="display:block;width:${w}px;height:${h}px;border-radius:9px;background:rgba(234,247,245,${o})"></i>`
const row = (tone, a, b, pill) => `<div style="display:flex;align-items:center;gap:13px;padding:11px 16px;border-top:1px solid rgba(255,255,255,.07)">
  <i style="width:30px;height:30px;border-radius:50%;background:${tone};flex:none"></i>
  <span style="flex:1;display:grid;gap:7px">${bar(a, 0.82)}${bar(b, 0.28, 6)}</span>${pill}</div>`
const okPill = `<span style="display:flex;border-radius:99px;padding:5px 11px;background:rgba(139,224,122,.16)"><svg width="22" height="14" viewBox="0 0 22 14" fill="none" stroke="#8BE07A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 7.5 5.5 11.5 13 3"/><path d="M9.5 10.5 10.5 11.5 18.5 3"/></svg></span>`
const whyPill = `<span style="display:flex;align-items:center;gap:7px;border-radius:99px;padding:5px 11px;background:rgba(255,196,102,.17)"><b style="font:800 13px/14px sans-serif;color:#FFC466">!</b>${bar(34, 0.55, 6).replace('234,247,245', '255,196,102')}</span>`
const glass = 'position:absolute;border-radius:20px;border:1px solid rgba(255,255,255,.16);box-shadow:0 26px 60px rgba(0,10,12,.5)'

const hero = `<div id="x" style="position:relative;width:560px;height:236px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 86%,transparent),linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent);-webkit-mask-composite:source-in">
  <div style="position:absolute;left:130px;top:10px;width:300px;height:220px;border-radius:50%;background:radial-gradient(closest-side,rgba(18,181,190,.5),rgba(18,181,190,0))"></div>
  <div style="${glass};left:122px;top:22px;width:316px;background:linear-gradient(160deg,#0F4A50,#08343A)">
    <div style="display:flex;align-items:center;gap:7px;padding:14px 16px"><i style="width:9px;height:9px;border-radius:9px;background:#8BE07A"></i>${bar(92, 0.9, 9)}<span style="flex:1"></span>${bar(38, 0.2, 9)}</div>
    ${row('linear-gradient(135deg,#12B5BE,#8BE07A)', 118, 74, okPill)}
    ${row('linear-gradient(135deg,#5AC8E0,#12B5BE)', 90, 104, okPill)}
    ${row('linear-gradient(135deg,#FFD58A,#FF9F6B)', 106, 62, whyPill)}
    ${row('linear-gradient(135deg,#8BE07A,#12B5BE)', 84, 92, okPill)}
  </div>
  <div style="${glass};left:36px;top:62px;width:126px;padding:15px;background:#F4FBFA;transform:rotate(-5deg)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><i style="width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#12B5BE,#8BE07A)"></i><i style="width:34px;height:7px;border-radius:9px;background:#C9DEDD"></i></div>
    ${[96, 78, 88].map(w => `<i style="display:block;margin:0 0 8px auto;width:${w}px;height:6px;border-radius:9px;background:#D7E6E5"></i>`).join('')}
    <i style="display:block;margin-top:12px;height:20px;border-radius:7px;background:#06363B"></i>
  </div>
  <div style="${glass};right:34px;top:44px;width:118px;height:124px;background:linear-gradient(160deg,#14626A,#0A3F45);transform:rotate(5deg);display:grid;place-items:center">
    <svg width="84" height="84" viewBox="0 0 84 84" fill="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#12B5BE"/><stop offset="1" stop-color="#8BE07A"/></linearGradient></defs>
    <circle cx="42" cy="42" r="35" stroke="rgba(255,255,255,.12)" stroke-width="8"/><circle cx="42" cy="42" r="35" stroke="url(#g)" stroke-width="8" stroke-linecap="round" stroke-dasharray="180 220" transform="rotate(-90 42 42)"/>
    <path d="M42 27.5l4.3 9.2 10.1 1.2-7.5 6.9 2 10L42 49.8l-8.9 5 2-10-7.5-6.9 10.1-1.2z" fill="#EAF7F5"/></svg>
  </div>
  <svg style="position:absolute;inset:0" width="560" height="236" fill="#8BE07A"><path d="M466 24l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"/><path d="M86 50l2.300 6 6 2.300-6 2.300-2.300 6-2.300-6-6-2.300 6-2.300z" fill="#5AD3DA"/><circle cx="526" cy="204" r="3.500" fill="#5AD3DA"/><circle cx="36" cy="28" r="3"/></svg>
</div>`
const tile = name => `<div id="x" style="width:44px;height:44px;border-radius:13px;background:linear-gradient(135deg,#12B5BE,#8BE07A);display:grid;place-items:center">${icon(name, 24, '#04282C')}</div>`

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 700, height: 400 } })
const draw = async (html, file) => {
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:transparent}</style>${html}`)
  await page.locator('#x').screenshot({ path: `${OUT}/${file}.png`, omitBackground: true })
}
await draw(hero, 'hero')
for (const [key, name] of Object.entries(ITEMS)) await draw(tile(name), key)
await browser.close()
