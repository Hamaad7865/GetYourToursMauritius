import type { PaginationMeta } from '@/lib/validation/common';
import { isServiceError } from '@/lib/services/errors';
import { log } from '@/lib/log';
import { triageError } from '@/lib/error-triage';
import { describeThrown } from '@/lib/error-log';

export interface SuccessBody<T> {
  ok: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ErrorBody {
  ok: false;
  error: { code: string; message: string; details?: unknown };
}

const JSON_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
};

export function jsonOk<T>(
  data: T,
  opts: { status?: number; meta?: PaginationMeta; headers?: Record<string, string> } = {},
): Response {
  const body: SuccessBody<T> = { ok: true, data };
  if (opts.meta) body.meta = opts.meta;
  return new Response(JSON.stringify(body), {
    status: opts.status ?? 200,
    headers: { ...JSON_HEADERS, ...(opts.headers ?? {}) },
  });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  headers?: Record<string, string>,
): Response {
  const body: ErrorBody = { ok: false, error: { code, message } };
  if (details !== undefined) body.error.details = details;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...(headers ?? {}) },
  });
}

/** Generic, non-revealing message for a 5xx service error code. */
function genericServerMessage(code: string): string {
  switch (code) {
    case 'config_error':
      return 'The service is temporarily unavailable';
    case 'provider_error':
      return 'An upstream service is unavailable';
    case 'not_implemented':
      return 'This operation is not available yet';
    default:
      return 'Something went wrong';
  }
}

/**
 * Maps any thrown value to a consistent error response. 4xx ServiceErrors keep their message.
 * `correlationId` (the apiHandler's request id) ties the error log + client-facing id to the request
 * log line; when absent a fresh id is generated so the function is safe to call standalone.
 */
export function errorToResponse(
  error: unknown,
  headers?: Record<string, string>,
  correlationId?: string,
  request?: { route?: string; method?: string },
): Response {
  // The error line is the Grafana twin of the `error_logs` row: it carries the same record (source,
  // route, method, status, name, stack) plus the triage — risk, impact, cause, fix — so the Errors
  // panel answers "how bad, and what do I do?". It runs in apiHandler's catch, OUTSIDE
  // withLogContext, so route/method are passed in rather than inherited.
  const where = { source: 'api' as const, route: request?.route, method: request?.method };
  if (isServiceError(error)) {
    // Client errors (4xx) are safe to surface verbatim — they describe the caller's mistake.
    if (error.status < 500) {
      return jsonError(error.status, error.code, error.message, error.details, headers);
    }
    // Server errors (5xx) may carry internal detail (e.g. WHICH env var is missing, upstream
    // specifics). Log the real message with a correlation id; return only a generic message + id.
    const errorId = correlationId ?? crypto.randomUUID();
    // WITH the server-side cause (the raw DB message behind "Database error") — the log line, never
    // the response body below, which only ever carries genericServerMessage.
    const { message: detail } = describeThrown(error);
    log.error('service_error', {
      errorId,
      requestId: errorId,
      ...where,
      status: error.status,
      code: error.code,
      errorName: error.name,
      message: detail,
      stack: error.stack,
      ...triageError({
        ...where,
        event: 'service_error',
        code: error.code,
        message: detail,
        errorName: error.name,
      }),
    });
    return jsonError(
      error.status,
      error.code,
      genericServerMessage(error.code),
      { errorId },
      headers,
    );
  }
  // Unhandled error: emit a single structured line (parseable by Cloudflare Logpush / any log sink)
  // with a correlation id, and return that id to the client so a report can be traced — but never the
  // raw error text.
  const errorId = correlationId ?? crypto.randomUUID();
  const { errorName, message } = describeThrown(error);
  log.error('unhandled_api_error', {
    errorId,
    requestId: errorId,
    ...where,
    status: 500,
    name: errorName,
    errorName,
    message,
    stack: error instanceof Error ? error.stack : undefined,
    ...triageError({ ...where, event: 'unhandled_api_error', message, errorName }),
  });
  return jsonError(500, 'internal_error', 'Something went wrong', { errorId }, headers);
}
