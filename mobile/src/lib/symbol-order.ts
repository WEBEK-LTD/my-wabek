/** Arabic "10 US$": the mark keeps the sign on the right side of its letters (else "$US"). Same as lib/symbol-order.ts of the web app. */
export const symbolOrder = (amount: string): string => amount.replace(/([A-Za-z][$£¥€])(?!\u200e)/g, '$1\u200e')
