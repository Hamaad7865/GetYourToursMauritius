import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeImageContentType } from '@/lib/images/proxy-safety';

/**
 * /api/img relays a remote file from OUR origin, where the login session lives in localStorage. If it
 * passed an SVG or HTML file through with its own type, a script inside would run as this site. These
 * tests pin that only plain raster pictures come back, and that a redirect can't leave the allowlist.
 */
describe('safeImageContentType', () => {
  it('relays plain raster types', () => {
    expect(safeImageContentType('image/jpeg')).toBe('image/jpeg');
    expect(safeImageContentType('image/png; charset=binary')).toBe('image/png');
    expect(safeImageContentType('IMAGE/WEBP')).toBe('image/webp');
    expect(safeImageContentType('image/jpg')).toBe('image/jpeg');
  });

  it('refuses anything that can carry script or a document', () => {
    for (const t of [
      'image/svg+xml',
      'text/html',
      'application/xhtml+xml',
      'application/pdf',
      'text/xml',
    ]) {
      expect(safeImageContentType(t, '/x/photo.jpg')).toBeNull();
    }
  });

  it('types an untyped upload from its file name, and only as a picture', () => {
    expect(safeImageContentType('application/octet-stream', '/a/b/photo.JPG')).toBe('image/jpeg');
    expect(safeImageContentType(null, '/a/b/photo.webp')).toBe('image/webp');
    expect(safeImageContentType('application/octet-stream', '/a/b/page.html')).toBeNull();
    expect(safeImageContentType('', '/a/b/logo.svg')).toBeNull();
  });
});

describe('GET /api/img', () => {
  const PROJECT = 'https://abcdefghij.supabase.co';
  const photo = (name: string) => `${PROJECT}/storage/v1/object/public/activity-images/${name}`;
  const call = async (u: string) => {
    const { GET } = await import('../../app/api/img/route');
    return GET(new Request(`https://bellemaretours.com/api/img?u=${encodeURIComponent(u)}`));
  };
  const upstream = (contentType: string, init: { redirected?: boolean; url?: string } = {}) => {
    const res = new Response('bytes', { status: 200, headers: { 'content-type': contentType } });
    Object.defineProperty(res, 'redirected', { value: init.redirected ?? false });
    Object.defineProperty(res, 'url', { value: init.url ?? '' });
    return res;
  };

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', PROJECT);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('serves a jpeg with no-sniff and a sandboxed CSP', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => upstream('image/jpeg')),
    );
    const res = await call(photo('tour/1.jpg'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('refuses an SVG or HTML file uploaded to the public bucket', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => upstream('image/svg+xml')),
    );
    expect((await call(photo('evil.svg'))).status).toBe(404);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => upstream('text/html')),
    );
    expect((await call(photo('evil.jpg'))).status).toBe(404);
  });

  it('refuses a redirect that lands off the allowlist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        upstream('image/jpeg', { redirected: true, url: 'https://evil.example/x.jpg' }),
      ),
    );
    expect((await call('https://upload.wikimedia.org/wikipedia/commons/a/ab/x.jpg')).status).toBe(
      404,
    );
  });

  it('still refuses a host that is not on the allowlist', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await call('https://evil.example/x.jpg')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
