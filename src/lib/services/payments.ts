import type { ServiceContext } from './context';
import { callRpc } from './rpc';
import { CheckoutPendingError } from './errors';
import { paymentCreateResultSchema, type PaymentLink } from '@/lib/validation/booking';
import { generateMerchantTransactionId } from '@/lib/payments/merchant-ref';
import { getLog } from '@/lib/log';

const plog = getLog('payments');

/**
 * Can this already-minted checkout still take the customer's money?
 *
 * FAIL SAFE, in the money sense: anything short of the provider explicitly declaring the session
 * closed counts as payable, so we reuse it. Minting a replacement while the original is still live
 * would leave TWO payable sessions for one booking — the exact double-charge the reuse guard exists
 * to prevent — so an unreachable provider, an unrecognised status or a paid/pending session all keep
 * the existing one. The cost of being wrong here is one extra provider round-trip on retry; the cost
 * of being wrong the other way is charging the card twice.
 */
async function isCheckoutStillPayable(ctx: ServiceContext, checkoutId: string): Promise<boolean> {
  try {
    const status = await ctx.payments.getCheckoutStatus(checkoutId);
    return status.checkoutTerminal !== true;
  } catch (error) {
    plog.error('checkout_liveness_query_failed', {
      checkoutId,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return true;
  }
}

export interface CreatePaymentLinkInput {
  bookingRef: string;
  /** Where the hosted checkout redirects back to after payment. */
  returnUrl: string;
  idempotencyKey?: string;
  /**
   * Which money this checkout is for. Defaults to the booking total (the DEPOSIT, for a quote booking).
   *
   * 'pickup_addon' is the transport supplement for a pickup added AFTER the booking was paid — a
   * second payments row on the same booking, whose amount api_request_pickup already wrote from the
   * server-derived fare. 'balance' is the outstanding remainder on a deposit-confirmed quote booking —
   * a further payments row whose amount create_payment sizes from the booking's balance_due_minor. Both
   * are server-derived, never client input. 'change_addon' is the price difference on a staff-proposed
   * move to a different tour — likewise a further row, sized by api_propose_booking_change from the
   * re-derived price list. Every guard below (the FX pin, the reuse window, the single-flight lease,
   * the liveness re-query) applies to them unchanged — they are all per-PAYMENT-ROW.
   */
  purpose?: 'booking' | 'pickup_addon' | 'balance' | 'change_addon';
  /**
   * For a 'balance' checkout on a per-date scheduled booking: which installment this link is for.
   * create_payment sizes the row to that installment's share of the balance (the running total minus
   * what is already settled) and scopes the single-flight lease to it, so each dated link is its own
   * session. Absent = the plain whole-balance link, unchanged. Server-derived amount, never client input.
   */
  installmentSeq?: number;
  /**
   * WHICH ENTRY POINT AUTHORIZES THIS CHECKOUT. Default 'caller' — api_create_payment, which checks
   * that `ctx`'s identity owns the booking (or is staff). That is every customer checkout, and it is
   * deliberately untouched: the public booking ref is not a bearer credential.
   *
   * 'quote' routes to api_create_quote_payment instead, for the one case where there is no identity to
   * check: a quote booking has no user_id because the guest has no account. Authorization there is the
   * emailed LINK TOKEN, verified by resolveQuoteForToken before the route reaches this function, and
   * the RPC is granted to service_role only so nothing reachable from a browser can call it. Both
   * entry points share ONE SQL body, so they take the SAME single-flight checkout lease — the thing
   * that stops a booking having two payable Peach sessions. Every guard below applies unchanged.
   */
  authorizedBy?: 'caller' | 'quote';
  /**
   * Offer the customer a "save this card" opt-in in the widget (Peach `allowStoringDetails`). Set only
   * for a signed-in caller — a guest has no account to attach a token to. If the customer ticks it, the
   * reusable token is harvested from the status re-query and stored by `reconcilePaymentEvent`.
   */
  saveCard?: boolean;
  /**
   * The signed-in caller's user id. Used to surface their saved cards (`cardTokens`) in the widget for
   * one-click reuse. Fetched under the service-role port; the opaque tokens never reach the browser.
   */
  userId?: string;
}

/**
 * Creates a payment for a booking and a hosted-checkout link. The amount comes
 * only from the DB (api_create_payment reads the booking total); the model/client
 * never supplies it. Confirmation happens later via the verified webhook.
 *
 * THE CHARGE IS PINNED IN SQL, NOT COMPUTED HERE: api_create_payment pins the charge ONCE per payment
 * row (first-write-wins) in the currency of the admin switch — the EUR total exactly, or converted to
 * whole MUR rupees at the owner-set rate — and hands the figure back as
 * chargedAmountMinor/chargedCurrency. This function charges exactly that figure —
 * every re-minted session for a payment charges the identical amount, the pay page displays it, and
 * reconcile measures the settlement against it. Do NOT reintroduce a conversion here: a per-session
 * figure at a moved rate would drift from the pinned expectation and quarantine real payments.
 *
 * `adminCtx` (service-role rpc port) is REQUIRED for the post-checkout write:
 * api_record_payment_checkout (and api_clear_payment_checkout above) are locked to service_role,
 * because the checkout pointer the reconcile sweep queries is a server-derived fact — an
 * authenticated booking owner must not be able to falsify it. `ctx` stays the CALLER's context so
 * api_create_payment keeps enforcing booking ownership on the caller's identity. The route passes
 * serviceRoleRpcContext().
 *
 * The ONE exception is `authorizedBy: 'quote'` (see the field's own note): a quote booking has no
 * owner for that check to be about, so the quote pay route — which has already verified the emailed
 * link token — passes the service-role port as BOTH ports and gets api_create_quote_payment. It shares
 * api_create_payment's SQL body, so everything documented above still holds for it.
 */
export async function createPaymentLink(
  ctx: ServiceContext,
  input: CreatePaymentLinkInput,
  adminCtx: ServiceContext,
): Promise<PaymentLink> {
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  // ONE decision, made once and reused by all three call sites below — the re-entrant clear-and-retry
  // path must never fall back to the caller-authorized function, or a quote guest would be refused
  // half-way through recovering from a dead session.
  const createPaymentFn =
    input.authorizedBy === 'quote' ? 'api_create_quote_payment' : 'api_create_payment';
  const createPaymentArgs = {
    bookingRef: input.bookingRef,
    idempotencyKey,
    purpose: input.purpose ?? 'booking',
    ...(input.installmentSeq != null ? { installmentSeq: input.installmentSeq } : {}),
  };

  // Overlap the provider's cold-start with our own DB work. Peach needs an OAuth token from a
  // separate host before it will mint a checkout — 1.0-1.8s on a cold edge isolate, and it depends on
  // nothing below — so starting it here makes the customer wait for the SLOWER of {token, DB} rather
  // than for both in sequence. Non-blocking and never throws.
  ctx.payments.prewarm?.();

  let data = await callRpc(ctx, createPaymentFn, createPaymentArgs);
  let payment = paymentCreateResultSchema.parse(data);

  // Single-flight: another request holds the checkout lease (two tabs / a double-click racing).
  // The winner records its session id within a second or two of getting it from Peach, so ONE short
  // in-place re-check resolves the common race into a clean reuse; if the lease is still held after
  // that, surface checkout_pending (409) and let the caller retry the POST.
  if (payment.checkoutPending) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    data = await callRpc(ctx, createPaymentFn, createPaymentArgs);
    payment = paymentCreateResultSchema.parse(data);
    if (payment.checkoutPending) throw new CheckoutPendingError();
  }

  // Double-charge guard: if the DB already has a still-fresh checkout for this pending payment (the
  // customer hit back/reload and is paying again before the webhook confirmed), REUSE that same Peach
  // session instead of minting a second one. A completed session can't be re-charged, so this prevents
  // charging the card twice. api_create_payment only surfaces a recent (<25 min) checkout id.
  //
  // ...but ONLY while that session can still be paid. A customer who abandons the widget leaves it
  // CLOSED at Peach, and reusing a closed session trapped them for good: the widget reported
  // "cancelled" the moment it mounted and bounced them back to their booking page, where the only
  // affordance was the button that had just handed them the same corpse (production 2026-07-24,
  // booking BMTE5CAD9FB1A5E3). Ask the provider first, and retire a session it declares dead.
  if (payment.existingCheckoutId) {
    if (await isCheckoutStillPayable(ctx, payment.existingCheckoutId)) {
      return {
        sessionId: payment.existingCheckoutId,
        checkoutId: payment.existingCheckoutId,
        provider: ctx.payments.name,
        // Exact figures: the pin is per-PAYMENT, so a reused session's charge is identical.
        chargeAmountMinor: payment.chargedAmountMinor ?? undefined,
        chargeCurrency: payment.chargedCurrency ?? undefined,
      };
    }

    // Compare-and-clear (service-role): retires the dead pointer ONLY if it is still the stored one,
    // so a concurrent request that already minted a replacement doesn't lose its live session.
    await callRpc(adminCtx, 'api_clear_payment_checkout', {
      paymentId: payment.paymentId,
      checkoutId: payment.existingCheckoutId,
    });

    // Re-enter: with the pointer cleared this call takes the CLAIM path, so minting the replacement
    // still happens under the single-flight lease (never two payable sessions).
    data = await callRpc(ctx, createPaymentFn, createPaymentArgs);
    payment = paymentCreateResultSchema.parse(data);
    if (payment.checkoutPending) throw new CheckoutPendingError();
    // Another request won the race and minted a fresh session while we were clearing — use theirs
    // rather than opening a second one.
    if (payment.existingCheckoutId) {
      return {
        sessionId: payment.existingCheckoutId,
        checkoutId: payment.existingCheckoutId,
        provider: ctx.payments.name,
        chargeAmountMinor: payment.chargedAmountMinor ?? undefined,
        chargeCurrency: payment.chargedCurrency ?? undefined,
      };
    }
  }

  // Charge EXACTLY what the DB pinned (MUR from 2026-07-30; MUR or EUR per the admin switch since
  // 2026-10-17). The pinned figure is what every session for this payment charges, what the pay page
  // displays, and what reconcile measures the settlement against — three things that must be one
  // number. The EUR fallback exists only for a legacy pre-cutover row whose pin the migration
  // deliberately left (a settled/terminal booking); a payable legacy row was un-pinned by the
  // cutover fix and re-pins in MUR on this very call.
  const chargeCurrency = payment.chargedCurrency ?? 'EUR';
  const chargeMinor = payment.chargedAmountMinor ?? payment.amountMinor;
  // chargeMinor is whole rupees (a multiple of 100) or whole euro cents, so /100 has at most two
  // decimals and peach.ts's `.toFixed(2)` round-trips byte-identically against what
  // api_create_payment recorded. No float crosses the
  // provider boundary with sub-cent precision.
  const chargeAmount = chargeMinor / 100;
  // One-click reuse: surface the signed-in user's saved cards. Their tokens are fetched under the
  // service-role port (the opaque tokens must never reach the browser) and passed as `cardTokens` on the
  // checkout — best-effort, so a lookup failure never blocks a fresh checkout.
  let cardTokens: string[] | undefined;
  if (input.saveCard && input.userId) {
    try {
      const tokens = await callRpc<string[]>(adminCtx, 'api_list_card_tokens', {
        userId: input.userId,
      });
      if (Array.isArray(tokens) && tokens.length > 0) cardTokens = tokens;
    } catch {
      /* best-effort — proceed without saved cards */
    }
  }
  let session;
  try {
    // The id the provider will know this session by — FRESH per session, and recorded before we hand
    // it over. Peach permanently refuses an id that already carries a successful transaction, which is
    // what made every follow-on charge on a booking (a quote balance, a dated installment, a pickup
    // supplement, a tour-change difference) fail at the card step with 800.100.156 — a decline the
    // guest reads as "incorrect card details" and that reaches our ledger only as an abandonment.
    // Generating per session means a burned id is simply replaced on the next attempt instead of
    // stranding the payment row forever.
    //
    // RECORD FIRST, THEN CALL. If the provider call came first and this write then failed, a
    // settlement could arrive carrying an id we cannot resolve to a booking — the card charged and
    // the booking left unconfirmed. An orphan mapping row (recorded here, provider call then failed)
    // is the harmless direction of that trade: nothing ever settles against it.
    const merchantTransactionId = generateMerchantTransactionId();
    await callRpc(adminCtx, 'api_record_merchant_ref', {
      paymentId: payment.paymentId,
      merchantTxnId: merchantTransactionId,
    });

    session = await ctx.payments.createCheckout({
      bookingRef: payment.bookingRef,
      merchantTransactionId,
      amount: chargeAmount,
      currency: chargeCurrency,
      customerEmail: payment.customerEmail,
      description: `Belle Mare Tours booking ${payment.bookingRef}`,
      returnUrl: input.returnUrl,
      saveCard: input.saveCard,
      cardTokens,
    });
  } catch (error) {
    // We hold the single-flight lease; hand it back so the customer's retry doesn't have to sit out
    // the rest of the 90-second window. Best-effort — the lease expiry covers a failure here too.
    try {
      await callRpc(adminCtx, 'api_release_checkout_claim', { paymentId: payment.paymentId });
    } catch {
      /* lease expiry is the backstop */
    }
    throw error;
  }

  // (The charge record is NOT written here any more: api_create_payment pinned it before this
  // function ever saw the payment — atomically, first-write-wins — so there is nothing best-effort
  // left to fail. api_record_payment_charge still exists for its original callers/tests.)

  // Persist the Peach checkout id — REQUIRED, not best-effort. It is
  // what (a) lets the reconciliation sweep re-query this payment's status, and (b) makes a retry of
  // api_create_payment REUSE this same session (existingCheckoutId) instead of minting a SECOND payable
  // one once the 90-second single-flight lease expires. If it can't be recorded, the one-payable-session
  // invariant is broken, so we must NOT hand back a session the system can no longer track: release the
  // lease and fail closed. The customer's retry then mints — or, if the id did land but only the ack was
  // lost, reuses — a properly-recorded session. The orphaned Peach session is harmless: it is never
  // returned to the customer, so it is never paid, and it expires on its own.
  try {
    await callRpc(adminCtx, 'api_record_payment_checkout', {
      paymentId: payment.paymentId,
      checkoutId: session.checkoutId,
    });
  } catch (error) {
    plog.error('payment_checkout_id_record_failed', {
      paymentId: payment.paymentId,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    try {
      await callRpc(adminCtx, 'api_release_checkout_claim', { paymentId: payment.paymentId });
    } catch {
      /* lease expiry is the backstop */
    }
    // Surface the same 409 the caller already retries on: the lease is now free, so the retry mints a
    // fresh recorded session (or reuses this one if the id actually landed and only the ack was lost).
    throw new CheckoutPendingError();
  }

  return {
    sessionId: session.id,
    redirectUrl: session.redirectUrl,
    checkoutId: session.checkoutId,
    provider: session.provider,
    chargeAmountMinor: payment.chargedAmountMinor ?? undefined,
    chargeCurrency: payment.chargedCurrency ?? undefined,
  };
}
