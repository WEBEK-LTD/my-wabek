// Privacy Policy, Terms of Service and Refund Policy (/legal/*), one complete
// document per language. Inline markup in strings: **bold** and [label](url).
// Keep the four languages in step when anything changes, and update
// LEGAL_UPDATED in lib/legal-i18n.ts.

export type LegalBlock =
  | { p: string }
  | { h3: string }
  | { ul: string[] }
  | { note: string }
  | { table: { head: string[]; rows: string[][] } }

export interface LegalSection { h: string; blocks: LegalBlock[] }
export interface LegalContent { title: string; eyebrow: string; intro: string; sections: LegalSection[]; rights: string }
export type LegalContentId = 'privacy' | 'terms' | 'refund'
type Lang = 'en' | 'ar' | 'fr' | 'tr'

import { privacyAr, termsAr, refundAr } from './legal-content-ar'
import { privacyFr, termsFr, refundFr } from './legal-content-fr'
import { privacyTr, termsTr, refundTr } from './legal-content-tr'

export const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/'

// ── English ──────────────────────────────────────────────────────────────────
const privacyEn: LegalContent = {
  title: 'Privacy Policy',
  eyebrow: 'Legal document',
  intro: 'How WEBEK LTD collects, uses, shares and protects personal data when you use WABEK — the website, the dashboard, the API and the mobile apps.',
  rights: 'All rights reserved.',
  sections: [
    { h: 'Who we are', blocks: [
      { p: 'WABEK is operated by **WEBEK LTD**, a company registered in England and Wales (company no. 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, United Kingdom ("we", "us").' },
      { p: 'We are the **controller** of the personal data about you as our customer (your account, billing and usage). For the contacts, messages and other content you manage with WABEK, **you** are the controller and we process that data on your behalf, following your instructions.' },
      { p: 'Questions or requests: **privacy@waabek.com**.' },
    ] },
    { h: 'Information we collect', blocks: [
      { h3: 'Account information' },
      { ul: [
        'Your name and email address, and your company name, language and time zone if you add them.',
        'Your password, stored only as a one-way hash (bcrypt). We never see it.',
        'Your WhatsApp number, if you add one (used to send you sign-in codes).',
      ] },
      { h3: 'Sign-in with Google, Facebook or GitHub' },
      { p: 'If you sign in with one of these providers, sign-in is handled through Supabase Auth and we receive your name, your email address (as verified by the provider) and your profile picture link. We do not receive your provider password or access to anything else in that account.' },
      { h3: 'Security and usage data' },
      { ul: [
        'IP address, browser and device type, sign-in times and sign-in method.',
        'Devices you choose to trust for 30 days, identified by a random value stored as a hash.',
        'Verification codes, stored as hashes and valid for a few minutes.',
        'Logs of actions in your account, errors and API usage (requests and message counts).',
      ] },
      { h3: 'Content you manage (customer data)' },
      { p: 'Contacts you import or add, messages sent and received, campaigns, chatbot and automation flows, quick replies, files you upload, and the details needed to connect your WhatsApp numbers. This data belongs to you; we process it only to provide the service.' },
      { h3: 'Payments' },
      { ul: [
        '**Website:** payments are processed by Stripe. We store your Stripe customer ID, the card brand, last 4 digits and expiry date (for display) and your invoices. We never see or store full card numbers.',
        '**iOS app:** subscriptions are bought through Apple’s App Store. Apple processes the payment; we receive and store the signed transaction details Apple provides (product, transaction IDs, purchase, renewal and expiry dates, trial status) to activate your plan. We do not receive your payment details.',
        '**Android app:** subscriptions are bought through Google Play. Google processes the payment; we receive and store the purchase details Google provides (product, purchase token, order ID, purchase, renewal and expiry dates, trial status) to activate your plan. We do not receive your payment details.',
      ] },
      { h3: 'Mobile app' },
      { p: 'If you allow notifications, we store your device’s push token (Apple Push Notification service on iOS, Firebase Cloud Messaging on Android), the platform and your notification preferences, so we can alert you about new messages and number status.' },
      { ul: [
        '**Location (field visits):** if your team uses field visits and you allow location access, the app reads your precise location once when you tap Check in and once when you tap Check out. It is sent to WABEK over an encrypted connection and saved with the visit, and it can also be saved as the customer’s location when none is on file. The managers of your WABEK account can see it. We do not track your location in the background, use it for advertising, sell it or share it with other companies. You can refuse location access and still check in; the visit is then saved without a location.',
        '**Camera, photos and files:** only the photos you take and the photos, videos and files you choose are uploaded, for example to send them in a chat or attach them to a visit.',
      ] },
      { h3: 'Support' },
      { p: 'Messages and attachments you send to our support team.' },
    ] },
    { h: 'How we use your information', blocks: [
      { ul: [
        'To provide the service: your account, sending and receiving messages, campaigns, automation and the API (performance of our contract with you).',
        'To keep accounts secure: email verification, sign-in codes, trusted devices, rate limits, fraud and abuse prevention (our legitimate interests and our contract).',
        'To bill you and manage subscriptions, and to keep accounting records (contract and legal obligation).',
        'To answer support requests and send service messages such as security alerts and billing notices (contract).',
        'To understand and improve the product (legitimate interests), and analytics on our public website where you allow it (consent).',
        'To send product news, only if you have not opted out (legitimate interests or consent). You can unsubscribe at any time.',
        'To comply with the law and respond to lawful requests (legal obligation).',
      ] },
      { note: '**We do not sell personal data**, your contacts’ data included, and we do not use your content for advertising.' },
    ] },
    { h: 'AI features', blocks: [
      { p: 'When you use AI features (for example AI replies, the AI assistant or AI chatbot steps), the text needed for the task — such as the conversation, your instructions and knowledge you provide — is sent to the AI provider configured for the platform: **DeepSeek** by default, or **OpenAI** where selected. The provider processes it to generate a response under its API terms. AI features are optional and you can turn them off.' },
    ] },
    { h: 'Who we share data with', blocks: [
      { p: 'We share personal data only with service providers that help us run WABEK, under contracts that limit their use of it, and only as needed:' },
      { ul: [
        '**Supabase** — database and authentication hosting.',
        '**Netlify** — website and API hosting; the service that keeps WhatsApp Web numbers connected runs on our own server.',
        '**Meta / WhatsApp** — delivering messages through the WhatsApp Business Platform (Cloud API) or WhatsApp linked devices.',
        '**Stripe** — website payments; **Apple** — App Store subscriptions; **Google** — Google Play subscriptions.',
        '**Google, Meta (Facebook) and GitHub** — only if you choose to sign in with them.',
        '**Apple Push Notification service and Google Firebase Cloud Messaging** — app notifications.',
        '**Our email delivery provider (SMTP)** — verification codes, password resets and service emails.',
        '**DeepSeek and OpenAI** — AI features, as described above.',
        '**Upstash** — short-lived rate-limit counters that protect sign-in and the API.',
        '**Google Analytics / Tag Manager, Meta Pixel, Hotjar and Microsoft Clarity** — only on our public website, only if enabled and, where the cookie banner is shown, only after you accept.',
        '**Authorities** — when the law requires it or to protect rights and safety.',
        '**A buyer or successor** — if the business is sold or merged, under this policy.',
      ] },
    ] },
    { h: 'International transfers', blocks: [
      { p: 'Some providers process data outside the United Kingdom, for example in the European Union, the United States or, for DeepSeek, in China. Where UK law requires it, we rely on adequacy regulations or appropriate safeguards such as the UK International Data Transfer Agreement or the UK Addendum to the EU Standard Contractual Clauses.' },
    ] },
    { h: 'Cookies and similar technologies', blocks: [
      { p: 'The dashboard and the app use only cookies that are needed for them to work:' },
      { ul: [
        '**wabek_token** — keeps you signed in (HttpOnly, 7 days).',
        '**wabek_device** — remembers a device you chose to trust (HttpOnly, 30 days; only if you tick “Trust this device”).',
        '**wabek_oauth** — protects a Google, Facebook or GitHub sign-in in progress (HttpOnly, 10 minutes).',
        '**wabek_lang** and local storage — your language, theme and similar preferences.',
      ] },
      { p: 'On our public website, the operator can enable analytics and advertising tools (Google Analytics 4, Google Tag Manager, Meta Pixel, Hotjar, Microsoft Clarity). They set their own cookies. When the cookie banner is shown they load only after you accept, and you can decline. Your choice is stored in your browser (wabek_consent). If you open a partner’s link, we also set **wabek_aff** (HttpOnly, 60 days by default), which credits that partner when you sign up.' },
    ] },
    { h: 'How long we keep data', blocks: [
      { ul: [
        'Account and customer data: for as long as your account is open.',
        'After you delete your account: it is suspended at once, and our team then deletes your data, normally within 30 days.',
        'Verification codes and password-reset links: minutes to one hour. Trusted devices: 30 days.',
        'Security and activity logs: as long as needed to protect the service, then deleted.',
        'Invoices and accounting records: as long as UK law requires (normally 6 years).',
      ] },
    ] },
    { h: 'Your rights', blocks: [
      { p: 'Under UK data protection law you can ask to access, correct, delete or receive a copy of your personal data, to restrict or object to how we use it, and you can withdraw consent at any time.' },
      { ul: [
        '**Correct:** edit your profile in Settings.',
        '**Copy:** export your contacts from the Contacts page (CSV). For a copy of other data, email privacy@waabek.com.',
        '**Delete:** delete your account in the app (Account → Delete account) or on the website (Settings → Security → Delete account). Only the account owner can do this. Your account is suspended immediately and every session is signed out; our team then cancels website billing and deletes your data, normally within 30 days.',
        '**App Store subscriptions** are not cancelled by deleting your account or the app. Cancel them in your iPhone’s Settings → [your name] → Subscriptions.',
      ] },
      { p: 'We answer requests within one month. You can also complain to the UK Information Commissioner’s Office ([ico.org.uk](https://ico.org.uk)).' },
    ] },
    { h: 'Security', blocks: [
      { ul: [
        'Encrypted connections (HTTPS/TLS) for all traffic.',
        'Data hosted with Supabase, encrypted at rest.',
        'Passwords hashed with bcrypt; verification codes, password-reset and sign-in links stored only as hashes.',
        'Email verification, two-step verification by WhatsApp or email, and trusted devices you control.',
        'Access to customer data limited to staff who need it to run and support the service.',
      ] },
      { p: 'No system is completely secure. Use a strong password, turn on two-step verification and tell us at **security@waabek.com** if you suspect unauthorised access.' },
    ] },
    { h: 'Children', blocks: [
      { p: 'WABEK is a business service and is not intended for anyone under 18. We do not knowingly collect children’s data.' },
    ] },
    { h: 'Changes to this policy', blocks: [
      { p: 'We may update this policy. For significant changes we will tell you by email or in the app before they take effect. The date at the top shows the latest version.' },
    ] },
    { h: 'Contact us', blocks: [
      { ul: [
        '**Privacy:** privacy@waabek.com',
        '**Company:** WEBEK LTD, 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, United Kingdom (company no. 16326894)',
      ] },
    ] },
  ],
}

