/** The deleted number a row belonged to: `former_number` in the API answers (lib/number-removal.ts). */
export interface FormerNumber { display_name?: string | null; phone_number?: string | null; instance_type?: string | null }

export const formerNumberName = (n: FormerNumber | null | undefined): string =>
  n?.display_name || (n?.phone_number ? `\u2066${n.phone_number}\u2069` : 'WhatsApp')
