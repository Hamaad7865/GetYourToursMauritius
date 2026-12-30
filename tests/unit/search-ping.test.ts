import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  indexNowPayload,
  newUrls,
  parseExtraUrls,
  parseSitemapLocs,
  serviceAccountAssertion,
} from '../../scripts/release/search-ping.mjs';

describe('search-ping', () => {
  it('reads every <loc>, decoded and de-duplicated', () => {
    const xml = `<?xml version="1.0"?><urlset>
      <url><loc>https://x.com/a</loc><xhtml:link href="https://x.com/fr/a"/></url>
      <url><loc> https://x.com/b?x=1&amp;y=2 </loc></url>
      <url><loc>https://x.com/a</loc></url></urlset>`;
    expect(parseSitemapLocs(xml)).toEqual(['https://x.com/a', 'https://x.com/b?x=1&y=2']);
  });

  it('submits nothing on the first run (no baseline) and only additions after', () => {
    expect(newUrls(null, ['a', 'b'])).toEqual([]);
    expect(newUrls(['a'], ['a', 'b', 'c'])).toEqual(['b', 'c']);
    expect(newUrls(['a', 'z'], ['a'])).toEqual([]);
  });

  it('keeps only manual URLs on the site host', () => {
    expect(
      parseExtraUrls('https://x.com/a, https://evil.com/b\nnot-a-url https://x.com/fr/a', 'x.com'),
    ).toEqual(['https://x.com/a', 'https://x.com/fr/a']);
    expect(parseExtraUrls('', 'x.com')).toEqual([]);
    expect(parseExtraUrls(true, 'x.com')).toEqual([]);
  });

  it('builds the IndexNow body with the hosted key file', () => {
    expect(
      indexNowPayload({ origin: 'https://x.com', key: 'k1', urls: ['https://x.com/a'] }),
    ).toEqual({
      host: 'x.com',
      key: 'k1',
      keyLocation: 'https://x.com/k1.txt',
      urlList: ['https://x.com/a'],
    });
  });

  it('signs a verifiable service-account JWT', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = serviceAccountAssertion(
      {
        client_email: 'bot@p.iam.gserviceaccount.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      },
      'scope-x',
      1000,
    );
    const [h = '', c = '', sig = ''] = jwt.split('.');
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claims).toMatchObject({
      iss: 'bot@p.iam.gserviceaccount.com',
      scope: 'scope-x',
      iat: 1000,
      exp: 4600,
    });
    const v = createVerify('RSA-SHA256');
    v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
  });
});
