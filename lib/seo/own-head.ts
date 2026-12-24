/**
 * Which public routes print their own <head> tags. <GlobalSeo> adds a fallback
 * only to the others: two <Head>s with the same tag leave the one that rendered
 * last, so a fallback next to a page's own tag ends up replacing it.
 * Pages rendered through withSeo() are recognised by their props, not listed here.
 */

/** Title, description, robots and canonical (or a deliberate "none") come from the page. */
const OWN_HEAD_RE = /^\/(?:(?:en\/)?docs|academy\/verify|help|p|bio|book|card|d|e|email|kiosk|l|pay|portal|q|queue|ref|rv|sign|t|v|w|warranty)(?:\/|$)/

/** Screens without any <title> of their own: they only pass the visitor on. */
const NO_TITLE_RE = /^\/(?:a\/\[code\]|auth\/(?:magic|oauth-callback|oauth-success)|_error)$/

export const ownHeadRoute = (pathname: string) => OWN_HEAD_RE.test(pathname)
export const ownTitleRoute = (pathname: string) => !NO_TITLE_RE.test(pathname)
