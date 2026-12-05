/**
 * Error triage — turns a raw failure into the answer the owner actually needs in Grafana: how bad is
 * it, what does the customer see, what probably caused it, what to do, and will it keep happening to
 * the next customers.
 *
 * Every server-side error line (`unhandled_api_error`, `service_error`, `request_error`,
 * `cron_step_failed`, `client_error`) spreads `triageError(...)` into its fields, so the Grafana
 * "Errors" table and the critical-error alert can read them straight off the log line.
 *
 * ── Rules of this catalogue ──────────────────────────────────────────────────────────────────────
 *  - **Deterministic, not guessed.** Every cause/fix below was written from a real failure mode of
 *    this codebase. An error nothing here recognises is reported as `triage: 'unclassified'` with an
 *    honest "investigate" — never a plausible-sounding invented diagnosis. When an unclassified error
 *    turns up in Grafana and gets diagnosed, add a rule here so the next one explains itself.
 *  - **Risk is about customers and money**, the same scale the cron verdict and CLAUDE.md use: the
 *    money path (book, hold, pay, settle) and the availability window are critical; admin-only and
 *    housekeeping failures are not.
 *  - Field names avoid `level` / `severity` on purpose: Loki derives `detected_level` from fields with
 *    those names, and a `severity: critical` attribute would knock error lines out of
 *    `detected_level="error"` queries. Hence `risk`.
 *
 * ── Why this module imports NOTHING ──────────────────────────────────────────────────────────────
 * It is reachable from `instrumentation.ts`, which Next inlines into EVERY edge function; a chunked
 * shared import aborts the next-on-pages build ("duplicated identifier"). Same rule as
 * `error-log.ts` and `log-otlp.ts`, and the same test enforces it.
 */

export type ErrorRisk = 'critical' | 'high' | 'medium' | 'low';

export interface TriageInput {
  source: 'api' | 'ssr' | 'browser' | 'cron';
  event: string;
  /** ServiceError code for a 5xx service error (`config_error`, `provider_error`, …). */
  code?: string;
  /** API path, SSR page path or — for browser errors — the page URL. */
  route?: string;
  /** Cron step name (as passed to the maintenance route's `log(step, err)`). */
  step?: string;
  message?: string;
  errorName?: string;
}

export interface ErrorTriage {
  /** How bad it is for customers / money. */
  risk: ErrorRisk;
  /** Which part of the business it touches. */
  area: string;
  /** What the customer (or owner) experiences. */
  impact: string;
  /** The most likely cause, or an honest "unknown". */
  cause: string;
  /** What to do about it. */
  fix: string;
  /** Will this keep happening to future customers if nobody acts? */
  futureRisk: string;
  /** Which catalogue rule matched — `unclassified` when none did. */
  triage: string;
}

const RANK: Record<ErrorRisk, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const atLeast = (a: ErrorRisk, b: ErrorRisk): ErrorRisk => (RANK[a] >= RANK[b] ? a : b);

// ── Area: what part of the site a route belongs to, and how much a failure there costs ─────────────

interface Area {
  area: string;
  risk: ErrorRisk;
  impact: string;
}

const AREAS: Array<{ test: RegExp; area: Area }> = [
  {
    // The money path: holds, checkout, booking creation, payment and its webhooks.
    test: /^\/(?:api\/v1\/)?(?:payments|webhooks\/payments|checkout|holds|bookings|cart)(?:\/|$|\?)/,
    area: {
      area: 'booking & payment',
      risk: 'critical',
      impact: 'A customer trying to book or pay could not finish — a lost or stuck sale.',
    },
  },
  {
    test: /^\/(?:api\/v1\/)?quotes?(?:\/|$|\?)/,
    area: {
      area: 'quotes',
      risk: 'high',
      impact: 'A customer could not open or pay a quote (quotes are about half of revenue).',
    },
  },
  {
    test: /^\/(?:api\/v1\/)?leads(?:\/|$|\?)/,
    area: {
      area: 'enquiries',
      risk: 'high',
      impact: 'A customer enquiry may not have reached you.',
    },
  },
  {
    test: /^\/(?:api\/v1\/)?admin(?:\/|$|\?)/,
    area: {
      area: 'back office',
      risk: 'medium',
      impact:
        'A back-office screen or action failed for staff. Customers are not affected directly.',
    },
  },
  {
    test: /^\/(?:api\/v1\/)?account(?:\/|$|\?)/,
    area: {
      area: 'customer account',
      risk: 'medium',
      impact: 'A signed-in customer could not see or change something in their account.',
    },
  },
  {
    test: /^\/(?:api\/v1\/)?(?:activities|categories|transfers|airport-transfers|attractions|destinations)(?:\/|$|\?)|^\/$/,
    area: {
      area: 'catalogue',
      risk: 'high',
      impact: 'A shopper could not load a tour, transfer or listing page — they may leave.',
    },
  },
  {
    test: /^\/api\/(?:planner|ai)(?:\/|$|\?)|^\/ai-road-trip-planner(?:\/|$|\?)/,
    area: {
      area: 'AI trip planner',
      risk: 'medium',
      impact:
        'A visitor using the AI trip planner / ZilAi saw a failure (missing photo, place or answer).',
    },
  },
];

