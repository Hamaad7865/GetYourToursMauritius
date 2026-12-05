/**
 * Structured logging — the app's Serilog. Engine: LogTape (zero-dependency, edge-safe structured
 * logger with categories, sinks and contexts). Two sinks:
 *   1. console — ONE JSON line per event (`{level,event,time,category,...fields}`), exactly the shape
 *      this module has always emitted, so `wrangler pages deployment tail` and greps keep working.
 *   2. OTLP — every record at info+ is shipped to Grafana Cloud via OpenTelemetry (`./log-otlp`), only
 *      when OTEL_EXPORTER_OTLP_ENDPOINT is set. Delivery is async, batched and bounded; it can never
 *      throw into or slow down a request.
 *
 * Usage:
 *   log.info('request', { requestId, status })            // category "bmt"
 *   const plog = getLog('payments'); plog.warn(...)        // category "bmt.payments"
 *   withLogContext({ requestId }, () => handler())         // every line inside carries requestId
 *
 * Convention: a STABLE `event` string per call site (`event:"booking_created"`), variable data in
 * fields. NEVER log secrets, tokens, full card numbers (PAN), passwords, raw request bodies, or guest
 * personal data (email, phone, names, addresses) — these lines leave our infrastructure for Grafana.
 *
 * Import-graph constraint: `instrumentation.ts` imports this module, so it may import ONLY
 * `@logtape/logtape` and zero-import leaves (see landmines.md → "duplicated identifier").
 */
import {
  configureSync,
  getLogger,
  withContext,
  withFilter,
  type LogRecord,
  type Logger,
  type Sink,
} from '@logtape/logtape';
import { createOtlpExporter, readOtlpConfig, type OtlpExporter, type OtlpLevel } from './log-otlp';
import { RELEASE_SHA } from './config/release-metadata.generated';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

const ROOT = 'bmt';
const REQUEST_CONTEXT = Symbol.for('__cloudflare-request-context__');

/** Errors don't JSON-serialise usefully (they become `{}`), so expand them to plain fields. */
function normalise(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    out[key] =
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack }
        : value;
  }
  return out;
}

function toLevel(level: LogRecord['level']): LogLevel {
  switch (level) {
    case 'trace':
    case 'debug':
      return 'debug';
    case 'info':
      return 'info';
    case 'warning':
      return 'warn';
    default:
      return 'error';
  }
}

/** The event name is carried as the record's raw message (we never use message templates). */
function eventOf(record: LogRecord): string {
  return typeof record.rawMessage === 'string'
    ? record.rawMessage
    : String(record.message[0] ?? '');
}

function categoryOf(record: LogRecord): string {
  return record.category.join('.');
}

