import { apiHandler } from '@/lib/http/handler';
import { getServerEnv } from '@/lib/config/env';
import { rateLimit } from '@/lib/http/rate-limit';

export const runtime = 'edge';

/** Upstream fetch timeout (ms) — a hung Google Places request must not tie up the edge invocation. */
const UPSTREAM_TIMEOUT_MS = 8000;

function mapsKey(): string | null {
  const env = getServerEnv();
  return env.GOOGLE_MAPS_API_KEY ?? env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? null;
}

/**
 * GET /api/planner/photo?ref=places/<id>/photos/<ref> — proxies a Google Places photo so the API key
 * stays server-side. Streams the image bytes back with a long cache so each photo is billed once and
 * then served from the edge/browser cache. The `ref` is strictly validated to avoid open-proxy abuse.
 *
 * Wrapped in `apiHandler` so an upstream fetch rejection (Google unreachable / DNS) maps to the
 * standard error envelope instead of a raw 500. apiHandler only sets CORS headers on a successful
 * Response and is JSON-only on the error path, so the image/redirect success body is preserved.
 */
export const GET = apiHandler(async (req) => {
  // Per-IP limit: a cache MISS bills a Google Places media request, so an unthrottled proxy is
  // wallet-DoS-prone. Generous (photos are cached hard below, so real page loads rarely re-hit it).
  await rateLimit(req, 'planner:photo', 60);

  const ref = new URL(req.url).searchParams.get('ref') ?? '';
  if (!/^places\/[\w-]+\/photos\/[\w-]+$/.test(ref)) {
    return new Response('Invalid photo reference', { status: 400 });
  }
  const key = mapsKey();
  if (!key) return new Response('Maps key not configured', { status: 404 });

  // A Pages Function response is NOT kept by Cloudflare's CDN because of Cache-Control alone, so
  // without this nearly every view re-billed a Places photo. `caches` is absent in next dev / tests.
  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(
    new URL(`/api/planner/photo?ref=${encodeURIComponent(ref)}`, req.url).toString(),
  );
  const cached = edgeCache ? await edgeCache.match(cacheKey) : undefined;
  // A cache hit is IMMUTABLE (like any fetched Response): apiHandler's CORS `headers.set` threw
  // "Can't modify immutable headers" on it and turned every cached photo into a 500 (38 in
  // error_logs, 28 Nov – 2 Dec). Return a mutable copy instead.
  if (cached) return new Response(cached.body, cached);

  const media = `https://places.googleapis.com/v1/${ref}/media?maxWidthPx=400&key=${encodeURIComponent(key)}`;
  // Bound the upstream fetch so a hung Google request can't hold the edge invocation open indefinitely.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(media, { signal: controller.signal });
  } catch {
    return new Response('Photo unavailable', { status: 504 });
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok || !res.body) return new Response('Photo unavailable', { status: 502 });

  const out = new Response(res.body, {
    status: 200,
    headers: {
      'Content-Type': res.headers.get('content-type') ?? 'image/jpeg',
      'Cache-Control': 'public, max-age=86400, s-maxage=604800, immutable',
    },
  });
  // Best-effort: a cache write failure must never cost the visitor their photo.
  if (edgeCache) await edgeCache.put(cacheKey, out.clone()).catch(() => undefined);
  return out;
});
