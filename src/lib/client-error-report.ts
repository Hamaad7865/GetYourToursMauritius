/**
 * Best-effort client-side error reporter. Sends a bounded, de-duplicated payload to
 * `/api/v1/client-errors`, which logs it server-side so browser crashes land in the same Cloudflare
 * log pipeline as server errors. Must NEVER throw — reporting an error can't be allowed to cause
 * another one — so every path is wrapped/swallowed.
 */
export interface ClientErrorReport {
  /** Where it came from, e.g. 'window.error' | 'unhandledrejection' | 'react.boundary'. */
  kind: string;
  message: string;
  stack?: string | undefined;
  source?: string | undefined;
  /** Next.js error boundary digest, when reporting from an error boundary. */
  digest?: string | undefined;
  /** What was actually thrown or rejected — see {@link describeThrown}. */
  thrownType?: string | undefined;
}

export interface ThrownDescription {
  message: string;
  stack: string | undefined;
  /** 'TypeError', 'Error from another frame or browser script', 'string', 'Event', 'undefined'… */
  type: string;
}

/** Built-in tag of a value ('Error', 'Event', 'Object'…). Reads the internal slot, so it still says
 *  'Error' for an error created in another frame, where `instanceof Error` is false. */
function tagOf(value: object): string {
  try {
    return Object.prototype.toString.call(value).slice(8, -1);
  } catch {
    return 'unreadable object'; // a Proxy whose traps throw
  }
}

/** `instanceof Error` that cannot throw (a Proxy's getPrototypeOf trap would). */
function isLocalError(value: object): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

/** String(value) that cannot throw (a null-prototype object or a hostile toString would). */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[unprintable value]';
  }
}

/** Read a string property without letting a throwing getter or Proxy escape. */
function stringProp(value: object, key: 'message' | 'name' | 'stack'): string | undefined {
  try {
    const v = (value as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Turn whatever was thrown or rejected into a reportable message, stack and type. Never throws.
 *
 * The case this exists for (error_logs, 2026-12-16 and -17): an iPhone Chrome visitor's page reported
 * an unhandled rejection whose whole text was "Error: Ma", with NO stack, so its origin could not be
 * traced. The listeners only read `.stack` from `instanceof Error`, and an error built in another
 * frame — or in a script the browser injects into the page — fails that test while still carrying a
 * stack. Here the stack is kept whenever the value has one, and `type` records what the value was, so
 * the next such report names its source.
 *
 * Messages stay as they were for grouping: a real Error reports `.message`; anything else reports
 * String(value), which is "Error: Ma" for an error from another frame.
 */
export function describeThrown(value: unknown): ThrownDescription {
  if (value === null || value === undefined) {
    return { message: safeString(value), stack: undefined, type: safeString(value) };
  }
  if (typeof value !== 'object' && typeof value !== 'function') {
    return { message: safeString(value), stack: undefined, type: typeof value };
  }
  const stack = stringProp(value, 'stack');
  const name = stringProp(value, 'name');
  if (isLocalError(value)) {
    return {
      message: stringProp(value, 'message') ?? safeString(value),
      stack,
      type: name || 'Error',
    };
  }
  const tag = tagOf(value);
  return {
    message: safeString(value),
    stack,
    type:
      tag === 'Error'
        ? `${name || 'Error'} from another frame or browser script`
        : stringProp(value, 'message') !== undefined
          ? 'error-like object'
          : tag,
  };
}

const MAX_REPORTS = 10; // per page load — stop a render loop from flooding the endpoint
let sent = 0;
const seen = new Set<string>();

export function reportClientError(report: ClientErrorReport): void {
  try {
    if (typeof window === 'undefined') return;
    if (sent >= MAX_REPORTS) return;

    const message = String(report.message ?? 'Unknown error').slice(0, 500);
    const key = `${report.kind}:${message}`;
    if (seen.has(key)) return; // de-dupe identical errors within a session
    seen.add(key);
    sent += 1;

    const body = JSON.stringify({
      kind: String(report.kind).slice(0, 40),
      message,
      stack: report.stack ? String(report.stack).slice(0, 4000) : undefined,
      source: report.source ? String(report.source).slice(0, 300) : undefined,
      digest: report.digest ? String(report.digest).slice(0, 100) : undefined,
      thrownType: report.thrownType ? String(report.thrownType).slice(0, 80) : undefined,
      url: window.location.href.slice(0, 500),
      ua: navigator.userAgent.slice(0, 300),
    });

    void fetch('/api/v1/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true, // still sends if the page is navigating away / unloading
    }).catch(() => {
      /* swallow — reporting is best-effort */
    });
  } catch {
    /* never let the reporter itself throw */
  }
}