const OTHER_AREA: Area = {
  area: 'site',
  risk: 'medium',
  impact: 'A page or feature failed for one visitor.',
};

/** Strips scheme/host (browser reports carry a full URL) and a /fr locale prefix. */
function pathOf(route: string | undefined): string {
  if (!route) return '';
  let path = route;
  const scheme = path.indexOf('://');
  if (scheme !== -1) {
    const slash = path.indexOf('/', scheme + 3);
    path = slash === -1 ? '/' : path.slice(slash);
  }
  return path.replace(/^\/fr(?=\/|$)/, '') || '/';
}

function areaOf(route: string | undefined): Area {
  const path = pathOf(route);
  if (!path) return OTHER_AREA;
  for (const { test, area } of AREAS) if (test.test(path)) return area;
  return OTHER_AREA;
}

// ── Cron steps: each sweep's real job, so a failure says what stops happening ──────────────────────

const CRON_STEPS: Record<string, Omit<ErrorTriage, 'cause' | 'triage'> & { cause?: string }> = {
  'payment reconcile sweep': {
    risk: 'critical',
    area: 'payments (background job)',
    impact:
      'Customers who paid but whose payment notice never arrived stay "payment pending" — no confirmation email — and the booking-expiry sweep is held back until this works.',
    fix: 'Usually Peach was briefly unreachable: it retries every 5 minutes, so one failure is fine. If it repeats for 15+ minutes, check the Peach secrets and Peach status, then /api/v1/health?deep=true.',
    futureRisk:
      'Yes while it keeps failing — every paid-but-unconfirmed booking waits. Self-heals once the step succeeds.',
  },
  'booking maintenance sweep': {
    risk: 'critical',
    area: 'bookings (background job)',
    impact:
      'Abandoned holds and unpaid bookings are not released, so seats can look sold out when they are free.',
    fix: 'Read the message: a database error points at run_booking_maintenance (a migration or grant). It retries every 5 minutes.',
    futureRisk: 'Yes — free seats stay blocked for new customers until it succeeds.',
  },
  'late capture sweep': {
    risk: 'critical',
    area: 'payments (background job)',
    impact:
      'Money captured on an already-expired booking or a tour-change payment may go unrecorded — a customer paid and we do not know it.',
    fix: 'Check the Peach connection and the message. After it recovers, the next run picks the payments up; if it failed for hours, check the Peach dashboard for captures with no confirmed booking.',
    futureRisk: 'Yes — any late payment in the meantime is invisible until this works.',
  },
  'availability materialize': {
    risk: 'critical',
    area: 'availability (background job)',
    impact:
      'New bookable dates stop being created. Nothing breaks today, but the calendar silently empties from the far end over the coming weeks.',
    fix: 'Read the message — usually a database error in materialize_availability (a migration or a bad option config). Treat a repeat as urgent.',
    futureRisk:
      'Yes, growing every day — far-ahead dates disappear for every customer until it is fixed.',
  },
  'pickup reminder sweep': {
    risk: 'high',
    area: 'guest messages (background job)',
    impact: 'Guests with no pickup address are not chased 48h/24h before departure.',
    fix: 'Check the email provider (Resend secrets / status) and the message. Chase any departure in the next 48h by hand.',
    futureRisk: 'Yes for upcoming trips — a guest nobody can collect.',
  },
  'funded pickup apply sweep': {
    risk: 'high',
    area: 'payments (background job)',
    impact: 'A late-pickup supplement we already took is not applied to the rescheduled booking.',
    fix: 'Read the message; check the affected booking in the back office.',
    futureRisk: 'Only bookings with a paid late-pickup supplement on a called-off departure.',
  },
  'checkout recovery sweep': {
    risk: 'low',
    area: 'marketing email (background job)',
    impact: 'The one "you left your checkout" reminder email is not sent.',
    fix: 'Check the email provider. No customer is blocked.',
    futureRisk: 'Lost recovery emails only — some sales not won back.',
  },
  'review invites sweep': {
    risk: 'low',
    area: 'reviews (background job)',
    impact: 'Post-trip review request emails are delayed.',
    fix: 'Check the email provider. Nothing customer-blocking.',
    futureRisk: 'Fewer reviews collected while it fails.',
  },
  'error log purge': {
    risk: 'low',
    area: 'housekeeping',
    impact: 'Old error records are not deleted yet. No customer impact.',
    fix: 'Nothing urgent; it retries every 5 minutes.',
    futureRisk: 'None.',
  },
  'checkout funnel purge': {
    risk: 'low',
    area: 'housekeeping',
    impact: 'Old checkout-funnel rows are not deleted yet. No customer impact.',
    fix: 'Nothing urgent; it retries every 5 minutes.',
    futureRisk: 'None.',
  },
  'anonymous user purge': {
    risk: 'low',
    area: 'housekeeping',
    impact: 'Unused anonymous accounts are not cleaned up yet. No customer impact.',
    fix: 'Nothing urgent; it retries every hour.',
    futureRisk: 'None.',
  },
};

