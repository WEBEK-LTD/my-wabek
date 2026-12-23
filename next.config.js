const docsManifest = require('./content/docs/manifest.json')

// /docs/<section> (and /en/docs/<section>) has no page of its own: send it to
// the section's first page, in sidebar order.
function docsSectionRedirects() {
  const out = []
  for (const section of docsManifest.sections || []) {
    const first = section.pages && section.pages[0] && section.pages[0].slug
    if (!first || first === section.id) continue
    for (const base of ['/docs', '/en/docs']) {
      out.push({ source: `${base}/${section.id}`, destination: `${base}/${first}`, permanent: false })
    }
  }
  return out
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    return [
      // The in-app docs moved to the public documentation site.
      { source: '/dashboard/docs', destination: '/docs', permanent: false },
      // Opened by app 1.1.0 (Leads > open on the web).
      { source: '/dashboard/lead-capture/forms', destination: '/dashboard/lead-capture', permanent: false },
      // Short legal links used by the mobile app (Terms / EULA, Privacy) and the App Store listing.
      { source: '/terms', destination: '/legal/terms', permanent: true },
      { source: '/eula', destination: '/legal/terms', permanent: true },
      { source: '/privacy', destination: '/legal/privacy', permanent: true },
      { source: '/refund', destination: '/legal/refund', permanent: true },
      { source: '/license', destination: '/legal/license', permanent: true },
      { source: '/accessibility', destination: '/legal/accessibility', permanent: true },
      ...docsSectionRedirects(),
    ]
  },
  env: {
    // lastmod for sitemap.xml entries without their own date (the deploy date).
    SEO_BUILD_DATE: new Date().toISOString().slice(0, 10),
  },
  async rewrites() {
    // /sitemap.xml and /robots.txt are generated from the admin SEO settings
    // (there must be no pages/sitemap.xml.tsx or pages/robots.txt.tsx: a page
    // would win over these rewrites).
    return [
      { source: '/sitemap.xml', destination: '/api/sitemap' },
      { source: '/robots.txt', destination: '/api/robots' },
    ]
  },
  reactStrictMode: true,
  images: {
    domains: ['avatars.githubusercontent.com', 'lh3.googleusercontent.com'],
  },
  async headers() {
    // No global CORS on /api/*: the dashboard API is same-origin only and uses
    // cookies/bearer tokens. Only the public, API-key authenticated routes are
    // callable cross-origin — and never with credentials.
    const publicCors = [
      { key: 'Access-Control-Allow-Origin', value: '*' },
      { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,DELETE,OPTIONS' },
      { key: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type, X-API-Key' },
    ]
    // App shells, API and sign-in screens are never indexed (lib/seo/config NOINDEX_PATH_PREFIXES).
    // /sitemap.xml and /robots.txt are rewrites to /api/…: headers match the requested path, so they keep theirs.
    const noindex = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]
    return [
      { source: '/api/v1/:path*', headers: publicCors },
      { source: '/api/gateway/:path*', headers: publicCors },
      ...['/dashboard', '/admin', '/api', '/auth'].flatMap(p => [
        { source: p, headers: noindex },
        { source: `${p}/:path*`, headers: noindex },
      ]),
    ]
  },
}

module.exports = nextConfig
