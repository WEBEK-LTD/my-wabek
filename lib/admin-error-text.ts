import type apiErrorMessages from '@/locales/admin/api-errors'

/** What the admin APIs answer (plain English) → a word of locales/admin/api-errors.ts. No React here: tests read it. */
export type ApiErrorKey = keyof typeof apiErrorMessages.en
/** Known English server messages → dictionary key (exact match, case-insensitive). */
const API_ERRORS: Record<string, ApiErrorKey> = {
  'method not allowed': 'methodNotAllowed',
  'invalid type': 'invalidData', 'invalid status': 'invalidData', 'invalid role': 'invalidData', 'invalid field': 'invalidData',
  'invalid data': 'invalidData', 'invalid input': 'invalidData', 'is_active must be boolean': 'invalidData', 'type must be email or phone': 'invalidData',
  'invalid email': 'invalidEmail', 'invalid phone number': 'invalidPhone', 'invalid image data': 'invalidImage',
  'only png, jpeg, webp, gif or ico images are allowed': 'imageType',
  'must be a valid https:// url': 'httpsUrl',
  'value too long': 'tooLong', 'input too long': 'tooLong', 'reply is too long': 'tooLong',
  'nothing to update': 'nothingToUpdate',
  'failed to save': 'failedSave', 'failed to save settings': 'failedSave',
  'user not found': 'userNotFound', 'plan not found': 'planNotFound', 'reseller not found': 'resellerNotFound',
  'ticket not found': 'ticketNotFound', 'instance not found': 'instanceNotFound',
  'failed to create instance': 'failedCreateInstance', 'failed to load instances': 'failedLoadInstances',
  'failed to update reseller': 'failedUpdateReseller', 'failed to record payout': 'failedRecordPayout', 'failed to create plan': 'failedCreatePlan',
  'amount must be greater than 0': 'amountPositive', 'commission_pct must be between 0 and 100': 'commissionRange',
  'duration_days must be at most 30': 'durationMax30',
  'your plan does not include gift invites': 'noGiftInvites', 'not enough invite credits': 'notEnoughCredits',
  'you can only gift your own plan': 'giftOwnPlan',
  'you cannot suspend your own account': 'cannotSuspendSelf', 'you cannot suspend or demote your own account': 'cannotSuspendSelf',
  'this user has an active stripe subscription. change the plan in stripe, or remove the plan first (which cancels the subscription).': 'activeStripeSub',
  'wa_web_server_url not configured in netlify': 'waWebNotConfigured',
  'vapid keys not configured': 'vapidNotConfigured', 'push is turned off': 'pushOff',
  'too many requests': 'tooManyRequests', 'too many test emails. please try again later.': 'tooManyRequests', 'could not save the keys': 'failedSave', 'stripe_secret_key not configured': 'stripeNotConfigured',
  'unknown template key': 'unknownTemplate',
  'too many messages. please try again later.': 'tooManyMessages',
  'no otp instance configured. choose one in settings → security & otp.': 'otpNoInstance',
  'the configured otp instance is not connected': 'otpInstanceNotConnected',
  'support tables not found. run migration 012_support_tickets.sql in supabase sql editor.': 'supportTablesMissing',
  'run migration 012_support_tickets.sql first': 'supportTablesMissing',
  'smtp host is not allowed': 'smtpHostNotAllowed',
  'smtp connection failed. check host, port, encryption and credentials.': 'smtpConnectionFailed',
  'port must be 25, 465, 587 or 2525': 'smtpPort',
  'refresh failed': 'refreshFailed',
  'not connected to google search console': 'gscNotConnected',
  'add an api key for this provider first': 'aiProviderKeyMissing',
  'no api key configured': 'aiNoKey', 'could not reach the ai provider': 'aiUnreachable', 'the ai provider returned an empty answer': 'aiEmptyAnswer',
  'not found': 'notFound', 'broadcast not found': 'notFound', 'gift code not found': 'notFound', 'message not found': 'notFound', 'payout request not found': 'notFound',
  'this user pays through apple in-app purchase. the plan can only be changed or cancelled by the user in their apple id settings (or refunded by apple).': 'applePaid',
  'this user pays through google play. the plan can only be changed or cancelled by the user in google play (or refunded in play console).': 'googlePaid',
  'could not cancel the user\'s stripe subscription. the plan was not changed.': 'stripeCancelFailed',
  'stripe rejected the api key': 'stripeKeyRejected', 'stripe sync failed for this plan': 'stripeSyncFailed',
  'balance changed, please retry': 'balanceChanged', 'this request is no longer pending': 'requestClosed',
  'payout recorded but the request could not be closed': 'payoutNotClosed',
  'no recipients match this audience': 'noRecipients',
  'the email could not be sent (check the smtp settings)': 'emailNotSent', 'the test email could not be sent. check the smtp settings.': 'emailNotSent',
  'invalid broadcast content or audience': 'invalidBroadcast', 'write the email in at least one language': 'writeOneLanguage',
  'this code has already been redeemed': 'codeRedeemed',
  'image must be 512kb or smaller': 'imageTooBig', 'the share image must be at least 600×315 (1200×630 recommended)': 'shareImageSmall',
  'you are already viewing an account. return to admin first.': 'alreadyViewing', 'no account with this email': 'noAccountEmail',
  'changed since the fix': 'changedSinceFix', 'failed to fetch page (url must be a public http(s) address)': 'pageNotFetched', 'invalid url': 'httpsUrl',
  'google_client_id not set in environment variables': 'googleNotSetUp', 'google credentials not configured': 'googleNotSetUp', 'no refresh token': 'gscNotConnected',
  'jwt_secret is not configured': 'serverKeyMissing', 'no encryption key on the server': 'serverKeyMissing',
  'invalid email address': 'invalidEmail', 'ai is not configured': 'aiNoKey', 'ai request failed': 'aiUnreachable',
  'no test for this provider': 'noTest', 'cross-site request refused': 'sessionRefused', 'admin access required': 'adminOnly',
  'seo doctor failed': 'tryAgain', 'something went wrong. try again.': 'tryAgain', 'failed': 'tryAgain',
}

/** The key (and its values) for a known message; null for a text nobody translated. */
export function adminErrorKey(message: string): { key: ApiErrorKey; vars?: Record<string, string> } | null {
  const lower = message.trim().toLowerCase()
  if (Object.prototype.hasOwnProperty.call(API_ERRORS, lower)) return { key: API_ERRORS[lower] }
  if (lower.startsWith('no otp template name configured')) return { key: 'otpNoTemplate' }
  if (lower.startsWith('invalid template name for')) return { key: 'templateNameRule' }
  const api = /^api error: (\d+)$/.exec(lower)
  if (api) return { key: 'aiApiError', vars: { status: api[1] } }
  const pending = /^amount exceeds the pending balance \((.+)\)\.?$/.exec(lower)
  if (pending) return { key: 'payoutTooHigh', vars: { amount: pending[1] } }
  if (/^[\w ,]+ (is |are |both )*required( \(\w+\))?$/.test(lower)) return { key: 'required' }
  if (/^failed to load\b/.test(lower)) return { key: 'failedLoad' }
  if (/^(failed to|could not)\b/.test(lower)) return { key: 'tryAgain' }
  if (/^(invalid|unknown) [\w ]+$/.test(lower) || /^[\w ]+ must be [\w ]+$/.test(lower)) return { key: 'invalidData' }
  return null
}
