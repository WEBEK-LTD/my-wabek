/**
 * Arabic amounts such as "10 US$" or "620 E£": in right-to-left text the sign
 * at the end jumps to the other side of its letters ("$US"). An invisible
 * left-to-right mark after it keeps them together. Other amounts are unchanged.
 */
export const symbolOrder = (amount: string): string => amount.replace(/([A-Za-z][$£¥€])(?!\u200e)/g, '$1\u200e')
