import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOtlpPayload,
  createOtlpExporter,
  FLUSH_DELAY_MS,
  FLUSH_MAX_WAIT_MS,
  MAX_BATCH,
  MAX_BUFFER,
  MAX_STRING,
  parseKeyValueList,
  readOtlpConfig,
  toAttributes,
  type OtlpConfig,
  type OtlpInputRecord,
} from '@/lib/log-otlp';

const config: OtlpConfig = {
  url: 'https://otlp.example/otlp/v1/logs',
  headers: { Authorization: 'Basic abc' },
  resource: { 'service.name': 'svc' },
};

function rec(over: Partial<OtlpInputRecord> = {}): OtlpInputRecord {
  return {
    timestamp: 1_700_000_000_123,
    level: 'info',
    category: 'bmt',
    event: 'request',
    properties: {},
    ...over,
  };
}

describe('log-otlp is an import-free leaf', () => {
  it('has zero import statements (it is reachable from instrumentation.ts)', () => {
    const src = readFileSync('src/lib/log-otlp.ts', 'utf8');
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });
});

describe('readOtlpConfig', () => {
  it('is disabled without an endpoint', () => {
    expect(readOtlpConfig({}, null)).toBeNull();
    expect(readOtlpConfig({ OTEL_EXPORTER_OTLP_ENDPOINT: 'not a url' }, null)).toBeNull();
  });

  it('appends /v1/logs to the base endpoint and parses Grafana-style headers', () => {
    const c = readOtlpConfig(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp-gateway-prod-eu-west-2.grafana.net/otlp/',
        OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Basic%20MTIzOnRvaw%3D%3D',
        OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=production,team=ops',
        NODE_ENV: 'production',
      },
      'abc123',
    );
    expect(c?.url).toBe('https://otlp-gateway-prod-eu-west-2.grafana.net/otlp/v1/logs');
    expect(c?.headers).toEqual({ Authorization: 'Basic MTIzOnRvaw==' });
    expect(c?.resource).toMatchObject({
      'service.name': 'bellemaretours-web',
      'deployment.environment': 'production',
      team: 'ops',
      'service.version': 'abc123',
    });
  });

  it('prefers the logs-specific endpoint', () => {
    const c = readOtlpConfig(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'https://a.example/otlp',
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://b.example/custom/logs',
      },
      null,
    );
    expect(c?.url).toBe('https://b.example/custom/logs');
  });
});

describe('parseKeyValueList', () => {
  it('skips malformed pairs instead of throwing', () => {
    expect(parseKeyValueList('a=1,,=x,novalue,b=%E0%A4%A')).toEqual({ a: '1', b: '%E0%A4%A' });
  });
});

describe('toAttributes', () => {
  it('maps primitive types, expands errors, flattens one level and caps strings', () => {
    const err = new Error('boom');
    const attrs = toAttributes({
      s: 'x',
      n: 3,
      f: 1.5,
      b: true,
      skip: undefined,
      err,
      nested: { a: 1, deep: { z: 1 } },
      arr: [1, 2],
      long: 'y'.repeat(MAX_STRING + 10),
    });
    const by = Object.fromEntries(attrs.map((a) => [a.key, a.value]));
    expect(by.s).toEqual({ stringValue: 'x' });
    expect(by.n).toEqual({ intValue: '3' });
    expect(by.f).toEqual({ doubleValue: 1.5 });
    expect(by.b).toEqual({ boolValue: true });
    expect(by.skip).toBeUndefined();
    expect(by['err.message']).toEqual({ stringValue: 'boom' });
    expect(by['nested.a']).toEqual({ intValue: '1' });
    expect(by['nested.deep']).toEqual({ stringValue: '{"z":1}' });
    expect(by.arr).toEqual({ stringValue: '[1,2]' });
    expect((by.long as { stringValue: string }).stringValue.length).toBeLessThan(MAX_STRING + 20);
  });
});

describe('buildOtlpPayload', () => {
  it('produces OTLP/JSON grouped by category scope', () => {
    const payload = buildOtlpPayload(config, [
      rec({ level: 'error', event: 'boom', category: 'bmt.payments', properties: { code: 'x' } }),
      rec(),
    ]) as {
      resourceLogs: {
        resource: { attributes: unknown[] };
        scopeLogs: { scope: { name: string }; logRecords: Record<string, unknown>[] }[];
      }[];
    };
    const scopes = payload.resourceLogs[0]!.scopeLogs;
    expect(scopes.map((s) => s.scope.name)).toEqual(['bmt.payments', 'bmt']);
    const first = scopes[0]!.logRecords[0]!;
    expect(first.severityNumber).toBe(17);
    expect(first.severityText).toBe('ERROR');
    expect(first.body).toEqual({ stringValue: 'boom' });
    expect(first.timeUnixNano).toBe('1700000000123000000');
    expect(first.attributes).toContainEqual({ key: 'code', value: { stringValue: 'x' } });
  });
});

