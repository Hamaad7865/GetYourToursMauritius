import { z } from 'zod';
import type { ServiceContext } from './context';
import { callRpc } from './rpc';
import { getLog } from '@/lib/log';
import { NotFoundError, ValidationError } from './errors';
import {
  bookingSchema,
  bookingSummarySchema,
  type Booking,
  type BookingHistoryQuery,
  type BookingSummary,
  type CreateBookingInput,
  type CustomItinerary,
} from '@/lib/validation/booking';

/** A payment_pending booking surfaced in the cart's "Awaiting payment" section. `holdExpiresAt` is the
 *  live hold's expiry (drives the countdown); null once the seat hold has lapsed. */
export const pendingBookingSchema = z.object({
  ref: z.string(),
  status: z.string(),
  paymentState: z.string(),
  totalMinor: z.number(),
  currency: z.string(),
  createdAt: z.string(),
  holdExpiresAt: z.string().nullable(),
  /**
   * The offer's own deadline (`quotes.valid_until`), for a booking converted from a QUOTE. Null for
   * every ordinary booking, and that null is load-bearing: a quote booking has no seat hold — its
   * lines reserve no capacity — so `holdExpiresAt` is null too, and without this the cart rendered a
   * countdown of 00:00 on an offer with weeks left to run (20260920000000).
   *
   * `.nullish().catch(null)` so a DTO from a database without that migration still parses as "no
   * offer deadline" rather than 500ing the cart — the same stance the booking DTO takes.
   */
  offerValidUntil: z.string().nullish().catch(null),
  title: z.string(),
  startsAt: z.string().nullable(),
});
export type PendingBooking = z.infer<typeof pendingBookingSchema>;

/** The caller's own payment_pending bookings + each one's live hold expiry (owner-scoped RPC). */
export async function listMyPendingBookings(ctx: ServiceContext): Promise<PendingBooking[]> {
  const data = await callRpc(ctx, 'api_my_pending_bookings', {});
  return z.array(pendingBookingSchema).parse(data ?? []);
}

const bookingHistorySchema = z.object({
  items: z.array(bookingSummarySchema),
  total: z.number().int(),
});

/**
 * The caller's own bookings (any status) for "My Trips", newest first, with offset pagination and
 * optional status + trip-date filters. Owner-scoped by api_my_bookings (auth.uid()); `totalEur` is
 * EUR major units (matching GET /bookings/{ref}), never the cart's `*Minor`.
 */
export async function listMyBookings(
  ctx: ServiceContext,
  query: BookingHistoryQuery,
): Promise<{ items: BookingSummary[]; total: number }> {
  const data = await callRpc(ctx, 'api_my_bookings', {
    status: query.status ?? null,
    from: query.from ?? null,
    to: query.to ?? null,
    page: query.page,
    pageSize: query.pageSize,
  });
  return bookingHistorySchema.parse(data ?? { items: [], total: 0 });
}

/**
 * Create a booking: atomically holds capacity and creates a payment_pending
 * booking via the api_book RPC (prices computed from the DB, never the client).
 * The idempotency key is client-supplied or generated here.
 *
 * `actorUserId` is the route's JWKS-VERIFIED user id (never client input). api_book is now
 * service-role-only (so a registered user can't call it directly and bypass the route's per-IP
 * limiter), which makes auth.uid() null inside the function — so the verified id is threaded through as
 * `actorUserId` for the booking-owner linkage + the F23 replay-disclosure guard. Trustworthy precisely
 * because only the server (service_role) can execute the RPC.
 */
const hasStops = (route: CustomItinerary | undefined): boolean =>
  Array.isArray(route) && route.length > 0;

const hasPickupLocation = (input: CreateBookingInput): boolean =>
  typeof input.pickupLocation === 'string' && input.pickupLocation.trim().length > 0;

const hasPickupCoordinates = (input: CreateBookingInput): boolean =>
  input.pickupLat != null || input.pickupLng != null;

const hasPickupFacts = (input: CreateBookingInput): boolean =>
  hasPickupLocation(input) || hasPickupCoordinates(input);

function assertPickupIsComplete(
  input: CreateBookingInput,
  pricingMode: string | null | undefined,
): void {
  if (pricingMode !== 'per_person' && pricingMode !== 'per_group') return;

  const pending = input.pickupPending === true;
  const address = hasPickupLocation(input);
  const lat = input.pickupLat != null;
  const lng = input.pickupLng != null;
  const complete = address && lat && lng;
  const any = address || lat || lng;

  if ((pending && any) || (!pending && any && !complete)) {
    throw new ValidationError('A pickup needs an address and a map location');
  }
}

