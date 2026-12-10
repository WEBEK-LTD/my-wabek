// Rich product card text (fallback when a native catalog message cannot be sent).
import { inStock, productCode, type ProductRow } from './catalog'
import { formatMoney, toNumber } from './money'
import { messageText, renderText, type normLang } from './status'

/** Name, price (and old price), description, link, and the NOTIFY / PRICE keyword hint. */
export function productCaption(p: ProductRow, lang: ReturnType<typeof normLang>): string {
  const price = formatMoney(toNumber(p.price), p.currency, lang) + (p.compare_at_price && toNumber(p.compare_at_price) > toNumber(p.price) ? ` (~${formatMoney(toNumber(p.compare_at_price), p.currency, lang)}~)` : '')
  const lines = [renderText(messageText('product_card', lang), { name: p.name, price, description: (p.description || '').slice(0, 600) })]
  if (p.product_url) lines.push(p.product_url)
  const code = productCode(p)
  lines.push(inStock(p) ? renderText(messageText('price_alert_hint', lang), { code }) : renderText(messageText('out_of_stock_hint', lang), { code }))
  return lines.filter(Boolean).join('\n\n')
}

