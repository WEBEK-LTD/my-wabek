// Stripe amounts: the one place that knows how each currency is sent.
// https://docs.stripe.com/currencies#zero-decimal and #special-cases
// (kept without imports: used by booking deposits, store payments and billing).

const WHOLE = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
const THOUSANDTHS = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])
/** No decimals in use, but Stripe still expects two. */
const WHOLE_AS_TWO = new Set(['ISK', 'UGX'])

const code = (currency: unknown) => String(currency || '').trim().toUpperCase()

/** Decimal amount → the integer Stripe expects. Three-decimal currencies need a 0 at the end (KWD 1.235 → 1240). */
export function toStripeAmount(amount: number, currency: string): number {
  const c = code(currency)
  if (WHOLE.has(c)) return Math.round(amount)
  if (WHOLE_AS_TWO.has(c)) return Math.round(amount) * 100
  const cents = Math.round(Number((amount * 100).toPrecision(12)))
  return THOUSANDTHS.has(c) ? cents * 10 : cents
}

/** The integer from Stripe → decimal amount. */
export function fromStripeAmount(minor: number, currency: string): number {
  const c = code(currency)
  return WHOLE.has(c) ? minor : THOUSANDTHS.has(c) ? minor / 1000 : minor / 100
}