// ── Message patterns: recognisable failure signatures, most specific first ─────────────────────────

interface Pattern {
  id: string;
  test: RegExp;
  /** Overrides the route-derived risk when stated; otherwise the area's risk stands. */
  risk?: ErrorRisk;
  /** Raises the area risk to at least this. */
  floor?: ErrorRisk;
  cause: string;
  fix: string;
  futureRisk: string;
  /** Only for browser reports. */
  browserOnly?: boolean;
}

const PATTERNS: Pattern[] = [
  // Browser noise that is not our bug — checked first so it never pages anyone.
  {
    id: 'stale_bundle_after_deploy',
    browserOnly: true,
    test: /ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed/i,
    risk: 'low',
    cause:
      "The visitor's browser still had the previous version of the site open when a new deploy went out.",
    fix: 'None needed — a reload loads the new version. Only investigate if it keeps happening long after a deploy.',
    futureRisk: 'No — it clears itself for each visitor.',
  },
  {
    id: 'browser_extension',
    browserOnly: true,
    test: /chrome-extension:|moz-extension:|safari-extension:|webkit-masked-url/i,
    risk: 'low',
    cause: "A browser extension on the visitor's machine threw, not our code.",
    fix: 'None — ignore.',
    futureRisk: 'No.',
  },
  {
    id: 'opaque_third_party_script',
    browserOnly: true,
    test: /(?:^|\s)Script error\.?$|ResizeObserver loop/i,
    risk: 'low',
    cause:
      'A third-party script (analytics, maps, payment widget) failed without giving details, or a harmless browser layout warning.',
    fix: 'Ignore unless many visitors hit it at once — then check which third-party script changed.',
    futureRisk: 'Usually none.',
  },
  {
    id: 'hydration_mismatch',
    browserOnly: true,
    test: /Minified React error #(?:418|423|425)|Hydration failed|did not match/i,
    risk: 'low',
    cause:
      "The page's server HTML and what the browser drew did not match — usually the browser's auto-translate, an extension, or a time/date shown differently. React recovers by redrawing.",
    fix: 'Nothing unless it repeats on one page for many visitors; then look for a date/time or random value rendered on the server.',
    futureRisk: 'No — the page still works.',
  },
  {
    id: 'in_app_browser_or_scanner',
    browserOnly: true,
    test: /Java object is gone|Object Not Found Matching Id:\d+, MethodName/i,
    risk: 'low',
    cause:
      "Not a real visitor's problem: an Android in-app browser bridge or an email link-scanner (Outlook Safe Links) poking the page.",
    fix: 'None — ignore.',
    futureRisk: 'No.',
  },
  {
    id: 'google_maps_load_failed',
    browserOnly: true,
    test: /Could not load "[a-z]+"/i,
    risk: 'medium',
    cause:
      'The Google Maps script failed to load a part of the map (network, or Google refusing us — e.g. an unpaid Google Cloud bill).',
    fix: 'If many visitors hit it at once, check Google Cloud billing and the Maps key restrictions.',
    futureRisk: 'Only if Google is refusing us — then every map on the site is affected.',
  },
  {
    id: 'cloudflare_challenge',
    browserOnly: true,
    test: /Non-JSON response \(HTTP 403\)/i,
    risk: 'low',
    cause:
      "Cloudflare's firewall / bot check answered instead of our API — usually a VPN or a flagged connection.",
    fix: 'None for one visitor. If many, check Cloudflare → Security → Events for a rule blocking real visitors.',
    futureRisk: 'Only if a Cloudflare rule is too strict.',
  },
  // Server-side signatures.
  {
    id: 'immutable_response_headers',
    test: /Can't modify immutable headers|immutable headers/i,
    floor: 'high',
    cause:
      'Our code tried to add headers to a Response it got back from fetch() or the edge cache — those are read-only, so the request failed with a 500.',
    fix: 'Copy the Response before changing it: `new Response(res.body, res)`. The stack trace names the route.',
    futureRisk: 'Yes — every request that takes that path fails until the code is fixed.',
  },
  {
    id: 'skipped_after_reconcile_failure',
    test: /skipped: the payment reconcile step failed/i,
    cause:
      'Deliberately skipped: the payment check failed this run, and expiring bookings without it could release one that has paid.',
    fix: "Look at the 'payment reconcile sweep' error from the same run — that is the real problem.",
    futureRisk: 'Same as the payment reconcile failure.',
  },
  {
    id: 'ai_model_overloaded',
    test: /high demand|overloaded|model is currently|UNAVAILABLE/i,
    risk: 'medium',
    cause: 'The AI model provider (Gemini) was overloaded and refused the request after retries.',
    fix: 'Nothing on our side if it is brief — it clears by itself. If it lasts hours, consider switching the planner to another model.',
    futureRisk: 'Only while the provider is overloaded.',
  },
  {
    id: 'google_api_refused',
    test: /(?:Places|Geocod|Routes|Directions|Maps)[^\n]{0,40}\b403\b|\b403\b[^\n]{0,40}(?:Places|Geocod|Routes|Directions|Maps)/i,
    floor: 'high',
    cause:
      'Google refused the Maps/Places request (403) — most often an unpaid Google Cloud bill, an API not enabled, or a key restriction.',
    fix: 'Check Google Cloud → Billing first (it has blocked every Google API before), then the key restrictions.',
    futureRisk: 'Yes — every pickup search, map and place lookup fails until Google is sorted.',
  },
  {
    id: 'missing_db_object',
    test: /does not exist|42883|42P01|42703|PGRST20[0-9]|schema cache|Could not find the function/i,
    floor: 'critical',
    cause:
      'The code is calling a database function, table or column that production does not have — a migration that was not applied (or was applied out of order).',
    fix: 'Compare supabase/migrations with the production ledger and have the missing migration applied in the Supabase SQL editor (then insert its ledger row).',
    futureRisk:
      'Yes — every request that touches this feature fails until the migration is applied.',
  },
  {
    id: 'db_permission',
    test: /permission denied|42501|row-level security|violates row-level|JWSError|JWT expired|invalid JWT/i,
    floor: 'high',
    cause:
      'The database refused the request: a missing grant or RLS policy (often after a new table or migration), or an expired/invalid login token.',
    fix: 'If it repeats for many users, check the grants/RLS on the table named in the message. If it is one user, their session expired — they sign in again.',
    futureRisk: 'Yes if it is a grant/policy problem; no if it is one expired session.',
  },
  {
    id: 'outside_api_refused',
    test: /RESOURCE_EXHAUSTED|quota|billing|API key not valid|API_KEY_INVALID|\b429\b|rate.?limit/i,
    floor: 'high',
    cause:
      'An outside API refused us — out of quota, an unpaid bill (Google/Gemini have stopped before for this), or a bad key.',
    fix: 'Check the provider console (Google Cloud billing, Google AI Studio quota, Resend, Peach) and the key in Cloudflare Pages settings.',
    futureRisk: 'Yes — it keeps failing for everyone until the account is sorted.',
  },
  {
    id: 'upstream_unreachable',
    test: /fetch failed|network|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket hang up|timed? ?out|TimeoutError|AbortError|\b50[234]\b/i,
    cause:
      'An outside service (database, Peach, email, Google) did not answer in time or the connection dropped.',
    fix: 'One-off: a blip — nothing to do. Repeating: check that provider’s status page and /api/v1/health?deep=true.',
    futureRisk: 'Only if it keeps repeating — then everyone using this feature is affected.',
  },
  {
    id: 'data_constraint',
    test: /violates (?:unique|foreign key|check|not-null) constraint|23505|23503|23514|23502|duplicate key/i,
    cause:
      'The database rejected data that broke one of its rules (a duplicate, a missing linked record, an invalid value).',
    fix: 'Read the constraint name in the message; usually a double-submit race or bad input the validation should have caught. Fix the validation if it repeats.',
    futureRisk: 'Possibly — the same input will fail the same way.',
  },
  {
    id: 'code_bug',
    test: /Cannot read propert|is not a function|is not defined|undefined is not|null is not|Illegal invocation|Maximum call stack|Unexpected token/i,
    floor: 'high',
    cause: 'A bug in our code — it hit a value or situation it was not written for.',
    fix: 'Open the stack trace (and the requestId) to find the line, reproduce it, and ship a fix. If it started right after a deploy, that deploy is the suspect.',
    futureRisk:
      'Yes — the same steps will fail the same way for the next customer until the code is fixed.',
  },
];