/** Console sink: one JSON line per event, severity-routed so log sinks can filter. */
const consoleSink: Sink = (record) => {
  const level = toLevel(record.level);
  const category = categoryOf(record);
  const base = {
    level,
    event: eventOf(record),
    time: new Date(record.timestamp).toISOString(),
    ...(category !== ROOT ? { category } : {}),
  };
  let line: string;
  try {
    line = JSON.stringify({ ...base, ...normalise(record.properties) });
  } catch {
    // A field had a circular ref or otherwise wouldn't serialise — never let logging throw.
    line = JSON.stringify({ ...base, msg: 'unserializable log fields' });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

/** Registers a promise with the live Cloudflare request (next-on-pages exposes the request context,
 *  ALS-backed, on this global symbol — the same one its own `getRequestContext()` reads). */
function waitUntil(promise: Promise<unknown>): boolean {
  try {
    const ctx = (
      globalThis as Record<symbol, { ctx?: { waitUntil?: (p: Promise<unknown>) => void } }>
    )[REQUEST_CONTEXT]?.ctx;
    if (typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(promise);
      return true;
    }
  } catch {
    /* no request in scope (build, tests, module top level) */
  }
  return false;
}

let exporter: OtlpExporter | null = null;

function otlpSink(target: OtlpExporter): Sink {
  return (record) => {
    target.push({
      timestamp: record.timestamp,
      level: toLevel(record.level) as OtlpLevel,
      category: categoryOf(record),
      event: eventOf(record),
      properties: record.properties,
    });
  };
}

type AlsCtor = new () => { getStore(): unknown; run<R>(store: unknown, fn: () => R): R };

/** The edge runtime (next dev's sandbox and next-on-pages on Cloudflare) exposes AsyncLocalStorage
 *  as a global. Plain Node (vitest, scripts) doesn't — reach it via getBuiltinModule rather than a
 *  static `node:async_hooks` import, which would enter instrumentation.ts's bundle graph. */
function resolveAsyncLocalStorage(): AlsCtor | undefined {
  const fromGlobal = (globalThis as { AsyncLocalStorage?: AlsCtor }).AsyncLocalStorage;
  if (fromGlobal) return fromGlobal;
  try {
    const proc = globalThis.process as
      | { getBuiltinModule?: (id: string) => { AsyncLocalStorage?: AlsCtor } | undefined }
      | undefined;
    return proc?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
  } catch {
    return undefined;
  }
}

/**
 * Runs LogTape's configure with a no-op `process.on` in place when the runtime has none.
 *
 * configureSync registers an exit hook: `process.on('exit', …)` when that exists, otherwise
 * `globalThis.addEventListener('pagehide', …)`. next-on-pages gives `process` no `.on`, and hands each
 * route a Proxy as its `globalThis` — so LogTape calls the native addEventListener with the Proxy as
 * `this`, workerd throws "Illegal invocation", and configure aborts (every OTLP export silently lost).
 * A Worker never exits or hides a page, so the hook is meaningless there: lend a no-op `on` for the
 * synchronous configure call only, then take it away again.
 */
function withExitHookShim<T>(fn: () => T): T {
  const proc = (globalThis as unknown as { process?: Record<string, unknown> }).process;
  if (!proc || typeof proc.on === 'function') return fn();
  proc.on = () => proc;
  try {
    return fn();
  } finally {
    delete proc.on;
  }
}

const LOGTAPE_ROOT = Symbol.for('logtape.rootLogger');

/**
 * Makes LogTape's root-logger lookup survive next-on-pages' route-isolation Proxy.
 *
 * LogTape finds its logger tree with `Symbol.for('logtape.rootLogger') in globalThis`, then stores a
 * new root with `globalThis[sym] = root` when that is false. The route Proxy has a `set` trap (writes
 * land in the route's private map) but no `has` trap (`in` answers from the REAL global) — so `in` was
 * false forever, every getLogger() built a fresh root, and the configured sinks (console + Grafana)
 * were thrown away: logging went completely silent. Planting the key, value undefined, on the real
 * global makes `in` true; reads and writes still go through the route's map, so routes stay isolated.
 * `scope.globalThis` reaches the real global through the Proxy (it is not in the route's map).
 */
export function plantLogTapeRootSlot(scope: object = globalThis): void {
  try {
    const real = ((scope as { globalThis?: object }).globalThis ?? scope) as Record<
      symbol,
      unknown
    >;
    if (!(LOGTAPE_ROOT in real)) real[LOGTAPE_ROOT] = undefined;
  } catch {
    /* never throw from logging setup */
  }
}

/**
 * Logging state lives on a GLOBAL, not in module scope. Webpack gives every edge function TWO copies
 * of this module — one concatenated into the inlined `instrumentation.ts`, one in the route's chunk —
 * while LogTape keeps ONE logger tree per isolate (on its own global symbol). With module-scoped state
 * the second copy would re-run configure, resetting the shared tree (and its context storage) under
 * an in-flight request. One global ⇒ configure once per isolate, one shared exporter.
 */
const STATE = Symbol.for('bmt.log.state');
type LogState = { ok: boolean; exporter: OtlpExporter | null };

function ensureConfigured(): boolean {
  const g = globalThis as Record<symbol, LogState | undefined>;
  const existing = g[STATE];
  if (existing) {
    exporter = existing.exporter;
    return existing.ok;
  }
  const state: LogState = { ok: false, exporter: null };
  g[STATE] = state;
  try {
    const config = readOtlpConfig(
      typeof process !== 'undefined' ? (process.env as Record<string, string | undefined>) : {},
      RELEASE_SHA,
    );
    exporter = state.exporter = config
      ? createOtlpExporter(config, {
          fetch: (...args) => fetch(...args),
          waitUntil,
          setTimeout: (fn, ms) => setTimeout(fn, ms),
          clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
          now: () => Date.now(),
          warn: (line) => console.warn(line),
        })
      : null;
    const AsyncLocalStorageCtor = resolveAsyncLocalStorage();
    plantLogTapeRootSlot();
    withExitHookShim(() =>
      configureSync({
        reset: true,
        // Debug lines stay on the console; only info+ leaves for Grafana. (A per-sink filter, because
        // LogTape rejects a second logger entry for the same category — that would throw here and drop
        // us to the console-only fallback.)
        sinks: exporter
          ? { console: consoleSink, otlp: withFilter(otlpSink(exporter), 'info') }
          : { console: consoleSink },
        loggers: [
          {
            category: [ROOT],
            lowestLevel: 'debug',
            sinks: exporter ? ['console', 'otlp'] : ['console'],
          },
          // LogTape's own meta logger: surface its warnings, never spam.
          { category: ['logtape', 'meta'], lowestLevel: 'warning', sinks: ['console'] },
        ],
        ...(AsyncLocalStorageCtor
          ? {
              contextLocalStorage: new AsyncLocalStorageCtor() as never,
            }
          : {}),
      } as never),
    );
    state.ok = true;
    return true;
  } catch (error) {
    // state.ok stays false: every later call takes the plain-console fallback instead of logging
    // into an unconfigured LogTape (which would silently drop the line).
    try {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'logger_config_failed',
          time: new Date().toISOString(),
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    } catch {
      /* nothing left to try */
    }
    return false;
  }
}

export interface AppLogger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

/** Last-resort emitter for when LogTape itself could not be configured. */
function fallback(level: LogLevel, event: string, fields: LogFields): void {
  try {
    const line = JSON.stringify({
      level,
      event,
      time: new Date().toISOString(),
      ...normalise(fields),
    });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  } catch {
    /* never throw from logging */
  }
}

function makeLogger(category: readonly string[]): AppLogger {
  let logger: Logger | null = null;
  const emit = (level: LogLevel, event: string, fields: LogFields = {}) => {
    try {
      if (!ensureConfigured()) return fallback(level, event, fields);
      logger ??= getLogger([...category]);
      // Event names are plain strings; braces would be read as LogTape template placeholders.
      const message = event.replace(/[{}]/g, '');
      const props = fields;
      if (level === 'debug') logger.debug(message, props);
      else if (level === 'info') logger.info(message, props);
      else if (level === 'warn') logger.warn(message, props);
      else logger.error(message, props);
    } catch {
      fallback(level, event, fields);
    }
  };
  return {
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}

/** The root application logger (category `bmt`). */
export const log: AppLogger = makeLogger([ROOT]);

/** A logger for one area of the app, e.g. `getLog('payments')` → category `bmt.payments`. Categories
 *  become the OTLP instrumentation scope, so Grafana can filter by area. */
export function getLog(...category: string[]): AppLogger {
  return makeLogger([ROOT, ...category]);
}

/**
 * Runs `fn` with `properties` attached to EVERY log line emitted inside it — including in awaited
 * calls — like Serilog's `LogContext.PushProperty`. Falls back to just running `fn` if the runtime has
 * no AsyncLocalStorage.
 */
export function withLogContext<T>(properties: LogFields, fn: () => T): T {
  if (!ensureConfigured()) return fn();
  return withContext(properties, fn);
}

/** Sends buffered OTLP records now. Normally unnecessary (flushes are scheduled automatically); for
 *  the cron/maintenance path and tests. Never rejects. */
export function flushLogs(): Promise<void> {
  return exporter ? exporter.flush() : Promise.resolve();
}

/** A short correlation id — ties a client-facing error id, the request log line, and the error log
 *  line together so a user-reported `x-request-id` can be traced to exactly what failed. */
export function newCorrelationId(): string {
  return crypto.randomUUID();
}