interface ResolvedBookingInputs {
  itinerary: CustomItinerary;
  pricingMode: string | null;
}

/**
 * Resolve the server-owned facts needed before a booking is sent to api_book.
 *
 * The client's copy WINS when it has one — the customer may have reordered or swapped stops after
 * the spot was held, and the hold's copy is a snapshot of the older day. The hold is the fallback,
 * for the case this exists to fix: the route lived only in the visitor's sessionStorage between the
 * planner and checkout, and when that vanished the booking still went through with nothing on it
 * (BMTFF77DC5CDD471 — a paid full-day private vehicle with no route, unrecoverable because nothing
 * server-side had ever seen one).
 *
 * The refusal is last and applies ONLY to `vehicle_custom`, whose whole deliverable is the list of
 * places. It is a backstop, not the user-facing guard: the hold now carries the route, so a customer
 * should never reach it. Refusing beats confirming — an error the customer can retry is recoverable,
 * a paid trip nobody can drive is not. Every other pricing mode keeps working with no route at all.
 */
async function resolveBookingInputs(
  ctx: ServiceContext,
  input: CreateBookingInput,
): Promise<ResolvedBookingInputs> {
  // A routeful booking normally needs no hold lookup. Pickup facts are the exception: the occurrence's
  // pricing mode is authoritative, and it decides whether missing coordinates would under-price a tour.
  if (hasStops(input.itinerary) && !hasPickupFacts(input)) {
    return { itinerary: input.itinerary, pricingMode: null };
  }

  const ctxData = await callRpc(ctx, 'api_hold_route', {
    occurrenceId: input.occurrenceId,
    holdId: input.holdId ?? null,
  });
  const parsed = z
    .object({ pricingMode: z.string().nullish(), itinerary: z.unknown().nullish() })
    .catch({ pricingMode: null, itinerary: null })
    .parse(ctxData);

  const fromHold = z
    .array(z.object({ title: z.string() }).passthrough())
    .catch([])
    .parse(parsed.itinerary ?? []) as NonNullable<CustomItinerary>;
  const itinerary = hasStops(input.itinerary)
    ? input.itinerary
    : fromHold.length > 0
      ? fromHold
      : (input.itinerary ?? null);

  if (!hasStops(itinerary) && parsed.pricingMode === 'vehicle_custom') {
    throw new ValidationError(
      'This custom trip has no route on it, so we cannot book it — please rebuild your day in the planner and try again.',
    );
  }
  return { itinerary, pricingMode: parsed.pricingMode ?? null };
}

const blog = getLog('bookings');

export async function createBooking(
  ctx: ServiceContext,
  input: CreateBookingInput,
  actorUserId?: string | null,
): Promise<Booking> {
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  const { itinerary, pricingMode } = await resolveBookingInputs(ctx, input);
  assertPickupIsComplete(input, pricingMode);
  const data = await callRpc(ctx, 'api_book', {
    actorUserId: actorUserId ?? null,
    occurrenceId: input.occurrenceId,
    expectedSlug: input.expectedSlug ?? null,
    party: input.party,
    suv: input.suv ?? false,
    holdId: input.holdId ?? null,
    itinerary,
    pickupLocation: input.pickupLocation ?? null,
    dropoffLocation: input.dropoffLocation ?? null,
    pickupPending: input.pickupPending ?? false,
    pickupLat: input.pickupLat ?? null,
    pickupLng: input.pickupLng ?? null,
    dropoffLat: input.dropoffLat ?? null,
    dropoffLng: input.dropoffLng ?? null,
    childSeats: input.childSeats ?? 0,
    supplements: input.supplements ?? [],
    dropoffSlug: input.dropoffSlug ?? null,
    dropoffArea: input.dropoffArea ?? null,
    pickupSlug: input.pickupSlug ?? null,
    pickupArea: input.pickupArea ?? null,
    tripType: input.tripType ?? null,
    tripDirection: input.tripDirection ?? null,
    flightNumber: input.flightNumber ?? null,
    arrivalTime: input.arrivalTime ?? null,
    returnDate: input.returnDate ?? null,
    returnTime: input.returnTime ?? null,
    departureFlightNumber: input.departureFlightNumber ?? null,
    roomOrCabin: input.roomOrCabin ?? null,
    luggageDetails: input.luggageDetails ?? null,
    childSeatAge: input.childSeatAge ?? null,
    travellerGender: input.customer.gender ?? null,
    travellerCompany: input.customer.company ?? null,
    travellerCountry: input.customer.country ?? null,
    specialNotes: input.customer.specialNotes ?? null,
    customerName: input.customer.name,
    customerEmail: input.customer.email,
    customerPhone: input.customer.phone ?? null,
    source: input.source ?? 'web',
    idempotencyKey,
    // The guest's language, stored on the booking so the confirmation email + PDFs — rendered later by
    // the notification drain, off-request, with no cookie to read — can render in it. buildServiceContext
    // already parsed this from the checkout request's language cookie.
    locale: ctx.locale,
  });
  const booking = bookingSchema.parse(data);
  // Ids and money only — never the guest's name/email/phone (these lines leave for Grafana).
  blog.info('booking_created', {
    ref: booking.ref,
    status: booking.status,
    paymentState: booking.paymentState,
    totalEur: booking.totalEur,
    currency: booking.currency,
    source: booking.source,
    items: booking.items.length,
    occurrenceId: input.occurrenceId,
    holdId: input.holdId ?? null,
    signedIn: Boolean(actorUserId),
  });
  return booking;
}

