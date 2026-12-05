import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLog, log, withLogContext } from '@/lib/log';

function lines(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown>[] {
  return spy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
}

describe('log (LogTape façade)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the one-JSON-line-per-event console shape', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    log.info('request', { status: 200, skipped: undefined });
    const [line] = lines(out);
    expect(line).toMatchObject({ level: 'info', event: 'request', status: 200 });
    expect(typeof line!.time).toBe('string');
    expect(line).not.toHaveProperty('skipped');
    expect(line).not.toHaveProperty('category');
  });

  it('routes warn/error to the matching console streams and expands Errors', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    log.warn('slow', { ms: 9 });
    log.error('boom', { err: new Error('bad') });
    expect(lines(warn)[0]).toMatchObject({ level: 'warn', event: 'slow' });
    expect(lines(error)[0]).toMatchObject({
      level: 'error',
      event: 'boom',
      err: { name: 'Error', message: 'bad' },
    });
  });

  it('tags child loggers with their category', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    getLog('payments').info('payment_settled', { bookingRef: 'B1' });
    expect(lines(out)[0]).toMatchObject({ category: 'bmt.payments', event: 'payment_settled' });
  });

  it('attaches context properties to every line inside withLogContext, across awaits', async () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    await withLogContext({ requestId: 'r-1' }, async () => {
      log.info('a');
      await Promise.resolve();
      getLog('x').info('b');
    });
    log.info('c');
    const [a, b, c] = lines(out);
    expect(a).toMatchObject({ event: 'a', requestId: 'r-1' });
    expect(b).toMatchObject({ event: 'b', requestId: 'r-1' });
    expect(c).not.toHaveProperty('requestId');
  });

  it('never throws on unserialisable fields', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => log.info('weird', { circular })).not.toThrow();
    expect(lines(out)[0]).toMatchObject({ event: 'weird', msg: 'unserializable log fields' });
  });
});
