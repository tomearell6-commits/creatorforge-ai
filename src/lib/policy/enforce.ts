import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/send";
import { screenSite } from "@/lib/seo/policy-server";
import { policyMessage, type PolicyVerdict } from "@/lib/seo/policy";
import { violationMail, SUPPORT_EMAIL, type Stage } from "./emails";

/**
 * What happens to an account after the content check refuses something. The refusal itself happens at the call site;
 * this keeps count and tells the customer why. Two warnings, then the account goes to the owner for a ban decision
 * (serious cases go there at once). Nothing here bans anyone by itself, because keyword checks can be wrong.
 *
 * The count lives in audit_logs with NO user_id: row-level security lets a user read and delete only rows carrying
 * their own id, so they cannot erase their warnings (or forge one against someone else).
 */
const ONE_DAY = 24 * 3600_000;
const ACTION = "policy.violation";

const operators = () => (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);

export type Violation = { userId: string; where: string; subject: string; verdict: PolicyVerdict };

export async function recordViolation(admin: SupabaseClient, v: Violation): Promise<{ stage?: Stage }> {
  try {
    const { data: u } = await admin.auth.admin.getUserById(v.userId);
    const email = (u.user?.email ?? "").toLowerCase();
    // The platform's own team is never warned or queued for a ban.
    if (operators().includes(email)) return {};
    const { data: team } = await admin.from("admin_users").select("id").eq("user_id", v.userId).maybeSingle();
    if (team) return {};

    const { data: rows, error } = await admin.from("audit_logs").select("created_at, metadata")
      .is("user_id", null).eq("action", ACTION).eq("target_id", v.userId).order("created_at", { ascending: false }).limit(50);
    if (error) return {};
    const past = rows ?? [];
    const serious = v.verdict.severity === "serious";
    // One count a day, so retrying the same thing (or the daily auto-post) does not use up both warnings at once.
    const today = past.filter((r) => Date.now() - new Date(r.created_at as string).getTime() < ONE_DAY);
    if (today.length && (!serious || today.some((r) => (r.metadata as { severity?: string } | null)?.severity === "serious"))) return {};

    const number = past.length + 1;
    const stage: Stage = serious || number >= 3 ? "review" : number === 1 ? "warning-1" : "warning-2";
    const reason = v.verdict.reasons.join("; ") || "is not allowed by our content rules";
    const inserted = await admin.from("audit_logs").insert({
      user_id: null, action: ACTION, target_type: "user", target_id: v.userId,
      metadata: { where: v.where, subject: v.subject.slice(0, 300), reason, severity: v.verdict.severity ?? "grey", number, stage },
    });
    if (inserted.error) return {};

    if (email) {
      const m = violationMail(stage, v.subject.slice(0, 200), reason);
      await sendEmail({ to: email, subject: m.subject, html: m.html, text: m.text });
    }
    if (stage === "review") {
      const text = [
        "Review this account in Admin > Users.",
        `User: ${email || v.userId} (${v.userId})`,
        `What: ${v.subject}`,
        `Why: ${reason}`,
        `Where: ${v.where}`,
        `Violations so far: ${number}`,
        "Nothing has been banned; the decision is yours.",
      ].join("\n");
      for (const to of operators().length ? operators() : [SUPPORT_EMAIL]) {
        await sendEmail({ to, subject: "CreatorsForge: an account needs your ban decision", html: `<pre>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`, text });
      }
    }
    return { stage };
  } catch {
    return {}; // never let the bookkeeping break the refusal itself
  }
}

/** Screen a website for one customer: returns the refusal message (and records it), or null when the site is fine. */
export async function refuseSite(userId: string, siteUrl: string, where: string): Promise<string | null> {
  const verdict = await screenSite(siteUrl);
  if (!verdict.blocked) return null;
  await recordViolation(createAdminClient(), { userId, where, subject: siteUrl, verdict });
  return policyMessage(verdict);
}

/** The same bookkeeping for a refused article topic. */
export async function refuseTopic(userId: string, topic: string, where: string): Promise<void> {
  await recordViolation(createAdminClient(), {
    userId, where, subject: `the article topic "${topic.slice(0, 120)}"`,
    verdict: { blocked: true, severity: "serious", category: "drugs", reasons: ["is about obtaining illegal drugs"] },
  });
}
