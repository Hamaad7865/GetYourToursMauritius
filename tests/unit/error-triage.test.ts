import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { triageError, type ErrorTriage } from '@/lib/error-triage';

/**
 * The triage fields are what the owner reads in Grafana's Errors panel ("how bad is it, what do I
 * do, will it hit the next customer?"). These pin the judgements that matter: the money path and the
 * availability window are critical, browser noise never pages anyone, and an error nothing recognises
 * says so instead of inventing a cause.
 */

const FIELDS: Array<keyof ErrorTriage> = [
  'risk',
  'area',
  'impact',
  'cause',
  'fix',
  'futureRisk',
  'triage',
];

describe('triageError', () => {
  it('always returns every field, non-empty', () => {
    const t = triageError({ source: 'api', event: 'unhandled_api_error' });
    for (const key of FIELDS) expect(t[key], key).toBeTruthy();
  });

  it('rates an unrecognised crash on the money path as critical, and says it is unclassified', () => {
    const t = triageError({
      source: 'api',
      event: 'unhandled_api_error',
      route: '/api/v1/checkout/session',
      message: 'something odd',
    });
    expect(t).toMatchObject({
      risk: 'critical',
      area: 'booking & payment',
      triage: 'unclassified',
    });
    expect(t.cause).toMatch(/not recognised/i);
  });

  it('keeps a back-office failure below the customer-facing ones', () => {
    const t = triageError({
      source: 'api',
      event: 'unhandled_api_error',
      route: '/api/v1/admin/x',
    });
    expect(t.risk).toBe('medium');
    expect(t.area).toBe('back office');
  });

  it('explains a missing production setting and how to fix it', () => {
    const t = triageError({
      source: 'api',
      event: 'service_error',
      code: 'config_error',
      route: '/api/v1/activities/x',
      message: 'RESEND_API_KEY is not configured',
    });
    expect(t.triage).toBe('code:config_error');
    expect(t.risk).toBe('high');
    expect(t.fix).toMatch(/health\?deep=true/);
    expect(t.futureRisk).toMatch(/every customer/i);
  });

  it('spots a migration that was never applied as critical', () => {
    const t = triageError({
      source: 'api',
      event: 'unhandled_api_error',
      route: '/api/v1/account/bookings',
      message: 'function public.api_new_thing(jsonb) does not exist',
    });
    expect(t).toMatchObject({ risk: 'critical', triage: 'missing_db_object' });
  });

  it('treats a one-off network blip on a non-money route as not urgent', () => {
    const t = triageError({
      source: 'ssr',
      event: 'request_error',
      route: '/blog/x',
      message: 'fetch failed',
    });
    expect(t).toMatchObject({ risk: 'medium', triage: 'upstream_unreachable' });
  });

  it('names what stops happening when a cron step fails', () => {
    const t = triageError({
      source: 'cron',
      event: 'cron_step_failed',
      step: 'availability materialize',
      message: 'permission denied for table occurrences',
    });
    expect(t.risk).toBe('critical');
    expect(t.impact).toMatch(/calendar/i);
    expect(t.cause).toMatch(/grant/i);
    expect(t.triage).toBe('cron:availability materialize+db_permission');
  });

  it('keeps housekeeping cron failures low', () => {
    expect(
      triageError({ source: 'cron', event: 'cron_step_failed', step: 'error log purge' }).risk,
    ).toBe('low');
  });

  it('never pages on a stale bundle after a deploy', () => {
    const t = triageError({
      source: 'browser',
      event: 'client_error',
      route: 'https://bellemaretours.com/checkout?x=1',
      message: 'ChunkLoadError: Loading chunk 123 failed.',
    });
    expect(t).toMatchObject({ risk: 'low', triage: 'stale_bundle_after_deploy' });
  });

  it('caps a browser crash on checkout at high, and reads the path out of a full URL', () => {
    const t = triageError({
      source: 'browser',
      event: 'client_error',
      route: 'https://bellemaretours.com/fr/checkout',
      message: "Cannot read properties of undefined (reading 'total')",
      errorName: 'window.error',
    });
    expect(t).toMatchObject({ risk: 'high', area: 'booking & payment', triage: 'code_bug' });
  });

  it('does not treat the WhatsApp webhook as the money path', () => {
    const t = triageError({ source: 'api', event: 'x', route: '/api/v1/webhooks/whatsapp' });
    expect(t.risk).not.toBe('critical');
    expect(
      triageError({ source: 'api', event: 'x', route: '/api/v1/webhooks/payments' }).risk,
    ).toBe('critical');
  });

  // Real error_logs messages from production (22 Nov – 5 Dec 2026), so the catalogue is proven
  // against what actually happens here, not only invented examples.
  it.each([
    [
      'api',
      '/api/planner/photo',
      "Can't modify immutable headers.",
      'TypeError',
      'immutable_response_headers',
    ],
    [
      'api',
      '/api/ai/trip-planner',
      'Failed after 3 attempts. Last error: This model is currently experiencing high demand. Spikes in demand are usually temporary.',
      'AI_RetryError',
      'ai_model_overloaded',
    ],
    [
      'api',
      '/api/ai/trip-planner',
      'Your billing account has an outstanding balance. Make a payment at https://aistudio.google.com/billing to restore service.',
      'AI_APICallError',
      'outside_api_refused',
    ],
    [
      'api',
      '/api/planner/places',
      'Places Details HTTP 403',
      'ProviderError',
      'google_api_refused',
    ],
    [
      'browser',
      'https://bellemaretours.com/',
      'Error: Minified React error #418; visit https://react.dev/errors/418',
      'window.error',
      'hydration_mismatch',
    ],
    [
      'browser',
      'https://bellemaretours.com/',
      'Script error.',
      'window.error',
      'opaque_third_party_script',
    ],
    [
      'browser',
      'https://bellemaretours.com/terms',
      'Loading chunk 2505 failed.\n(error: https://bellemaretours.com/_next/static/chunks/x.js)',
      'react.boundary',
      'stale_bundle_after_deploy',
    ],
    [
      'browser',
      'https://bellemaretours.com/',
      'Uncaught Error: Error invoking postMessage: Java object is gone',
      'window.error',
      'in_app_browser_or_scanner',
    ],
    [
      'browser',
      'https://bellemaretours.com/',
      'Object Not Found Matching Id:1, MethodName:update, ParamCount:4',
      'unhandledrejection',
      'in_app_browser_or_scanner',
    ],
    [
      'browser',
      'https://bellemaretours.com/airport-transfers',
      'Could not load "geocoder".',
      'unhandledrejection',
      'google_maps_load_failed',
    ],
    [
      'browser',
      'https://bellemaretours.com/airport-transfers',
      'Non-JSON response (HTTP 403) from https://bellemaretours.com/api/v1/activities/airport-transfer',
      'api.non_json',
      'cloudflare_challenge',
    ],
    [
      'browser',
      'https://bellemaretours.com/admin',
      'Could not load admin access (attempt 1 of 2): permission denied for function api_my_access',
      'admin.access_load_failed',
      'db_permission',
    ],
  ] as const)('classifies a real %s error on %s', (source, route, message, errorName, expected) => {
    const t = triageError({ source, event: 'x', route, message, errorName });
    expect(t.triage).toBe(expected);
  });

  it('points a deliberately skipped booking sweep at the payment step', () => {
    const t = triageError({
      source: 'cron',
      event: 'cron_step_failed',
      step: 'booking maintenance sweep',
      message:
        'skipped: the payment reconcile step failed this run, so expiring now could release a booking that has paid',
    });
    expect(t.triage).toBe('cron:booking maintenance sweep+skipped_after_reconcile_failure');
  });

  it('avoids field names Loki would read as the log level', () => {
    const t = triageError({ source: 'api', event: 'x' }) as unknown as Record<string, unknown>;
    for (const key of ['level', 'severity', 'lvl', 'severity_text']) expect(t[key]).toBeUndefined();
  });

  it('has zero import statements (it is reachable from instrumentation.ts)', () => {
    const src = readFileSync('src/lib/error-triage.ts', 'utf8');
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });
});
