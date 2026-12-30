#!/usr/bin/env node
/**
 * Tells search engines about NEW pages, so nobody has to paste URLs into a webmaster tool by hand.
 * Run by `.github/workflows/search-ping.yml` after every successful Release and once a week.
 *
 * What it does:
 *   1. Reads the live sitemap and compares its URLs with the list saved by the previous run.
 *      The new ones (plus any passed with --urls) are "changed".
 *   2. IndexNow (Bing, Yandex, Seznam, Naver …): POSTs the changed URLs. The key file is hosted at
 *      /<key>.txt (public/), so no secret is needed.
 *   3. Google: re-submits the sitemap through the Search Console API, but only when there is
 *      something new AND the `GSC_SERVICE_ACCOUNT_JSON` secret exists. Without it the step is
 *      skipped with a note.
 *   4. Writes the current URL list for the next run to compare against.
 *
 * What it can NOT do: press Search Console's "Request indexing" button. Google has no API for it
 * for ordinary pages — its Indexing API only acts on JobPosting / BroadcastEvent pages and ignores
 * the rest (https://developers.google.com/search/apis/indexing-api/v3/using-api). Do not "fix" this
 * by calling the Indexing API for tour pages: Google treats that as spam signalling.
 *
 * The first run has no previous list, so it only saves the baseline and submits nothing (submitting
 * the whole site every time is IndexNow misuse).
 */
import { createSign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './lib.mjs';

/** Every <loc> in a urlset (or sitemap index), decoded, de-duplicated, in document order. */
export function parseSitemapLocs(xml) {
  const out = [];
  const seen = new Set();
  for (const m of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const url = m[1]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
    if (!seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

/** URLs in `current` that were not in `previous`. `previous === null` means "no baseline yet". */
export function newUrls(previous, current) {
  if (previous === null) return [];
  const before = new Set(previous);
  return current.filter((u) => !before.has(u));
}

/** Manual URLs (space/comma/newline separated), keeping only absolute URLs on `host`. */
export function parseExtraUrls(raw, host) {
  if (!raw || raw === true) return [];
  return String(raw)
    .split(/[\s,]+/)
    .filter(Boolean)
    .filter((u) => {
      try {
        return new URL(u).host === host;
      } catch {
        return false;
      }
    });
}

export function indexNowPayload({ origin, key, urls }) {
  const { host } = new URL(origin);
  return { host, key, keyLocation: `${origin}/${key}.txt`, urlList: urls };
}

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/** A signed service-account JWT for Google's OAuth token endpoint (RS256, no dependencies). */
export function serviceAccountAssertion(sa, scope, nowSeconds) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

async function googleAccessToken(sa) {
  const assertion = serviceAccountAssertion(
    sa,
    'https://www.googleapis.com/auth/webmasters',
    Math.floor(Date.now() / 1000),
  );
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Google token request failed: HTTP ${res.status} ${JSON.stringify(body)}`);
  }
  return body.access_token;
}

async function submitSitemapToGoogle(sa, property, sitemapUrl) {
  const token = await googleAccessToken(sa);
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
  const res = await fetch(url, { method: 'PUT', headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const text = await res.text();
    const hint =
      res.status === 403
        ? ' (add the service account e-mail as a user with Full permission on the Search Console property)'
        : '';
    throw new Error(`Search Console sitemap submit failed: HTTP ${res.status}${hint} ${text}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const origin = String(args.origin ?? 'https://bellemaretours.com').replace(/\/$/, '');
  const sitemapUrl = `${origin}/sitemap.xml`;
  const stateFile = String(args.state ?? '.search-ping/urls.txt');
  const key = String(args['indexnow-key'] ?? '');
  const property = String(args['gsc-property'] ?? `sc-domain:${new URL(origin).host}`);
  const forceGoogle = args['force-google'] === true || args['force-google'] === 'true';

  const res = await fetch(sitemapUrl, { headers: { 'user-agent': 'gytm-search-ping' } });
  if (!res.ok) throw new Error(`sitemap fetch failed: HTTP ${res.status}`);
  const current = parseSitemapLocs(await res.text());
  if (current.length === 0)
    throw new Error('sitemap has no <loc> entries — refusing to save it as the baseline');

  const previous = existsSync(stateFile)
    ? readFileSync(stateFile, 'utf8').split('\n').filter(Boolean)
    : null;
  const added = newUrls(previous, current);
  const extra = parseExtraUrls(args.urls, new URL(origin).host);
  const changed = [...new Set([...added, ...extra])];

  const lines = [`## Search engine ping`, ``, `Sitemap: ${current.length} URLs.`];
  if (previous === null) lines.push('No previous URL list: saved this one as the baseline.');
  lines.push(`New since last run: ${added.length}. Passed by hand: ${extra.length}.`);
  for (const u of changed) lines.push(`- ${u}`);

  const failures = [];

  if (changed.length > 0 && key) {
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(indexNowPayload({ origin, key, urls: changed })),
    });
    if (r.status === 200 || r.status === 202) lines.push(`IndexNow: accepted (HTTP ${r.status}).`);
    else failures.push(`IndexNow: HTTP ${r.status} ${await r.text()}`);
  } else if (changed.length > 0) {
    lines.push('IndexNow: skipped (no key given).');
  }

  const saJson = process.env.GSC_SERVICE_ACCOUNT_JSON;
  if (changed.length > 0 || forceGoogle) {
    if (saJson) {
      try {
        await submitSitemapToGoogle(JSON.parse(saJson), property, sitemapUrl);
        lines.push(`Google: sitemap re-submitted to ${property}.`);
      } catch (err) {
        failures.push(`Google: ${err.message}`);
      }
    } else {
      lines.push(
        'Google: skipped (no GSC_SERVICE_ACCOUNT_JSON secret). Google still reads the sitemap on its own.',
      );
    }
  }

  // Save the baseline even when a submit failed: the URLs are listed above and in the failure, and
  // re-sending them every run until someone notices is worse than one visible red run.
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, current.join('\n') + '\n');

  for (const f of failures) lines.push(`✗ ${f}`);
  const summary = lines.join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  if (failures.length > 0) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`✗ search-ping failed: ${err.message}`);
    process.exit(1);
  });
}