describe('createOtlpExporter', () => {
  function harness(fetchImpl?: typeof fetch) {
    const fetchMock = vi.fn(
      fetchImpl ?? (async () => new Response('{}', { status: 200 })),
    ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const waitUntil = vi.fn(() => true);
    const warn = vi.fn();
    const exporter = createOtlpExporter(config, {
      fetch: fetchMock,
      waitUntil,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      now: () => Date.now(),
      warn,
    });
    return { exporter, fetchMock, waitUntil, warn };
  }

  it('batches records into one POST registered with waitUntil', async () => {
    vi.useFakeTimers();
    try {
      const { exporter, fetchMock, waitUntil } = harness();
      exporter.push(rec());
      exporter.push(rec({ event: 'second' }));
      expect(waitUntil).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(config.url);
      expect((init.headers as Record<string, string>).Authorization).toBe('Basic abc');
      const body = JSON.parse(init.body as string);
      expect(body.resourceLogs[0].scopeLogs[0].logRecords).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes a full batch without waiting and splits big buffers', async () => {
    vi.useFakeTimers();
    try {
      const { exporter, fetchMock } = harness();
      for (let i = 0; i < MAX_BATCH * 2; i++) exporter.push(rec());
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
      expect(fetchMock.mock.calls.length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the oldest records past the buffer cap', () => {
    const { exporter } = harness();
    for (let i = 0; i < MAX_BUFFER + 5; i++) exporter.push(rec());
    expect(exporter.dropped).toBe(5);
  });

  it('never rejects when the endpoint fails, and warns at most once a minute', async () => {
    const { exporter, warn } = harness(async () => {
      throw new Error('network down');
    });
    exporter.push(rec());
    await expect(exporter.flush()).resolves.toBeUndefined();
    exporter.push(rec());
    await exporter.flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('otlp_export_failed');
  });

  it('warns on a non-2xx answer', async () => {
    const { exporter, warn } = harness(async () => new Response('denied', { status: 401 }));
    exporter.push(rec());
    await exporter.flush();
    expect(warn.mock.calls[0]![0]).toContain('401');
  });
});

describe('privacy and paste-robustness', () => {
  it('drops personal-data keys before export, top level and nested', () => {
    const keys = toAttributes({
      ip: '1.2.3.4',
      customerEmail: 'a@b.c',
      report: { message: 'x', email: 'a@b.c', ip: '5.6.7.8' },
      Authorization: 'Basic x',
      ref: 'BMT-1',
    }).map((a) => a.key);
    expect(keys).toEqual(['report.message', 'ref']);
  });

  it('accepts env values pasted with surrounding quotes', () => {
    const c = readOtlpConfig(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: ' "https://otlp.example/otlp" ',
        OTEL_EXPORTER_OTLP_HEADERS: '"Authorization=Basic%20abc"',
      },
      null,
    );
    expect(c?.url).toBe('https://otlp.example/otlp/v1/logs');
    expect(c?.headers).toEqual({ Authorization: 'Basic abc' });
  });
});

describe('flush debounce', () => {
  function make() {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    const waitUntil = vi.fn(() => true);
    const exporter = createOtlpExporter(config, {
      fetch: fetchMock as unknown as typeof fetch,
      waitUntil,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      now: () => Date.now(),
      warn: () => {},
    });
    return { exporter, fetchMock, waitUntil };
  }

  it('sends one POST for a steady trickle inside the max wait', async () => {
    vi.useFakeTimers();
    try {
      const { exporter, fetchMock, waitUntil } = make();
      for (let i = 0; i < 6; i++) {
        exporter.push(rec());
        await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS - 50);
      }
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(waitUntil).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never holds the first record longer than the max wait', async () => {
    vi.useFakeTimers();
    try {
      const { exporter, fetchMock } = make();
      const step = FLUSH_DELAY_MS - 50;
      for (let t = 0; t <= FLUSH_MAX_WAIT_MS + step; t += step) {
        exporter.push(rec());
        await vi.advanceTimersByTimeAsync(step);
      }
      expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
