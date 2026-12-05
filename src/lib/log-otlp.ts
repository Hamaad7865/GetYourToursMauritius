/**
 * OTLP/HTTP-JSON log exporter — ships structured log records to any OpenTelemetry logs endpoint
 * (Grafana Cloud's OTLP gateway in production). Hand-written on purpose instead of pulling in the
 * OpenTelemetry SDK: `instrumentation.ts` imports `@/lib/log`, which imports THIS file, and next-on-pages
 * inlines `instrumentation.ts` into every edge function — so anything here lands in every function and
 * a chunked dependency aborts the edge bundle ("duplicated identifier", see landmines.md).
 *
 * THEREFORE THIS FILE HAS ZERO IMPORTS. `tests/unit/log-otlp.test.ts` asserts it.
 *
 * Configured with the STANDARD OpenTelemetry env vars, so Grafana Cloud's "OpenTelemetry" connection
 * page values can be pasted in verbatim:
 *   OTEL_EXPORTER_OTLP_ENDPOINT   e.g. https://otlp-gateway-prod-eu-west-2.grafana.net/otlp   (+ /v1/logs)
 *   OTEL_EXPORTER_OTLP_LOGS_ENDPOINT  optional, full logs URL — wins over the base endpoint
 *   OTEL_EXPORTER_OTLP_HEADERS    e.g. Authorization=Basic%20<base64 instanceId:token>
 *   OTEL_SERVICE_NAME             optional, default "bellemaretours-web"
 *   OTEL_RESOURCE_ATTRIBUTES      optional, e.g. deployment.environment=production
 * No endpoint ⇒ exporter disabled (local dev, tests, a fresh clone) — the console sink still runs.
 *
 * Delivery contract — logging must never hurt a request:
 *  - `push` never throws and never awaits; records are buffered per isolate.
 *  - A flush is scheduled FLUSH_DELAY_MS after the first buffered record (or at once when the batch is
 *    full) and handed to the Cloudflare request's `ctx.waitUntil`, so the POST runs after the response
 *    is sent and the isolate is kept alive until it lands. Never awaited on the request path.
 *  - Each POST is bounded by EXPORT_TIMEOUT_MS; failures are swallowed (one console.warn per minute).
 *  - The buffer is bounded (MAX_BUFFER); overflow drops the OLDEST records and counts them.
 */

export type OtlpLevel = 'debug' | 'info' | 'warn' | 'error';

/** One log record in exporter-neutral shape (what the LogTape sink hands over). */
export interface OtlpInputRecord {
  /** Epoch milliseconds. */
  timestamp: number;
  level: OtlpLevel;
  /** Dotted logger category, e.g. "bmt.payments" — becomes the OTLP instrumentation scope. */
  category: string;
  /** The stable event name, e.g. "request" / "booking_created" — becomes the record body. */
  event: string;
  properties: Record<string, unknown>;
}

export interface OtlpConfig {
  url: string;
  headers: Record<string, string>;
  resource: Record<string, string>;
}

export interface OtlpRuntime {
  fetch: typeof fetch;
  /** Registers a promise with the current request so the isolate outlives it. Returns false outside a request. */
  waitUntil: (promise: Promise<unknown>) => boolean;
  setTimeout: (fn: () => void, ms: number) => unknown;
  now: () => number;
  warn: (line: string) => void;
}

export const FLUSH_DELAY_MS = 250;
export const MAX_BATCH = 200;
export const MAX_BUFFER = 1000;
export const EXPORT_TIMEOUT_MS = 5000;
export const MAX_ATTRIBUTES = 64;
export const MAX_STRING = 8192;
const WARN_EVERY_MS = 60_000;

const SEVERITY: Record<OtlpLevel, { number: number; text: string }> = {
  debug: { number: 5, text: 'DEBUG' },
  info: { number: 9, text: 'INFO' },
  warn: { number: 13, text: 'WARN' },
  error: { number: 17, text: 'ERROR' },
};

/** Parses the W3C-baggage-style `k=v,k2=v2` (values URL-encoded) used by OTEL_EXPORTER_OTLP_HEADERS
 *  and OTEL_RESOURCE_ATTRIBUTES. Malformed pairs are skipped, never thrown. */
export function parseKeyValueList(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const pair of raw.split(',')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim();
    let value = pair.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* not URL-encoded — keep raw */
    }
    if (key) out[key] = value;
  }
  return out;
}

/** Builds the exporter config from env, or null when no endpoint is set (exporter off). */
export function readOtlpConfig(
  env: Record<string, string | undefined>,
  release: string | null,
): OtlpConfig | null {
  const logsUrl = env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim();
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  const url = logsUrl || (base ? `${base.replace(/\/+$/, '')}/v1/logs` : '');
  if (!url || !/^https?:\/\//.test(url)) return null;
  const resource: Record<string, string> = {
    'service.name': env.OTEL_SERVICE_NAME?.trim() || 'bellemaretours-web',
    'deployment.environment': env.NODE_ENV || 'production',
    ...parseKeyValueList(env.OTEL_RESOURCE_ATTRIBUTES),
  };
  if (release && !resource['service.version']) resource['service.version'] = release;
  return { url, headers: parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS), resource };
}

type AnyValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number };

