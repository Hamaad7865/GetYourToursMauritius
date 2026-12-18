import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { describeThrown } from '@/lib/client-error-report';

describe('describeThrown', () => {
  it('reports an Error from this page as before: its message, its stack, its name', () => {
    const err = new TypeError('x is undefined');
    const d = describeThrown(err);
    expect(d.message).toBe('x is undefined');
    expect(d.stack).toBe(err.stack);
    expect(d.type).toBe('TypeError');
  });

  it('keeps the stack of an Error built in another realm (an iframe, a browser-injected script)', () => {
    // The Dec 2026 "Error: Ma" case: `instanceof Error` is false across realms, so the old listener
    // reported String(reason) and dropped a stack the value actually carried.
    const foreign = runInNewContext('new Error("Ma")') as unknown;
    expect(foreign instanceof Error).toBe(false);
    const d = describeThrown(foreign);
    expect(d.message).toBe('Error: Ma'); // unchanged, so existing reports still group together
    expect(d.stack).toContain('Ma');
    expect(d.type).toBe('Error from another frame or browser script');
  });

  it('names the type of a non-error rejection', () => {
    expect(describeThrown('Error: Ma')).toEqual({
      message: 'Error: Ma',
      stack: undefined,
      type: 'string',
    });
    expect(describeThrown(undefined)).toEqual({
      message: 'undefined',
      stack: undefined,
      type: 'undefined',
    });
    expect(describeThrown(null).type).toBe('null');
    expect(describeThrown(42).type).toBe('number');
    expect(describeThrown({ status: 500 }).type).toBe('Object');
  });

  it('tells a plain object with a message apart from a real error', () => {
    const d = describeThrown({ message: 'Maps failed', code: 7 });
    expect(d.type).toBe('error-like object');
    expect(d.message).toBe('[object Object]');
  });

  it('never throws, even on values that cannot be printed or read', () => {
    const noProto = Object.create(null) as object;
    expect(describeThrown(noProto).message).toBe('[unprintable value]');

    const trap = () => {
      throw new Error('trap');
    };
    const hostile = new Proxy({}, { get: trap, getPrototypeOf: trap });
    expect(() => describeThrown(hostile)).not.toThrow();
    expect(describeThrown(hostile).type).toBe('unreadable object');
  });
});