const termsEn: LegalContent = {
  title: 'Terms of Service',
  eyebrow: 'Legal document',
  intro: 'These terms are the agreement between you and WEBEK LTD for the use of WABEK. Please read them carefully.',
  rights: 'All rights reserved.',
  sections: [
    { h: 'Who we are and accepting these Terms', blocks: [
      { p: 'WABEK (the "Service": the website, dashboard, API and mobile apps) is provided by **WEBEK LTD**, a company registered in England and Wales (company no. 16326894), 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, United Kingdom ("we", "us").' },
      { p: 'By creating an account or using the Service you agree to these Terms, our [Privacy Policy](/legal/privacy) and our [Refund Policy](/legal/refund). If you use the Service for a company, you confirm you may accept these Terms for it. You must be at least 18.' },
    ] },
    { h: 'The Service', blocks: [
      { p: 'WABEK is a platform for managing WhatsApp for business. Depending on your plan it lets you:' },
      { ul: [
        'connect WhatsApp numbers and share a team inbox;',
        'send campaigns, quick replies and automated messages, and build chatbots;',
        'use AI-assisted replies;',
        'use the API, webhooks and integrations (Wix, WordPress, WHMCS, Zapier and others);',
        'see analytics and reports.',
      ] },
      { p: 'Features and limits depend on your plan and may change as the product evolves.' },
    ] },
    { h: 'Your account', blocks: [
      { ul: [
        'Give accurate information and verify your email address.',
        'Keep your password and verification codes secret, and turn on two-step verification.',
        'You are responsible for activity under your account, including your team members and API keys.',
        'Tell us at once at security@waabek.com if you suspect unauthorised access.',
      ] },
    ] },
    { h: 'Acceptable use', blocks: [
      { p: 'You must not use the Service to:' },
      { ul: [
        'send spam or messages to people who have not agreed to receive them, or ignore opt-out requests;',
        'break Meta’s WhatsApp policies or any law, including data protection and marketing laws;',
        'send harmful, deceptive, illegal or infringing content;',
        'impersonate anyone or misrepresent who you are;',
        'attack, probe, overload or bypass the security of the Service;',
        'resell the Service without a reseller agreement with us.',
      ] },
      { p: 'We may suspend accounts or numbers that break these rules, and report WhatsApp-related abuse to Meta.' },
    ] },
    { h: 'WhatsApp and Meta', blocks: [
      { p: 'Your use of WhatsApp is also governed by Meta’s terms and policies, including the WhatsApp Business Policy. You are responsible for obtaining recipients’ consent, honouring opt-outs, and using approved templates where required.' },
      { p: 'Numbers connected through the WhatsApp Business Platform (Cloud API) use Meta’s official interface. Numbers connected through WhatsApp Web use WhatsApp’s linked-devices feature; WhatsApp may limit or ban numbers it considers to be misused. Meta and WhatsApp decide on numbers, templates, quality ratings and bans, and we are not responsible for their decisions.' },
    ] },
    { h: 'Your data', blocks: [
      { p: 'Your contacts, messages and other content belong to you. You give us permission to host and process them only to provide the Service. You are the controller of that data and we act as your processor, as described in the [Privacy Policy](/legal/privacy).' },
    ] },
    { h: 'Plans, billing and renewal (website)', blocks: [
      { ul: [
        'Paid plans bought on the website are billed in advance, monthly or yearly, by Stripe.',
        'Subscriptions renew automatically at the end of each period until you cancel. You can cancel at any time in Billing; you keep access until the end of the period you have paid for and are not charged again.',
        'Upgrades take effect immediately; downgrades take effect at the end of the current period.',
        'New accounts may get a free trial of paid features without entering a card. When it ends, the account moves to the Free plan automatically unless you subscribe; nothing is charged.',
        'We will tell you about price changes at least 30 days before they apply to you.',
        'Prices may be subject to taxes. Refunds are covered by the [Refund Policy](/legal/refund).',
      ] },
    ] },
    { h: 'In-app subscriptions (iOS)', blocks: [
      { p: 'Subscriptions bought in the WABEK app for iPhone and iPad are sold through Apple’s App Store:' },
      { ul: [
        'Payment is charged to your Apple ID account when you confirm the purchase or, if you start with a free trial, when the trial ends.',
        'The subscription renews automatically for the same period and price unless auto-renew is turned off at least 24 hours before the end of the current period. Your Apple ID account is charged for the renewal within the 24 hours before the current period ends.',
        'You can manage or cancel the subscription in your App Store account settings (Settings → [your name] → Subscriptions) after purchase. Deleting the app or your WABEK account does not cancel it.',
        'New subscribers may be offered a **3-day free trial**. Any unused part of a free trial is forfeited when you purchase a subscription.',
        'Refunds for App Store purchases are handled by Apple under Apple’s policies; request one at [reportaproblem.apple.com](https://reportaproblem.apple.com). We cannot refund App Store purchases.',
        'Prices are shown in the app in your local currency before you buy.',
      ] },
      { p: 'Your use of the iOS app is also governed by Apple’s standard [Licensed Application End User License Agreement](' + APPLE_EULA + '), together with these Terms. Apple is not responsible for the app or its content and has no obligation to provide support for it.' },
    ] },
    { h: 'Availability and support', blocks: [
      { p: 'We work to keep WABEK available and announce planned maintenance in advance where possible; current status is at [waabek.com/status](/status). We do not guarantee uninterrupted or error-free service, and we do not offer service credits for downtime.' },
    ] },
    { h: 'Intellectual property', blocks: [
      { p: 'WABEK, its software, design and brand are owned by WEBEK LTD. We give you a limited, non-exclusive, non-transferable right to use the Service under your plan, as set out in the [Software License](/legal/license). Feedback you send us may be used to improve the Service.' },
    ] },
    { h: 'Suspension and termination', blocks: [
      { ul: [
        'You can delete your account at any time, on the website (Settings → Security) or in the app (Account → Delete account).',
        'We may suspend or close accounts that break these Terms, put others at risk or don’t pay, with notice where reasonable.',
        'After closure your data is deleted as described in the Privacy Policy, normally within 30 days. Export your contacts first if you need them.',
        'An App Store subscription must be cancelled in your Apple ID settings.',
      ] },
    ] },
    { h: 'Disclaimers and limitation of liability', blocks: [
      { p: 'The Service is provided "as is". We are not liable for the content of messages you send, for actions taken by Meta or WhatsApp, or for indirect or consequential loss, including loss of profit, revenue, data or business.' },
      { p: 'Our total liability for any claim relating to the Service is limited to the fees you paid us in the 3 months before the claim arose.' },
      { p: 'Nothing in these Terms limits liability for death or personal injury caused by negligence, for fraud, or any other liability that cannot be limited by law, and nothing affects your statutory rights as a consumer.' },
    ] },
    { h: 'Changes to these Terms', blocks: [
      { p: 'We may update these Terms. We will tell you about significant changes by email or in the app at least 30 days before they take effect. If you keep using the Service after that, the new Terms apply.' },
    ] },
    { h: 'Governing law and disputes', blocks: [
      { p: 'These Terms and any dispute about them are governed by the laws of **England and Wales**, and the courts of England and Wales have exclusive jurisdiction. If you are a consumer living in Scotland or Northern Ireland, you may also bring proceedings in your local courts.' },
      { p: 'Please contact us first at **legal@waabek.com**; we will try to resolve any problem within 30 days.' },
    ] },
    { h: 'Contact', blocks: [
      { ul: [
        '**Legal:** legal@waabek.com · **Billing:** billing@waabek.com · **Security:** security@waabek.com',
        '**Company:** WEBEK LTD, 71-75 Shelton Street, Covent Garden, London, WC2H 9JQ, United Kingdom (company no. 16326894)',
      ] },
    ] },
  ],
}

