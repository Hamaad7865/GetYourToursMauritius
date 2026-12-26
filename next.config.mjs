import { setupDevPlatform } from '@cloudflare/next-on-pages/next-dev';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Ship browser source maps so a production error is readable. Without them, every client error in
  // `error_logs` arrives minified — 2026-08-01 logged `Error: fa`, `Error: Aa` and
  // `undefined is not an object (evaluating 'a.J')` from one homepage session, which name nothing and
  // cannot be traced to a file. The table is now the primary window into customer-visible failures,
  // so unreadable entries defeat the point of having it.
  //
  // TRADE-OFF, accepted deliberately: the `.map` files are served publicly, so anyone can reconstruct
  // the client bundle's original source. That is a real disclosure — but this is a Next.js app whose
  // client code ships to the browser regardless (minification is not a security control), and NOTHING
  // secret lives there: secrets are server-only env vars, the money path is SQL definer functions, and
  // the only client-side key is the publishable Supabase anon key, which is designed to be public and
  // is gated by RLS. Server source maps are NOT enabled, so nothing about the edge handlers is exposed.
  //
  // If that trade ever stops being acceptable, the alternative is uploading maps to an error tracker
  // (Sentry et al) instead of serving them — at which point turn this back off.
  productionBrowserSourceMaps: true,
  eslint: {
    // Lint is run as a dedicated CI/gate step (`npm run lint`), not during `next build`.
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Type errors must fail the build.
    ignoreBuildErrors: false,
  },
  images: {
    // Cloudflare Pages does not run Next's default image optimizer on the edge.
    unoptimized: true,
  },
  // Permanent (308) redirects. Keyword-synonym URLs are consolidated onto the canonical page that
  // ALREADY targets that phrase, so ranking signals concentrate on one strong page instead of being
  // split across near-duplicate "doorway" pages. The last rule retires the thin legacy singular
  // /airport-transfer page in favour of the full /airport-transfers hub. (Source paths are exact —
  // `/airport-transfer` does NOT match the `/activities/airport-transfer` product or its API route.)
  async redirects() {
    // Canonical-host consolidation (review item 12): the app is reachable on five origins — both
    // domains, both www variants and the bare pages.dev — which splits cookies/localStorage (a cart
    // built on one origin is empty on another) and can change origin across a payment return. Each
    // non-canonical host 308s to bellemaretours.com, path + query preserved. Hosts are matched
    // EXACTLY, so hash-prefixed *.pages.dev PREVIEW deployments never redirect (they'd be unusable
    // for testing otherwise), and localhost is untouched. Zone-level rules (owner-managed) remain
    // preferable where they exist — these catch what reaches the app, incl. pages.dev which has no
    // zone to put a rule on.
    const NON_CANONICAL_HOSTS = [
      'getyourtoursmauritius.com',
      'www.getyourtoursmauritius.com',
      'www.bellemaretours.com',
      // The REAL hosted Pages project is `getyourtoursmauritius` (see CLOUDFLARE_PAGES_PROJECT in
      // docs/handbook/deployment.md) — that is its actual *.pages.dev origin and it must be
      // guarded, or it serves a complete crawlable, cookie-splitting copy of the site.
      // `bellemaretours.pages.dev` is kept too in case a project with that name ever existed/exists —
      // harmless to redirect a host that resolves nowhere.
      'getyourtoursmauritius.pages.dev',
      'bellemaretours.pages.dev',
    ];
    return [
      ...NON_CANONICAL_HOSTS.map((host) => ({
        source: '/:path*',
        has: [{ type: 'host', value: host }],
        destination: 'https://bellemaretours.com/:path*',
        permanent: true,
      })),
      {
        source: '/mauritius-airport-transfers',
        destination: '/airport-transfers',
        permanent: true,
      },
      { source: '/mauritius-activities', destination: '/activities', permanent: true },
      { source: '/things-to-do-in-mauritius', destination: '/attractions', permanent: true },
      { source: '/airport-transfer', destination: '/airport-transfers', permanent: true },
      // The Belle Mare area guide moved to the bare /belle-mare (AREA_PATH_OVERRIDES in
      // src/lib/content/areas.ts). It is the page Google already cites for "belle mare" and the
      // target of the visitemaurice.com retirement Worker, so the old URL must keep resolving —
      // the 308 chains that equity onto the new one rather than stranding it.
      //
      // BOTH locales need a rule. next.config redirects run BEFORE middleware, so /fr/... is still
      // literally /fr/... at this point and never matches the bare source.
      { source: '/destinations/belle-mare', destination: '/belle-mare', permanent: true },
      { source: '/fr/destinations/belle-mare', destination: '/fr/belle-mare', permanent: true },
      // Thin attraction pages folded into the guide on the same place (2026-12-05). This list must
      // match ATTRACTION_MERGED_INTO in src/lib/content/attraction-merges.ts (a .mjs config can't
      // import the .ts map); tests/unit/attraction-merges.test.ts checks the two agree. English and
      // /fr, for the same reason as Belle Mare above.
      ...[
        ['grand-bassin-ganga-talao', '/blog/grand-bassin-guide'],
        ['tamarind-falls', '/blog/tamarind-falls-guide'],
        ['black-river-gorges-national-park', '/blog/black-river-gorges-guide'],
      ].flatMap(([slug, guide]) => [
        { source: `/attractions/${slug}`, destination: guide, permanent: true },
        { source: `/fr/attractions/${slug}`, destination: `/fr${guide}`, permanent: true },
      ]),
    ];
  },
  // Security + edge-caching headers.
  //
  // LANDMINE (found 30 Sep 2026): on Cloudflare Pages (next-on-pages) these rules never reach a
  // response that goes through middleware.ts — i.e. EVERY HTML page. Only the routes middleware
  // skips (API, robots.txt, sitemap, files) get them. So the Cache-Control rules below have never
  // applied to a page, and the page-level security headers are set in middleware instead, from
  // src/lib/security-headers.ts (a test keeps the two in step). Don't "fix" caching by copying the
  // Cache-Control rules into middleware: Cloudflare ignores `Vary: Cookie`, so a cached page would
  // hand one visitor's display currency to the next.
  //
  // Caching (anonymous, non-personalised) shields Postgres under load: a cached page is served from the
  // Cloudflare edge to N concurrent readers while the DB sees ~one revalidation, not N queries. The
  // activity DETAIL path (/activities/:slug*) is deliberately NOT cached — headers() matches by path
  // regardless of status, so a rule there would cache 404s / just-unpublished tours; leaving it uncached
  // keeps admin publish/unpublish immediate. The code-generated content trees (blog / transfers /
  // destinations) have a build-fixed slug set (a redeploy busts the cache), so caching them is safe.
  //
  // Security headers are applied to every route. The CSP ships REPORT-ONLY so it can never break the
  // maps / Peach / Supabase flows — promote it to `Content-Security-Policy` after confirming no real
  // violations are reported in production.
  async headers() {
    const cache = 'public, s-maxage=300, stale-while-revalidate=600';
    const cacheLong = 'public, s-maxage=600, stale-while-revalidate=86400';
    const csp = [
      "default-src 'self'",
      // Peach's embedded Checkout widget loads its card iframe from *.oppwa.com (the OPPWA processor)
      // and tamper-protection code from *.jscrambler.com — both must be allowed or the widget fails
      // ("temporary communication error") once this CSP is promoted from Report-Only to enforcing.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.googleapis.com https://*.gstatic.com https://*.peachpayments.com https://*.oppwa.com https://*.jscrambler.com https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline' https://*.googleapis.com https://*.peachpayments.com https://*.oppwa.com",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' https://*.supabase.co https://*.googleapis.com https://*.gstatic.com https://*.peachpayments.com https://*.oppwa.com https://*.jscrambler.com https://nominatim.openstreetmap.org",
      "frame-src 'self' https://*.peachpayments.com https://*.supabase.co https://*.oppwa.com https://challenges.cloudflare.com",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    const security = [
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
      { key: 'Content-Security-Policy-Report-Only', value: csp },
    ];
    // Every (site) route renders under a layout that reads the locale/currency cookies into the SERVER
    // HTML (translated text + currency), so a shared/CDN cache must key on the cookie or it could serve
    // one visitor's language/currency variant to the next. `Vary: Cookie` makes any compliant shared
    // cache do that. Auth lives in localStorage (not cookies) here, so the cookie header is just
    // locale/currency/consent — few variants, so caching stays effective while correct.
    const cc = (value) => [
      { key: 'Cache-Control', value },
      { key: 'Vary', value: 'Cookie' },
    ];
    // French is URL-addressable under /fr (middleware.ts), and these rules match by PATH — so every
    // rule below has to exist under the prefix too or the entire French half of the site would be
    // served uncached, and worse, without the `Vary: Cookie` that keeps one visitor's DISPLAY
    // CURRENCY out of the next visitor's page. (The locale itself is safe under /fr — the URL
    // decides it, not the cookie — but currency is still a cookie.) Keep '/fr' in step with
    // LOCALE_PREFIX.fr in src/lib/i18n/routing.ts.
    const bothLocales = (source, value) => [
      { source, headers: cc(value) },
      { source: source === '/' ? '/fr' : `/fr${source}`, headers: cc(value) },
    ];
    return [
      { source: '/(.*)', headers: security },
      // Preview deployments (<hash>.bellemaretours.pages.dev) are deliberately exempt from the
      // canonical-host 308 above so they stay usable for testing — but nothing then stopped a crawler
      // indexing them, and a preview built without NEXT_PUBLIC_SITE_URL bakes localhost canonicals
      // into its pages and robots.txt. Keep them out of the index at the header level, which does not
      // depend on the preview's env being right. Matches only hash-prefixed hosts, never the apex.
      {
        source: '/(.*)',
        has: [{ type: 'host', value: '.+\\.(getyourtoursmauritius|bellemaretours)\\.pages\\.dev' }],
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      // /checkout must NEVER be cached or served from the bfcache: it mints/holds a booking and a
      // stale re-execution after a successful booking could otherwise create a duplicate. no-store
      // (defence-in-depth alongside the per-occurrence booking-identity stash in Checkout.tsx).
      ...bothLocales('/checkout', 'no-store, must-revalidate'),
      // Listings (the activity DETAIL path /activities/:slug* is deliberately NOT cached — see above).
      ...bothLocales('/', cache),
      ...bothLocales('/activities', cache),
      // SEO landing pages list live tours like /activities, so they take the shorter listing cache.
      ...bothLocales('/mauritius-tours', cache),
      ...bothLocales('/belle-mare-tours', cache),
      ...bothLocales('/ile-aux-cerfs-tours', cache),
      ...bothLocales('/mauritius-catamaran-cruise', cache),
      ...bothLocales('/dolphin-swim-mauritius', cache),
      ...bothLocales('/christmas-new-year-tours-mauritius', cache),
      ...bothLocales('/last-minute-tours-mauritius', cache),
      ...bothLocales('/january-tours-mauritius', cache),
      ...bothLocales('/rainy-day-tours-mauritius', cache),
      // Static / code-generated content trees (build-fixed slug set; a redeploy busts the cache).
      ...bothLocales('/attractions', cacheLong),
      ...bothLocales('/airport-transfers', cacheLong),
      ...bothLocales('/blog', cacheLong),
      ...bothLocales('/destinations', cacheLong),
      ...bothLocales('/mauritius-travel-guide', cacheLong),
      ...bothLocales('/reviews', cacheLong),
      ...bothLocales('/blog/:slug*', cacheLong),
      ...bothLocales('/airport-transfers/:slug*', cacheLong),
      ...bothLocales('/destinations/:slug*', cacheLong),
    ];
  },
};

// Gives `next dev` access to Cloudflare bindings locally. Never runs in production builds.
if (process.env.NODE_ENV === 'development') {
  await setupDevPlatform();
}

export default nextConfig;