// ── ServiceError codes that reach the error log (5xx only) ────────────────────────────────────────

const CODES: Record<string, Omit<Pattern, 'id' | 'test' | 'browserOnly'>> = {
  config_error: {
    floor: 'high',
    cause: 'A production setting (secret or environment variable) is missing or invalid.',
    fix: 'Open /api/v1/health?deep=true — it names the failing check. Fix the variable in Cloudflare Pages → Settings → Variables (Production), then redeploy: variables only take effect on a new deployment.',
    futureRisk: 'Yes — it fails for every customer using this feature and will not heal by itself.',
  },
  provider_error: {
    cause:
      'An outside service (database, Peach, email, Google, Gemini) returned an error or failed.',
    fix: 'One-off: a blip. Repeating: check that provider’s status page and billing, and /api/v1/health?deep=true.',
    futureRisk: 'Only if it keeps repeating.',
  },
  not_implemented: {
    risk: 'low',
    cause: 'A feature that is not switched on or not finished was called.',
    fix: 'Check which page links to it; hide the entry point or finish the feature.',
    futureRisk: 'Only visitors who reach that entry point.',
  },
};

const UNCLASSIFIED = {
  cause: 'Not recognised yet — read the message and stack trace.',
  fix: 'Investigate with the requestId (route, stack). Once diagnosed, add a rule to src/lib/error-triage.ts so the next one explains itself.',
  futureRisk: 'Unknown until diagnosed — watch whether it repeats.',
};