const refundEn: LegalContent = {
  title: 'Refund Policy',
  eyebrow: 'Legal document',
  intro: 'How cancellations and refunds work for plans bought on the website (Stripe) and in the iOS app (App Store).',
  rights: 'All rights reserved.',
  sections: [
    { h: 'Summary', blocks: [
      { table: { head: ['Purchase', 'Refund', 'How'], rows: [
        ['Website — monthly plan', 'Not refundable after the billing date, except in the cases below', 'Email billing@waabek.com'],
        ['Website — yearly plan', 'Pro-rated refund within 14 days of payment, if the conditions below are met', 'Email billing@waabek.com'],
        ['Website free trial', 'No card and no charge: the account moves to the Free plan when it ends', '—'],
        ['iOS app (App Store)', 'Handled by Apple under Apple’s policies', 'reportaproblem.apple.com'],
      ] } },
    ] },
    { h: 'Cancelling', blocks: [
      { ul: [
        '**Website:** cancel at any time in Billing. You keep your plan until the end of the period you paid for and are not charged again.',
        '**iOS app:** cancel in your iPhone’s Settings → [your name] → Subscriptions at least 24 hours before the end of the current period to avoid being charged for the next one. Deleting the app or your WABEK account does not cancel an App Store subscription.',
      ] },
    ] },
    { h: 'Monthly plans (website)', blocks: [
      { p: 'Monthly payments are not refundable after the billing date. We will refund or credit the affected period if:' },
      { ul: [
        'a technical fault on our side prevented you from using the paid service for more than 72 hours in a row;',
        'you were charged twice for the same period by mistake;',
        'you subscribed by mistake, told us within 48 hours of the charge and have not used the paid features.',
      ] },
    ] },
    { h: 'Yearly plans (website)', blocks: [
      { p: 'You can ask for a pro-rated refund within 14 days of a yearly payment if:' },
      { ul: [
        'you have sent fewer than 100 messages during that period; and',
        'the account has not been suspended for breaking the Terms of Service.',
      ] },
      { p: 'The refund is the amount paid × (unused full months ÷ 12).' },
    ] },
    { h: 'Free trials', blocks: [
      { ul: [
        '**Website:** new accounts may try paid features for free without entering a card. Nothing is charged and nothing renews: when the trial ends the account moves to the Free plan unless you subscribe.',
        '**iOS app:** new subscribers may be offered a 3-day free trial. Unless you cancel at least 24 hours before it ends, the subscription starts and your Apple ID is charged. Any unused part of a trial is forfeited when you buy a subscription.',
      ] },
    ] },
    { h: 'App Store purchases (iOS)', blocks: [
      { p: 'Subscriptions bought in the iOS app are charged by Apple, and only Apple can refund them. Request a refund at [reportaproblem.apple.com](https://reportaproblem.apple.com) or from your purchase receipt email. Apple decides on refund requests under its own policies; we cannot issue refunds for App Store purchases.' },
    ] },
    { h: 'How to request a website refund', blocks: [
      { p: 'Email **billing@waabek.com** with:' },
      { ul: [
        'the email address of your WABEK account;',
        'the plan and the payment date;',
        'the invoice number (Billing → Manage billing) or the last 4 digits of the card charged;',
        'the reason for the request.',
      ] },
      { p: 'We reply within 3 business days. Approved refunds go back to the original payment method, usually within 5–10 business days.' },
    ] },
    { h: 'Your statutory rights', blocks: [
      { p: 'This policy does not affect any rights you have under the law, including consumer rights where they apply. It is provided by WEBEK LTD (company no. 16326894), London, United Kingdom, and is part of our [Terms of Service](/legal/terms).' },
    ] },
  ],
}

const CONTENT: Record<LegalContentId, Record<Lang, LegalContent>> = {
  privacy: { en: privacyEn, ar: privacyAr, fr: privacyFr, tr: privacyTr },
  terms: { en: termsEn, ar: termsAr, fr: termsFr, tr: termsTr },
  refund: { en: refundEn, ar: refundAr, fr: refundFr, tr: refundTr },
}

/** A legal document in the visitor's language (English fallback). */
export function legalContent(id: LegalContentId, lang: string): LegalContent {
  const byLang = CONTENT[id]
  return (byLang as Record<string, LegalContent | undefined>)[lang] || byLang.en
}

