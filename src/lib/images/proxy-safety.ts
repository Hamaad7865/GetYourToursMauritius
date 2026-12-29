/**
 * What /api/img may hand back to a browser. The proxy serves a remote file FROM OUR OWN ORIGIN, so
 * anything it relays runs with this site's privileges: an SVG or an HTML file passed through with its
 * own content type would execute script on bellemaretours.com, where the Supabase session lives in
 * localStorage. Staff can upload any file to the public `activity-images` bucket (no MIME limit), so
 * "it's our own bucket" is not a reason to trust the type.
 *
 * Only plain raster formats are relayed. Anything else gets a 404 and the <img> falls back to the
 * branded gradient, exactly as for a missing photo.
 */
const RASTER_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const EXTENSION_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

/** Upstream types that say nothing about the file, where the file name is the better witness. */
const UNTYPED = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * The raster MIME type to serve, or null when the file must not be relayed.
 *
 * An upload stored without a real type (octet-stream, or none) is still served when its file name
 * ends in a raster extension: we then set the type ourselves, so the browser can only ever treat the
 * bytes as a picture. Anything that declares another type (SVG, HTML, PDF, …) is refused.
 */
export function safeImageContentType(
  header: string | null | undefined,
  pathname = '',
): string | null {
  const type = (header ?? '').split(';')[0]!.trim().toLowerCase();
  if (RASTER_TYPES.has(type))
    return type === 'image/jpg' || type === 'image/pjpeg' ? 'image/jpeg' : type;
  if (!UNTYPED.has(type)) return null;
  const ext = /\.([a-z0-9]+)$/i.exec(pathname)?.[1]?.toLowerCase() ?? '';
  return EXTENSION_TYPES[ext] ?? null;
}

/**
 * Headers that make a relayed file inert even if a browser is tricked into opening it as a document:
 * no MIME sniffing, and a sandboxed, script-less CSP.
 */
export const PROXY_HARDENING_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Content-Type-Options', 'nosniff'],
  [
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  ],
];
