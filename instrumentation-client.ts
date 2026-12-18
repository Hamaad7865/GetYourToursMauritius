import { describeThrown, reportClientError } from '@/lib/client-error-report';
import { CHUNK_RELOAD_FLAG, reloadOnceForStaleChunks } from '@/lib/stale-chunk-reload';

/**
 * Client instrumentation — runs once in the browser at startup (before hydration). Captures the two
 * classes of crash that React error boundaries DON'T see: uncaught runtime errors (event handlers,
 * timers, scripts) and unhandled promise rejections. React render errors are reported separately from
 * the error boundaries (app/global-error.tsx, app/(site)/error.tsx).
 */
// A successful load means the chunks we hold match the HTML we hold: clear the guard so a LATER
// deploy during this same session can still trigger its own single reload.
window.addEventListener('load', () => {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_FLAG);
  } catch {
    /* storage disabled — nothing to clear */
  }
});

window.addEventListener('error', (event) => {
  // event.error is absent for a cross-origin "Script error." — only describe a value that exists.
  const thrown = event.error != null ? describeThrown(event.error) : null;
  reportClientError({
    kind: 'window.error',
    message: event.message || 'Uncaught error',
    stack: thrown?.stack,
    // Line and column point at the failing statement even when there is no stack.
    source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    thrownType: thrown?.type,
  });
  // Report FIRST, then recover: the reload discards this page, and the report is already on its way.
  reloadOnceForStaleChunks(event.message || '', event.error);
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  // Keeps the stack of an error from another frame or a browser-injected script too, and names what
  // the reason was — an "Error: Ma" with no stack (Dec 2026) could not be traced without both.
  const { message, stack, type } = describeThrown(reason);
  reportClientError({
    kind: 'unhandledrejection',
    message,
    stack,
    thrownType: type,
  });
  // A failed `import()` rejects rather than throwing, so the stale-chunk case lands here as often as
  // it lands on window.error.
  reloadOnceForStaleChunks(message, reason);
});