function clip(value: string): string {
  return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[truncated]` : value;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return '[unserializable]';
  }
}

export function toAnyValue(value: unknown): AnyValue {
  if (typeof value === 'string') return { stringValue: clip(value) };
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) && Number.isSafeInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: Number.isFinite(value) ? value : 0 };
  }
  if (typeof value === 'bigint') return { intValue: value.toString() };
  if (value instanceof Date) return { stringValue: value.toISOString() };
  return { stringValue: clip(safeJson(value)) };
}

/** Flattens properties into OTLP attributes. Errors expand to `<key>.name/.message/.stack`; nested
 *  plain objects flatten one level (`a.b`); anything deeper is JSON-stringified. Capped in count. */
export function toAttributes(
  properties: Record<string, unknown>,
): { key: string; value: AnyValue }[] {
  const out: { key: string; value: AnyValue }[] = [];
  const add = (key: string, value: unknown) => {
    if (value === undefined || value === null || out.length >= MAX_ATTRIBUTES) return;
    out.push({ key, value: toAnyValue(value) });
  };
  for (const [key, value] of Object.entries(properties)) {
    if (value instanceof Error) {
      add(`${key}.name`, value.name);
      add(`${key}.message`, value.message);
      add(`${key}.stack`, value.stack);
    } else if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !(value instanceof Date) &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>)) {
        add(`${key}.${inner}`, innerValue);
      }
    } else {
      add(key, value);
    }
  }
  return out;
}

export function buildOtlpPayload(config: OtlpConfig, records: OtlpInputRecord[]): unknown {
  const byScope = new Map<string, unknown[]>();
  for (const record of records) {
    const severity = SEVERITY[record.level] ?? SEVERITY.info;
    const ts = `${Math.max(0, Math.floor(record.timestamp))}000000`;
    const list = byScope.get(record.category) ?? [];
    list.push({
      timeUnixNano: ts,
      observedTimeUnixNano: ts,
      severityNumber: severity.number,
      severityText: severity.text,
      body: { stringValue: record.event },
      attributes: [
        { key: 'event', value: { stringValue: record.event } },
        ...toAttributes(record.properties),
      ],
    });
    byScope.set(record.category, list);
  }
  return {
    resourceLogs: [
      {
        resource: { attributes: toAttributes(config.resource) },
        scopeLogs: [...byScope.entries()].map(([name, logRecords]) => ({
          scope: { name },
          logRecords,
        })),
      },
    ],
  };
}

export interface OtlpExporter {
  push(record: OtlpInputRecord): void;
  /** Sends everything buffered now. Never rejects. */
  flush(): Promise<void>;
  /** Records dropped on buffer overflow since start (diagnostics/tests). */
  readonly dropped: number;
}

export function createOtlpExporter(config: OtlpConfig, runtime: OtlpRuntime): OtlpExporter {
  let buffer: OtlpInputRecord[] = [];
  let scheduled = false;
  let dropped = 0;
  let lastWarn = -Infinity;

  const warn = (msg: string) => {
    const now = runtime.now();
    if (now - lastWarn < WARN_EVERY_MS) return;
    lastWarn = now;
    try {
      runtime.warn(
        JSON.stringify({
          level: 'warn',
          event: 'otlp_export_failed',
          time: new Date(now).toISOString(),
          msg,
        }),
      );
    } catch {
      /* never throw from logging */
    }
  };

  const send = async (batch: OtlpInputRecord[]): Promise<void> => {
    let timer: unknown;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      if (controller) timer = runtime.setTimeout(() => controller.abort(), EXPORT_TIMEOUT_MS);
      const res = await runtime.fetch(config.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...config.headers },
        body: JSON.stringify(buildOtlpPayload(config, batch)),
        signal: controller?.signal,
      });
      if (!res.ok) warn(`OTLP endpoint answered ${res.status}`);
      // Drain the body so the connection can be reused; ignore its content.
      await res.text().catch(() => undefined);
    } catch (error) {
      warn(error instanceof Error ? `${error.name}: ${error.message}` : 'OTLP export failed');
    } finally {
      if (timer !== undefined) clearTimeout(timer as ReturnType<typeof setTimeout>);
    }
  };

  const flush = async (): Promise<void> => {
    scheduled = false;
    while (buffer.length > 0) {
      const batch = buffer.slice(0, MAX_BATCH);
      buffer = buffer.slice(MAX_BATCH);
      await send(batch);
    }
  };

  const schedule = (delay: number) => {
    if (scheduled) return;
    scheduled = true;
    const done = new Promise<void>((resolve) => {
      runtime.setTimeout(() => {
        flush().then(resolve, resolve);
      }, delay);
    });
    try {
      runtime.waitUntil(done);
    } catch {
      /* outside a request — the timer still fires where the runtime allows it */
    }
  };

  return {
    push(record) {
      try {
        buffer.push(record);
        if (buffer.length > MAX_BUFFER) {
          const over = buffer.length - MAX_BUFFER;
          buffer = buffer.slice(over);
          dropped += over;
        }
        schedule(buffer.length >= MAX_BATCH ? 0 : FLUSH_DELAY_MS);
      } catch {
        /* never throw from logging */
      }
    },
    flush: () => flush().catch(() => undefined),
    get dropped() {
      return dropped;
    },
  };
}
