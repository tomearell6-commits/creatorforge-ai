/**
 * Daily job body: walks every crypto subscription whose paid period has ended and applies the rules in
 * `crypto-expiry.ts` (notice → 7 days of full access → last-day reminder → back to Free).
 *
 * It only ever touches subscriptions with provider = "crypto" that are still "active". Card (Paddle) customers,
 * plans handed out by hand (no subscription row), and anyone whose profile plan was changed by hand are left alone.
 * With `dryRun` it reads and decides but writes and sends nothing.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notifications/service";
import { cryptoDowngradedEmail, cryptoGraceEmail, cryptoGraceFinalEmail } from "@/lib/email/templates";
import { captureError, log } from "@/lib/logger";
import { PLANS } from "@/lib/constants";
import { expiryStep, graceLastDay, type ExpiryStep } from "./crypto-expiry";

const NOTICE = "subscription_grace";
const FINAL = "subscription_grace_final";

export type ExpiryAction = { userId: string; subscriptionId: string; plan: string; periodEnd: string; step: ExpiryStep | "close_stale"; result?: string };
export type ExpirySummary = { checked: number; graceNotices: number; finalWarnings: number; downgraded: number; closedStale: number; skipped: number; actions: ExpiryAction[] };

const planName = (id: string) => PLANS.find((p) => p.id === id)?.name ?? id;
const day = (iso: string) => String(iso).slice(0, 10);

export async function runCryptoExpiry(admin: SupabaseClient, opts: { dryRun?: boolean; now?: Date } = {}): Promise<ExpirySummary> {
  const now = opts.now ?? new Date();
  const dryRun = !!opts.dryRun;
  const out: ExpirySummary = { checked: 0, graceNotices: 0, finalWarnings: 0, downgraded: 0, closedStale: 0, skipped: 0, actions: [] };

  const { data: subs, error } = await admin
    .from("subscriptions")
    .select("id, user_id, plan, current_period_end")
    .eq("provider", "crypto")
    .eq("status", "active")
    .not("current_period_end", "is", null)
    .lte("current_period_end", now.toISOString());
  if (error) throw new Error(`crypto expiry: could not read subscriptions (${error.message})`);
  if (!subs?.length) return out;

  const userIds = [...new Set(subs.map((s) => s.user_id as string))];
  const [{ data: allRows }, { data: profiles }, { data: events }] = await Promise.all([
    admin.from("subscriptions").select("id, user_id, created_at").in("user_id", userIds).order("created_at", { ascending: false }),
    admin.from("profiles").select("user_id, plan").in("user_id", userIds),
    admin.from("notification_events").select("user_id, notification_type, billing_period, created_at").in("user_id", userIds).in("notification_type", [NOTICE, FINAL]),
  ]);

  const newestByUser = new Map<string, string>();
  for (const r of allRows ?? []) if (!newestByUser.has(r.user_id)) newestByUser.set(r.user_id, r.id);
  const profilePlan = new Map((profiles ?? []).map((p) => [p.user_id as string, p.plan as string]));
  const eventAt = (userId: string, type: string, period: string) => {
    const e = (events ?? []).find((x) => x.user_id === userId && x.notification_type === type && x.billing_period === period);
    return e ? new Date(e.created_at) : null;
  };

  for (const sub of subs) {
    out.checked++;
    const periodEnd = String(sub.current_period_end);
    const period = day(periodEnd);
    try {
      // An older row left over from a previous payment method must not downgrade someone with a newer subscription.
      if (newestByUser.get(sub.user_id) !== sub.id) { out.skipped++; continue; }

      // The account is already on Free (for example moved down by hand in the admin panel): there is nothing left to
      // take away and nobody to warn, so just close the leftover subscription row quietly.
      const current = profilePlan.get(sub.user_id);
      if (current === "free") {
        const action: ExpiryAction = { userId: sub.user_id, subscriptionId: sub.id, plan: sub.plan, periodEnd, step: "close_stale" };
        out.actions.push(action);
        if (dryRun) { action.result = "dry run"; continue; }
        await admin.from("subscriptions").update({ status: "canceled", updated_at: now.toISOString() }).eq("id", sub.id).eq("status", "active");
        out.closedStale++; action.result = "closed (account already on Free)";
        continue;
      }
      // A plan set by hand that differs from what this row paid for is not ours to change.
      if (current !== sub.plan || sub.plan === "free") { out.skipped++; continue; }

      const noticeAt = eventAt(sub.user_id, NOTICE, period);
      const step = expiryStep({ periodEnd, now, noticeAt, finalSent: !!eventAt(sub.user_id, FINAL, period) });
      if (step === "running" || step === "in_grace") continue;
      const action: ExpiryAction = { userId: sub.user_id, subscriptionId: sub.id, plan: sub.plan, periodEnd, step };
      out.actions.push(action);
      if (dryRun) { action.result = "dry run"; continue; }

      let email: string | null = null;
      try { email = (await admin.auth.admin.getUserById(sub.user_id)).data.user?.email ?? null; } catch { /* in-app notice still goes out */ }
      const name = planName(sub.plan);
      // If the notice could not go out for a long time, never tell someone their last day is already in the past.
      const tomorrow = new Date(now.getTime() + 864e5).toISOString().slice(0, 10);
      const lastDay = [graceLastDay(periodEnd), tomorrow].sort().at(-1)!;

      if (step === "notify_grace") {
        await notify(admin, {
          userId: sub.user_id, email, type: NOTICE, category: "payment",
          title: "Your plan period has ended",
          message: `Your ${name} plan ended on ${period}. Everything stays on until the end of ${lastDay}. Renew by then to keep your plan.`,
          ctaLabel: "Renew my plan", ctaUrl: "/dashboard/billing/plans",
          mail: cryptoGraceEmail({ planName: name, endedOn: period, lastDay }),
          dedup: { billingPeriod: period, subscriptionId: sub.id },
        });
        out.graceNotices++; action.result = "notice sent";
      } else if (step === "final_warning") {
        await notify(admin, {
          userId: sub.user_id, email, type: FINAL, category: "payment",
          title: "Last day of your plan",
          message: `Today is the last day of your ${name} plan. Renew now to keep it; tomorrow your account moves to Free.`,
          ctaLabel: "Renew my plan", ctaUrl: "/dashboard/billing/plans",
          mail: cryptoGraceFinalEmail({ planName: name, lastDay: graceLastDay(periodEnd) }),
          dedup: { billingPeriod: period, subscriptionId: sub.id },
        });
        out.finalWarnings++; action.result = "final reminder sent";
      } else {
        // Mark it ended only if it is still unpaid: a payment that landed a moment ago renewed the same row.
        const { data: ended } = await admin.from("subscriptions")
          .update({ status: "canceled", updated_at: now.toISOString() })
          .eq("id", sub.id).eq("status", "active").lte("current_period_end", now.toISOString())
          .select("id");
        if (!ended?.length) { out.skipped++; action.result = "renewed meanwhile"; continue; }

        // Only move the profile down if it still shows the plan this subscription paid for. A plan changed by hand stays.
        let profileMoved = false;
        if (profilePlan.get(sub.user_id) === sub.plan) {
          const { data: moved } = await admin.from("profiles").update({ plan: "free" }).eq("user_id", sub.user_id).eq("plan", sub.plan).select("user_id");
          profileMoved = !!moved?.length;
        }
        if (profileMoved) {
          await notify(admin, {
            userId: sub.user_id, email, type: "subscription_expired", category: "payment",
            title: "Your plan has ended",
            message: `Your ${name} plan was not renewed, so your account is now on the Free plan. Your credits are kept. Renew any time to get your plan back.`,
            ctaLabel: "Renew my plan", ctaUrl: "/dashboard/billing/plans",
            mail: cryptoDowngradedEmail({ planName: name }),
          });
        }
        out.downgraded++; action.result = profileMoved ? "moved to Free" : "subscription closed, profile plan left as set";
        log.info("jobs", "Crypto subscription expired", { userId: sub.user_id, plan: sub.plan, periodEnd, profileMoved });
      }
    } catch (e) {
      out.skipped++;
      captureError(e, { category: "jobs", feature: "crypto-expiry", subscriptionId: sub.id });
    }
  }
  return out;
}
