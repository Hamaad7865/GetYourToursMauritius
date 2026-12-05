# Structured logging → OpenTelemetry → Grafana Cloud

Date: 2026-11-20 · Status: approved by owner ("Approve A"), implemented same day.

## Goal

Serilog-grade structured logging for the whole app, exported over OpenTelemetry to Grafana Cloud, so
every request, booking, hold, payment, email and cron tick is searchable after the fact — not only
through a live `wrangler tail`.

## Constraints that shaped it

- The web app runs on **Cloudflare Pages** (next-on-pages, edge runtime). Cloudflare's native OTel
  export ("Observability → Destinations") is documented for **Workers** only; Pages keeps no logs. So
  the app must push OTLP itself. No host exists for an OTel Collector → OTLP goes straight to Grafana
  Cloud's OTLP gateway.
- **Pino/winston** rely on Node streams and are a poor fit on the edge. **LogTape** is the edge-native
  Serilog equivalent: zero dependencies, categories (≈ `SourceContext`), structured properties, sinks,
  and implicit contexts (≈ `LogContext.PushProperty`).
- `instrumentation.ts` imports `log.ts` and is inlined into every edge function; a chunked dependency
  there aborts the edge bundle ("duplicated identifier", landmines.md). Hence a hand-written,
  zero-import OTLP/JSON exporter instead of the OpenTelemetry SDK or `@logtape/otel` (rejected option B).
  Moving Pages → Workers to get native export (option C) was out of scope.

## Design

| Unit                  | Role                                                                                                                                                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/log.ts`      | Façade, unchanged call shape `log.info(event, fields)`. Adds `getLog(...category)` (→ `bmt.<category>`), `withLogContext(props, fn)`, `flushLogs()`. Configures LogTape once, lazily; any config failure falls back to plain console lines.                                                               |
| console sink          | Same one-JSON-line-per-event shape as before (`{level,event,time,category?,...fields}`), all levels.                                                                                                                                                                                                      |
| `src/lib/log-otlp.ts` | Zero imports. Reads standard `OTEL_EXPORTER_OTLP_ENDPOINT` / `_LOGS_ENDPOINT` / `_HEADERS` / `OTEL_SERVICE_NAME` / `OTEL_RESOURCE_ATTRIBUTES`. Buffers records per isolate, flushes 250 ms after the first (or at 200), POSTs OTLP/JSON with a 5 s timeout, registered via the request's `ctx.waitUntil`. |
| `apiHandler`          | Wraps each handler in `withLogContext({ requestId, route, method })`.                                                                                                                                                                                                                                     |
| cron Worker           | Native Cloudflare OTel destination (`workers/cron/wrangler.toml`, commented until the owner creates it).                                                                                                                                                                                                  |

The exporter also strips personal-data keys (`ip`, `email`, `customerEmail`, `phone`, tokens, …) before
export, tolerates quoted env pastes, and debounces flushes (250 ms quiet, 2 s max wait) to ~1 POST per
request. `payment_event_applied` carries the resulting `bookingStatus`; an oversell to `refund_pending`
also logs `payment_oversold_refund_pending`.

Invariants: logging never throws, never awaits on the request path, never sends guest PII, secrets or
request bodies; the exporter is off unless the endpoint is set (local dev, tests); `error_logs` and
`recordError()` are untouched and stay the owner's one-query crash view; the OTLP token is server-only.

## Coverage

- All server-side raw `console.*` calls converted to named events (browser-only components and the
  `error-log.ts` leaf intentionally keep `console`).
- New events: `hold_created`, `booking_created`, `booking_cancelled`, `booking_released`,
  `booking_rescheduled`, `payment_event_applied`, `payment_event_unmatched`, `notification_sent`,
  `notifications_drained`, `maintenance_tick` (per-step results + ms).

## Verification

Unit tests: exporter (payload shape, batching, overflow, failure handling, import-free leaf), façade
(console shape, categories, context across awaits), and end-to-end (env set → one OTLP POST with scope,
context and auth header; unset → no fetch). Edge-bundle safety is only provable by CI's _Edge bundle_
step.

## Owner setup

`docs/handbook/operations.md` → "Logs in Grafana".