/**
 * Classifies one error. Pure and total: never throws, always returns every field — it runs inside
 * catch blocks that are already handling a failure.
 */
export function triageError(input: TriageInput): ErrorTriage {
  try {
    const step = input.source === 'cron' && input.step ? CRON_STEPS[input.step] : undefined;
    if (step) {
      const matched = matchPattern(input);
      return {
        risk: step.risk,
        area: step.area,
        impact: step.impact,
        cause: matched?.cause ?? UNCLASSIFIED.cause,
        fix: step.fix,
        futureRisk: step.futureRisk,
        triage: `cron:${input.step}${matched ? `+${matched.id}` : ''}`,
      };
    }

    const area = areaOf(input.route);
    const rule = (input.code && CODES[input.code]) || undefined;
    const matched = matchPattern(input);
    const chosen = matched ?? rule;

    if (!chosen) {
      return {
        // An unrecognised browser crash is noisy by nature: high only on the money path, else medium.
        risk:
          input.source === 'browser' ? (area.risk === 'critical' ? 'high' : 'medium') : area.risk,
        area: area.area,
        impact: area.impact,
        ...UNCLASSIFIED,
        triage: 'unclassified',
      };
    }

    let risk = chosen.risk ?? area.risk;
    if (!chosen.risk && chosen.floor) risk = atLeast(risk, chosen.floor);
    // A browser-side crash rarely blocks the whole flow on its own; keep it one notch below the
    // server-side equivalent unless a pattern pinned the risk explicitly.
    if (input.source === 'browser' && !chosen.risk && risk === 'critical') risk = 'high';

    return {
      risk,
      area: area.area,
      impact: area.impact,
      cause: chosen.cause,
      fix: chosen.fix,
      futureRisk: chosen.futureRisk,
      triage: matched ? matched.id : `code:${input.code}`,
    };
  } catch {
    return {
      risk: 'medium',
      area: 'site',
      impact: OTHER_AREA.impact,
      ...UNCLASSIFIED,
      triage: 'unclassified',
    };
  }
}

function matchPattern(input: TriageInput): Pattern | undefined {
  const text = `${input.errorName ?? ''} ${input.message ?? ''}`;
  for (const pattern of PATTERNS) {
    if (pattern.browserOnly && input.source !== 'browser') continue;
    if (pattern.test.test(text)) return pattern;
  }
  return undefined;
}
