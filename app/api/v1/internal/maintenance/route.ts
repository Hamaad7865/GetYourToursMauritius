import { apiHandler } from '@/lib/http/handler';
import { jsonOk, jsonError } from '@/lib/http/envelope';
import { preflightResponse } from '@/lib/http/cors';
import { getBearerToken, timingSafeEqual } from '@/lib/http/auth';
import { serviceRoleServiceContext } from '@/lib/http/context';
import { getServerEnv } from '@/lib/config/env';
import {
  runBookingMaintenance,
  materializeAvailability,
  reconcilePaymentsPending,
  reconcileLateCaptures,
  enqueueReviewInvites,
  enqueueCheckoutRecovery,
  enqueuePickupReminders,
  applyFundedPickups,
  purgeErrorLogs,
  purgeCheckoutFunnelEvents,
} from '@/lib/services/maintenance';
import { purgeAnonymousUsers } from '@/lib/services/guest';
import { recordError, describeThrown } from '@/lib/error-log';
import { triageError } from '@/lib/error-triage';
import { getLog } from '@/lib/log';

const cronLog = getLog('cron');

export const runtime = 'edge';

/**
 * POST /api/v1/internal/maintenance — worker endpoint that sweeps stale holds and expires
 * abandoned bookings. NOT public: requires INTERNAL_TASK_SECRET. Meant to run on a cron (e.g.
 * every 5 minutes).
 */
