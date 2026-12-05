import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * End to end: with the standard OTEL env vars set, `log.*` lines at info+ reach the OTLP endpoint as
 * one batched OTLP/JSON POST — carrying category scope, context properties, and auth headers — while
 * debug stays console-only.
 */
describe('log → OTLP export', () => {
  // log.ts configures once per isolate via a global — clear it so each test re-reads the env.
  const resetLogState = () => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('bmt.log.state')];
  };

  afterEach(() => {
    resetLogState();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('ships info+ records to the configured endpoint', async () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'https://otlp.example/otlp');
    vi.stubEnv('OTEL_EXPORTER_OTLP_HEADERS', 'Authorization=Basic%20dGVzdA%3D%3D');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    resetLogState();
    vi.resetModules();
    const { log, getLog, withLogContext, flushLogs } = await import('@/lib/log');

    log.debug('noise');
    await withLogContext({ requestId: 'r-9' }, async () => {
      getLog('bookings').info('booking_created', { ref: 'BMT-1', totalEur: 120 });
    });
    await flushLogs();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://otlp.example/otlp/v1/logs');
    expect((init.headers as Record<string, string>).Authorization).toBe('Basic dGVzdA==');
    const body = JSON.parse(init.body as string);
    const scopes = body.resourceLogs[0].scopeLogs;
    expect(scopes).toHaveLength(1);
    expect(scopes[0].scope.name).toBe('bmt.bookings');
    const [record] = scopes[0].logRecords;
    expect(record.body).toEqual({ stringValue: 'booking_created' });
    expect(record.attributes).toEqual(
      expect.arrayContaining([
        { key: 'ref', value: { stringValue: 'BMT-1' } },
        { key: 'totalEur', value: { intValue: '120' } },
        { key: 'requestId', value: { stringValue: 'r-9' } },
      ]),
    );
  });

  it('a second module copy (instrumentation vs route chunk) reuses the one configuration', async () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'https://otlp.example/otlp');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    resetLogState();
    vi.resetModules();
    const first = await import('@/lib/log');
    first.log.info('from_instrumentation');
    vi.resetModules(); // fresh module instance, same isolate global
    const second = await import('@/lib/log');
    await second.withLogContext({ requestId: 'r-2' }, async () => {
      second.log.info('from_route');
    });
    await second.flushLogs();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    const events = body.resourceLogs[0].scopeLogs[0].logRecords.map(
      (r: { body: { stringValue: string } }) => r.body.stringValue,
    );
    expect(events).toEqual(['from_instrumentation', 'from_route']);
  });

  it('still configures on Cloudflare Pages, where a native addEventListener call throws', async () => {
    // Production (next-on-pages): `process` is a bare { env } object with no `.on`, so LogTape falls
    // back to `globalThis.addEventListener('pagehide', …)`. Each route sees globalThis through a
    // route-isolation Proxy, and calling the native method with the Proxy as `this` throws
    // "Illegal invocation" — which used to abort configureSync and silently drop every OTLP export.
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'https://otlp.example/otlp');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('addEventListener', () => {
      throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    resetLogState();
    vi.resetModules();
    const { log, flushLogs } = await import('@/lib/log');

    const proc = process as unknown as Record<string, unknown>;
    const realOn = proc.on;
    proc.on = undefined; // as on next-on-pages
    try {
      log.info('request', { status: 200 });
    } finally {
      proc.on = realOn;
    }
    await flushLogs();

    expect(errors.mock.calls.flat().join('\n')).not.toContain('logger_config_failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when no endpoint is configured', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    resetLogState();
    vi.resetModules();
    const { log, flushLogs } = await import('@/lib/log');
    log.info('request', { status: 200 });
    await flushLogs();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
