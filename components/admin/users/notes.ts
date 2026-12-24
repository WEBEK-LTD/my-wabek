import { useAdminT } from '../i18n'
import messages from '@/locales/admin/users'

/** What saving a user also did or could not do (`notes` of PUT /api/admin/users/[id]), for Users and Subscriptions. */
export function useUserNoteText() {
  const { t } = useAdminT(messages)
  return (code: string): string => ({
    apple_expiry_unchanged: t('noteAppleExpiryUnchanged'),
    google_expiry_unchanged: t('noteGoogleExpiryUnchanged'),
    stripe_subscription_cancelled: t('noteStripeSubscriptionCancelled'),
    stripe_expiry_unchanged: t('noteStripeExpiryUnchanged'),
  } as Record<string, string>)[code] || code
}
