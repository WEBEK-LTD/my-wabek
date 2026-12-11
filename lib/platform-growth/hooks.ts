// Platform-growth hooks called from shared code paths (one line each):
//
//   sign-up (pages/api/auth/register.ts, OAuth callback)  → onSignup
//       affiliate first-touch attribution, then the full-plan trial
//   Stripe webhook (lib/stripe.ts processEvent)
//       invoice.payment_succeeded (platform billing)      → onPlatformInvoicePaid  (affiliate commission)
//       charge.refunded / charge.dispute.created          → onChargeReversed       (commission reversal, marketplace refund)
//       checkout.session.completed, mode=payment,
//         metadata.kind=marketplace                       → onMarketplaceCheckout  (paid add-on install)
//
// Every hook is best-effort: it logs and never throws, so billing and sign-up
// keep working while a platform-growth table is missing or a step fails.
// Feature modules are imported lazily to keep the hot paths light.
import type { NextApiRequest } from 'next'
import type Stripe from 'stripe'
import type { supabaseAdmin } from '@/lib/supabase'

type DB = ReturnType<typeof supabaseAdmin>

async function safe(label: string, fn: () => Promise<unknown>): Promise<void> {
  try { await fn() } catch (e) { console.error(`[platform-growth] ${label} failed:`, (e as Error)?.message || e) }
}

export interface SignupUser { id: string; email?: string | null; referred_by?: string | null }

/** After a new account row exists (email sign-up after the reseller-invite step, or a new OAuth account). */
export async function onSignup(req: NextApiRequest, user: SignupUser): Promise<void> {
  await safe('affiliate attribution', async () => {
    const { attributeSignup } = await import('./affiliates/server')
    await attributeSignup(req, user)
  })
  await safe('trial start', async () => {
    const { maybeStartTrial } = await import('./trial/server')
    await maybeStartTrial(user.id)
  })
}

/** A platform-billed (not reseller) subscription invoice was paid. */
export async function onPlatformInvoicePaid(db: DB, p: { userId: string; invoice: Stripe.Invoice; planId: string }): Promise<void> {
  await safe('affiliate commission', async () => {
    const { recordCommissionForInvoice } = await import('./affiliates/server')
    await recordCommissionForInvoice(db, p)
  })
}

/** A charge was refunded (fully or partly) or disputed. */
export async function onChargeReversed(db: DB, p: { kind: 'refund' | 'dispute'; charge: Stripe.Charge }): Promise<void> {
  await safe('affiliate reversal', async () => {
    const { reverseCommissionsForCharge } = await import('./affiliates/server')
    await reverseCommissionsForCharge(db, p)
  })
  await safe('marketplace refund', async () => {
    const { refundMarketplaceCharge } = await import('./marketplace/server')
    await refundMarketplaceCharge(db, p)
  })
}

/** Checkout of a paid marketplace add-on completed. */
export async function onMarketplaceCheckout(db: DB, session: Stripe.Checkout.Session): Promise<void> {
  await safe('marketplace checkout', async () => {
    const { completePaidInstall } = await import('./marketplace/server')
    await completePaidInstall(db, session)
  })
}