export const POST = apiHandler(async (req) => {
  const tickStartedAt = Date.now();
  const secret = getServerEnv().INTERNAL_TASK_SECRET;
  if (!secret) return jsonError(503, 'not_configured', 'Internal tasks are not configured');
  const provided = req.headers.get('x-internal-secret') ?? getBearerToken(req);
  if (!(await timingSafeEqual(provided, secret)))
    return jsonError(401, 'unauthorized', 'Invalid task secret');

  const ctx = serviceRoleServiceContext();

  // Order matters for money-safety: the payment reconcile (confirm-paid) runs BEFORE the booking-expiry
  // sweep, so a booking that paid at ~minute 29 but isn't yet webhook-confirmed is confirmed first and
  // then excluded from the expire predicate — it can never be wrongly auto-cancelled. Each step is
  // isolated in its own try/catch so one failure (e.g. the provider is briefly unreachable) never blocks
  // the others; the failed step simply re-runs on the next cron tick.

  // A failed step is logged AND recorded durably: the cron runs unattended every few minutes, so
  // "which sweep has been failing since Tuesday?" is exactly the question error_logs exists to answer.
  const log = async (step: string, err: unknown): Promise<void> => {
    const { errorName, message, stack } = describeThrown(err);
    cronLog.error('cron_step_failed', {
      source: 'cron',
      step,
      errorName,
      message,
      stack,
      route: '/api/v1/internal/maintenance',
      method: 'POST',
      // What stops happening while this step fails, how urgent it is, and what to check.
      ...triageError({ source: 'cron', event: 'cron_step_failed', step, message, errorName }),
    });
    await recordError({
      source: 'cron',
      event: 'cron_step_failed',
      message,
      errorName,
      stack,
      route: '/api/v1/internal/maintenance',
      method: 'POST',
      context: { step },
    });
  };

  // 1) Webhook-less safety net: re-query the provider for stuck `payment_pending` bookings and confirm
  //    the ones that paid (idempotent via append_payment_event) — FIRST, so the next step can't expire them.
  let payments: Awaited<ReturnType<typeof reconcilePaymentsPending>> | { errored: true } = {
    errored: true,
  };
  // Whether step 1 failed WHOLESALE — the enumeration RPC erroring, or a transport failure taking the
  // batch. A per-candidate failure never lands here: reconcilePaymentsPending catches those inside and
  // only increments its numeric `errored` count.
  let reconcileFailed = false;
  try {
    payments = await reconcilePaymentsPending(ctx);
  } catch (err) {
    reconcileFailed = true;
    await log('payment reconcile sweep', err);
  }

  // 2) Sweep stale holds + expire genuinely-abandoned bookings (now that any real payment is confirmed).
  //
  // The ordering above is load-bearing, so ENFORCE it rather than only documenting it. A booking that
  // paid at ~minute 29 whose webhook never arrived has no ledger event yet, and run_booking_maintenance
  // reads its money guard off the PAYMENTS rows (a settled status, paid_minor > 0, or
  // settlement_review_at) — an unreconciled payment shows none of those. So the sweep would expire it,
  // release the seat and leave the money taken. That is the exact case step 1 exists to catch: if step
  // 1 could not run, step 2 must not run either. The next tick (5 minutes) retries both, in order.
  let result: Awaited<ReturnType<typeof runBookingMaintenance>> | { errored: true } = {
    errored: true,
  };
  if (reconcileFailed) {
    // Left as `{ errored: true }` on purpose: the run is genuinely not healthy, so it must still 503
    // and show up as a failed cron invocation rather than a quiet skip.
    await log(
      'booking maintenance sweep',
      new Error(
        'skipped: the payment reconcile step failed this run, so expiring now could release a booking that has paid',
      ),
    );
  } else {
    try {
      result = await runBookingMaintenance(ctx);
    } catch (err) {
      await log('booking maintenance sweep', err);
    }
  }

  // 2b) Money that landed where step 1 never looks: a capture on a booking that already stopped
  //     waiting (expired, cancelled), or on a tour-change payment. Production 2026-10-30: the guest paid
  //     on a still-open session 90 seconds after step 2 expired her booking, and nothing recorded it.
  //     AFTER step 2 so a booking expired on this tick is checked on this tick. It only ever RECORDS a
  //     capture, so unlike step 2 it is safe to run whatever step 1 did.
  let lateCaptures: Awaited<ReturnType<typeof reconcileLateCaptures>> | { errored: true } = {
    errored: true,
  };
  try {
    lateCaptures = await reconcileLateCaptures(ctx);
  } catch (err) {
    await log('late capture sweep', err);
  }

  // 3) Roll the open-ended availability window forward (now that the read path no longer fills it).
  let slotsCreated: Awaited<ReturnType<typeof materializeAvailability>> | { errored: true } = {
    errored: true,
  };
  try {
    slotsCreated = await materializeAvailability(ctx);
  } catch (err) {
    await log('availability materialize', err);
  }

  // 4) Post-trip review requests — not money-critical, so position doesn't matter for correctness.
  let reviewInvitesCreated: number | { errored: true } = { errored: true };
  try {
    reviewInvitesCreated = await enqueueReviewInvites(ctx);
  } catch (err) {
    await log('review invites sweep', err);
  }

  // 4b) The one checkout-recovery email for an unpaid web checkout that expired 2–24h ago. Off until
  //     the owner sets business_settings.checkout_recovery_enabled_at; every rule is in the SQL.
  let checkoutRecoveryQueued: number | { errored: true } = { errored: true };
  try {
    checkoutRecoveryQueued = await enqueueCheckoutRecovery(ctx);
  } catch (err) {
    await log('checkout recovery sweep', err);
  }

  // 5) Chase a still-missing pickup at 48h / 24h before departure. Not money-critical either, so
  //    position doesn't matter — but it IS customer-affecting (a guest nobody can collect), so a
  //    failure counts towards the red verdict below alongside the other sweeps.
  let pickupRemindersEnqueued: number | { errored: true } = { errored: true };
  try {
    pickupRemindersEnqueued = await enqueuePickupReminders(ctx);
  } catch (err) {
    await log('pickup reminder sweep', err);
  }

  // 5b) Per-date installment reminders are DISABLED by owner decision (2026-08-13): a customer is NOT
  //     auto-emailed to pay each installment. The operator chases each one by hand from the booking
  //     drawer's "Send reminder now" button (POST .../installments/{seq}/remind) instead. The
  //     api_enqueue_installment_reminders RPC and the enqueueInstallmentReminders service are left in
  //     place, dormant — re-enabling is a one-line restore of the call here.

  // 6) Settle any late-pickup supplement we hold but could not apply (the departure was called off
  //    and the guest has since been rescheduled). Money already taken, so a failure here counts.
  let fundedPickupsApplied: number | { errored: true } = { errored: true };
  try {
    fundedPickupsApplied = await applyFundedPickups(ctx);
  } catch (err) {
    await log('funded pickup apply sweep', err);
  }

  // 7) Prune error_logs (retention + the crash-loop row cap). Housekeeping, and deliberately NOT part
  //    of the pass/fail verdict below: a red cron on this dashboard means customers are affected
  //    (money, emails, availability). A purge that failed is recorded in error_logs itself — where
  //    anyone reading the table will see it — and retried on the next tick.
  let errorLogsPurged: Awaited<ReturnType<typeof purgeErrorLogs>> | { errored: true } = {
    errored: true,
  };
  try {
    errorLogsPurged = await purgeErrorLogs(ctx);
  } catch (err) {
    await log('error log purge', err);
  }
  // Same footing as the error-log purge: housekeeping, outside the pass/fail verdict.
  let funnelEventsPurged:
    | Awaited<ReturnType<typeof purgeCheckoutFunnelEvents>>
    | { errored: true } = { errored: true };
  try {
    funnelEventsPurged = await purgeCheckoutFunnelEvents(ctx);
  } catch (err) {
    await log('checkout funnel purge', err);
  }

  // Once an hour, inside one 5-minute cron tick: delete a small batch of anonymous users nobody needs.
  // Housekeeping on the same footing as the two purges above. It walks the whole user list, so not on
  // every tick, and a failure is retried next hour.
  let anonymousUsersPurged: Awaited<ReturnType<typeof purgeAnonymousUsers>> | { skipped: true } = {
    skipped: true,
  };
  if (new Date().getUTCMinutes() < 5) {
    try {
      anonymousUsersPurged = await purgeAnonymousUsers(ctx);
    } catch (err) {
      await log('anonymous user purge', err);
    }
  }

  // HONEST STATUS (review item 7): every job above ran regardless (each isolated in its own
  // try/catch), but a failed one used to be reported inside a 200 — the cron Worker treats any 2xx
  // as success, so a persistently broken sweep looked healthy on the Cloudflare dashboard forever.
  // Any errored job now makes the whole response 503 (per-job results included), the Worker's ping()
  // sees non-ok → retries → throws → the cron invocation is marked failed where someone can see it.
  // NB: the payments SUCCESS shape also carries an `errored` key (a per-candidate COUNT), and
  // slotsCreated's success value is not an object at all — so the failure marker is specifically the
  // boolean `errored: true`, discriminated on the VALUE, never bare `in`.
  const failedJob = (x: unknown): boolean =>
    typeof x === 'object' && x !== null && (x as { errored?: unknown }).errored === true;
  // The payments sweep never throws per candidate — a failed or quarantined reconciliation increments a
  // numeric `errored` COUNT instead (reconcilePaymentsPending). Those are only ever surfaced through a
  // non-2xx response (the cron treats any 2xx as healthy), so a positive count must fail the run too,
  // not just the boolean whole-step marker — otherwise a payment stuck un-reconciled looks fine forever.
  const erroredCount = (x: unknown): number =>
    typeof x === 'object' && x !== null && typeof (x as { errored?: unknown }).errored === 'number'
      ? (x as { errored: number }).errored
      : 0;
  const erroredJobs = [
    ...(failedJob(payments) || erroredCount(payments) > 0 ? ['payments'] : []),
    ...(failedJob(result) ? ['bookingMaintenance'] : []),
    ...(failedJob(lateCaptures) || erroredCount(lateCaptures) > 0 ? ['lateCaptures'] : []),
    ...(failedJob(slotsCreated) ? ['availability'] : []),
    ...(failedJob(reviewInvitesCreated) ? ['reviewInvites'] : []),
    ...(failedJob(checkoutRecoveryQueued) ? ['checkoutRecovery'] : []),
    ...(failedJob(pickupRemindersEnqueued) ? ['pickupReminders'] : []),
    ...(failedJob(fundedPickupsApplied) ? ['fundedPickups'] : []),
  ];
  // One summary line per tick, so Grafana can chart every sweep's output over time.
  const summaryFields = {
    ...result,
    slotsCreated,
    payments,
    lateCaptures,
    reviewInvitesCreated,
    checkoutRecoveryQueued,
    pickupRemindersEnqueued,
    fundedPickupsApplied,
    errorLogsPurged,
    funnelEventsPurged,
    anonymousUsersPurged,
    erroredJobs,
    ms: Date.now() - tickStartedAt,
  };
  if (erroredJobs.length > 0) cronLog.error('maintenance_tick', summaryFields);
  else cronLog.info('maintenance_tick', summaryFields);
  if (erroredJobs.length > 0) {
    return jsonError(
      503,
      'maintenance_partial_failure',
      `Maintenance job(s) failed: ${erroredJobs.join(', ')} — see server logs`,
      {
        ...result,
        slotsCreated,
        payments,
        lateCaptures,
        reviewInvitesCreated,
        checkoutRecoveryQueued,
        pickupRemindersEnqueued,
        fundedPickupsApplied,
        errorLogsPurged,
        funnelEventsPurged,
        anonymousUsersPurged,
        erroredJobs,
      },
    );
  }
  return jsonOk({
    ...result,
    slotsCreated,
    payments,
    lateCaptures,
    reviewInvitesCreated,
    checkoutRecoveryQueued,
    pickupRemindersEnqueued,
    fundedPickupsApplied,
    errorLogsPurged,
    funnelEventsPurged,
    anonymousUsersPurged,
  });
});

export function OPTIONS(req: Request): Response {
  return preflightResponse(req);
}
