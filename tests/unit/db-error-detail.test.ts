import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * An unrecognised Postgres error becomes a generic `ProviderError('Database error')` — the right thing
 * to tell a CUSTOMER, but until now it was also everything error_logs and Grafana got. Production,
 * 2–3 Dec 2026: three cron steps failed with nothing but "Database error", and nobody could say why.
 *
 * The real Postgres message + the function that raised it now ride along as the error's `cause`:
 * server-side only (logs, error_logs, the Grafana triage), never in a response body.
 */

const { record } = vi.hoisted(() => ({ record: vi.fn(async () => {}) }));
vi.mock('@/lib/error-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/error-log')>()),
  recordError: record,
}));

const { callRpc } = await import('@/lib/services/rpc');
const { ProviderError } = await import('@/lib/services/errors');
const { describeThrown } = await import('@/lib/error-log');
const { apiHandler } = await import('@/lib/http/handler');

const PG_MESSAGE = 'canceling statement due to statement timeout';

function failingCtx(message: string) {
  return {
    db: {
      rpc: async () => {
        throw new Error(message);
      },
    },
  } as unknown as Parameters<typeof callRpc>[0];
}

beforeEach(() => record.mockClear());

describe('an unmapped database error', () => {
  it('still tells the caller only "Database error", but carries the real cause and function', async () => {
    const error = await callRpc(failingCtx(PG_MESSAGE), 'api_apply_funded_pickups', {}).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toBe('Database error');
    expect(String((error as Error).cause)).toBe(`api_apply_funded_pickups: ${PG_MESSAGE}`);
  });

  it('is described WITH its cause for error_logs and the log line', async () => {
    const error = await callRpc(failingCtx(PG_MESSAGE), 'api_x', {}).catch((e: unknown) => e);
    expect(describeThrown(error).message).toBe(`Database error (cause: api_x: ${PG_MESSAGE})`);
  });

  it('records the cause in error_logs but never sends it to the client', async () => {
    const handler = apiHandler(async () => {
      await callRpc(failingCtx(PG_MESSAGE), 'api_secret_internal_fn', {});
      return new Response(null);
    });
    const res = await handler(new Request('https://example.test/api/v1/thing'));

    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain(PG_MESSAGE);
    expect(body).not.toContain('api_secret_internal_fn');

    expect(record).toHaveBeenCalledTimes(1);
    const [row] = record.mock.calls[0] as unknown as [{ message: string }];
    expect(row.message).toContain(PG_MESSAGE);
    expect(row.message).toContain('api_secret_internal_fn');
  });
});

describe('describeThrown', () => {
  it('leaves an error without a cause unchanged', () => {
    expect(describeThrown(new Error('plain')).message).toBe('plain');
  });

  it('reads an Error cause by its message', () => {
    const e = new Error('outer', { cause: new Error('inner') });
    expect(describeThrown(e).message).toBe('outer (cause: inner)');
  });
});