export async function getBookingStatus(ctx: ServiceContext, ref: string): Promise<Booking> {
  const data = await callRpc(ctx, 'api_get_booking', { ref });
  if (data === null || data === undefined) {
    throw new NotFoundError(`Booking "${ref}" not found`);
  }
  return bookingSchema.parse(data);
}

const cancelResultSchema = z.object({
  ref: z.string(),
  status: z.string(),
  alreadyCancelled: z.boolean().optional(),
});
export type CancelResult = z.infer<typeof cancelResultSchema>;

/**
 * Customer self-service cancel → refund. Routes the booking to `refund_pending` (frees the seat, notifies
 * the owner) when it's the caller's own confirmed + paid booking and the trip is more than 24h away.
 * `api_cancel_booking` enforces ownership + the 24h window server-side (zero-trust); its typed errors map
 * via `mapDbError` to a friendly 409 (`cancellation_window_passed` / `not_cancellable`). Idempotent.
 */
export async function cancelBooking(ctx: ServiceContext, ref: string): Promise<CancelResult> {
  const data = await callRpc(ctx, 'api_cancel_booking', { ref });
  const result = cancelResultSchema.parse(data);
  blog.info('booking_cancelled', { ...result });
  return result;
}

const releaseResultSchema = z.object({
  ref: z.string(),
  status: z.string(),
  alreadyReleased: z.boolean().optional(),
});
export type ReleaseResult = z.infer<typeof releaseResultSchema>;

/**
 * Remove an "Awaiting payment" line from the cart: expire the unpaid booking and hand its seats back
 * now instead of at the end of the 30-minute hold.
 *
 * Deliberately NOT `cancelBooking` — that path is for a confirmed, paid booking and owes the guest a
 * refund and the owner an alert. `api_release_pending_booking` re-checks ownership server-side and
 * refuses any booking with money against it (`payment_settled` → 409), because a Peach webhook can
 * settle between the cart rendering the line and the customer clicking Remove. Idempotent.
 */
export async function releasePendingBooking(
  ctx: ServiceContext,
  ref: string,
): Promise<ReleaseResult> {
  const data = await callRpc(ctx, 'api_release_pending_booking', { ref });
  const result = releaseResultSchema.parse(data);
  blog.info('booking_released', { ...result });
  return result;
}

const rescheduleResultSchema = z.object({
  ref: z.string(),
  occurrenceId: z.string(),
  startsAt: z.string().nullish(),
  previousStartsAt: z.string().nullish(),
  alreadyOnDate: z.boolean().optional(),
});
export type RescheduleResult = z.infer<typeof rescheduleResultSchema>;

/**
 * Move a confirmed + paid booking to another date. `api_reschedule_booking` enforces server-side that the
 * target is an occurrence of the SAME activity option — same option means same price, so this path never
 * touches the payment ledger — and re-checks capacity under a row lock. The 24h window applies as it does
 * to cancellation, EXCEPT for a booking we disrupted ourselves (staff-set flag only). Idempotent: moving to
 * the date it is already on reports `alreadyOnDate` without re-notifying.
 */
export async function rescheduleBooking(
  ctx: ServiceContext,
  ref: string,
  occurrenceId: string,
): Promise<RescheduleResult> {
  const data = await callRpc(ctx, 'api_reschedule_booking', { ref, occurrenceId });
  const result = rescheduleResultSchema.parse(data);
  blog.info('booking_rescheduled', { ...result });
  return result;
}
