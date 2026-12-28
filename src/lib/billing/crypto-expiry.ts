/**
 * Crypto subscriptions are paid by hand for 30 days at a time and never renew on their own, so when the 30 days
 * run out nothing used to happen: the customer kept the paid plan for free. This file holds the pure rules for
 * what happens next (no database in here, so it is easy to test):
 *
 *   day 0          the paid period ends        → a "your plan ended, you have 7 more days" email
 *   days 1-6       full access, nothing changes (the dashboard shows a banner)
 *   last day       one more email ("your access ends today")
 *   after day 7    the plan goes back to Free, credits are kept, an email says so
 *
 * Paying again at any point (even after the downgrade) restores the plan straight away.
 */

export const GRACE_DAYS = 7;
const DAY = 864e5;

/**
 * Subscriptions whose period ended before this moment get their 7 days counted from here instead of from the
 * day they ended, so nobody who already lapsed is downgraded the moment the feature goes live without warning.
 */
export const EXPIRY_ENFORCED_FROM = "2026-12-28T00:00:00.000Z";

/** The first moment the customer no longer has access: midnight (UTC) after the last grace day. */
export function graceDeadline(periodEnd: string | Date): Date {
  const end = new Date(periodEnd).getTime();
  const start = Math.max(end, Date.parse(EXPIRY_ENFORCED_FROM));
  const last = new Date(start + GRACE_DAYS * DAY);
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate() + 1));
}

/** The last day (YYYY-MM-DD, UTC) the customer still has the plan, as shown in emails and on the billing page. */
export function graceLastDay(periodEnd: string | Date): string {
  return new Date(graceDeadline(periodEnd).getTime() - DAY).toISOString().slice(0, 10);
}

export type ExpiryStep =
  | "running"        // the paid period has not ended yet
  | "notify_grace"   // ended, and the customer has not been told yet
  | "in_grace"       // ended, told, still inside the 7 days
  | "final_warning"  // last 24 hours of the grace period, not yet reminded
  | "downgrade";     // grace is over and the customer was told

/**
 * Decide what to do for one crypto subscription. `noticeAt` is when the "plan ended" email went out (null if
 * it has not), `finalSent` whether the last-day reminder went out.
 */
export function expiryStep(input: { periodEnd: string | Date; now: Date; noticeAt: Date | null; finalSent: boolean }): ExpiryStep {
  const now = input.now.getTime();
  if (new Date(input.periodEnd).getTime() > now) return "running";
  if (!input.noticeAt) return "notify_grace";

  const deadline = graceDeadline(input.periodEnd).getTime();
  // Never downgrade in the same breath as the notice, even if the cron was down for a week and the date has passed.
  const toldLongEnough = now - input.noticeAt.getTime() >= 20 * 36e5;
  if (now >= deadline && toldLongEnough) return "downgrade";
  if (now >= deadline) return "in_grace";
  if (deadline - now <= DAY && !input.finalSent) return "final_warning";
  return "in_grace";
}

/**
 * When a crypto payment lands, where does the new 30-day period end? Renewing the same plan while it still has
 * days left adds 30 days on top of them (nobody loses days by paying early). A new plan, a lapsed plan or a first
 * payment starts a fresh 30 days from today.
 */
export function nextPeriodEnd(opts: { existingEnd: string | null | undefined; samePlan: boolean; now: Date; days?: number }): Date {
  const days = opts.days ?? 30;
  const existing = opts.existingEnd ? Date.parse(opts.existingEnd) : NaN;
  const base = opts.samePlan && Number.isFinite(existing) && existing > opts.now.getTime() ? existing : opts.now.getTime();
  return new Date(base + days * DAY);
}
