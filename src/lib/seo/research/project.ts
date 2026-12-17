/**
 * Runs a website analysis in the background and saves it onto the seo_projects row, with
 * live progress text the dashboard shows. Credits are charged only when the analysis
 * succeeds. Uses the service-role client (it runs after the HTTP response has been sent).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { captureError } from "@/lib/logger";
import { analyzeWebsite } from "./analyze";
import { readConnectedWordPress } from "./wp-read";
import { PolicyBlockedError } from "@/lib/seo/policy";
import { recordViolation } from "@/lib/policy/enforce";
import { SEO_ANALYSIS_CREDITS } from "@/lib/seo/autopost/limits";
import { syncPostingWithAnalysis } from "@/lib/seo/autopost/from-analysis";

export async function runProjectAnalysis(admin: SupabaseClient, projectId: string, userId: string, origin: string): Promise<void> {
  const progress = async (text: string) => {
    await admin.from("seo_projects").update({ progress: text, updated_at: new Date().toISOString() }).eq("id", projectId).then(() => {}, () => {});
  };
  try {
    // What the previous analysis said, to tell the owner's own posting settings apart from copied ones.
    const { data: before } = await admin.from("seo_projects").select("brand").eq("id", projectId).maybeSingle();
    const r = await analyzeWebsite(origin, progress, { ownSite: () => readConnectedWordPress(admin, userId, origin) });
    const now = new Date().toISOString();
    const { error } = await admin.from("seo_projects").update({
      status: "ready", progress: null, error: null, name: r.brand.name || new URL(origin).hostname,
      brand: r.brand, competitors: r.competitors, keywords: r.keywords, gaps: r.gaps, plan: r.plan,
      language: r.brand.language || "en", analyzed_at: now, updated_at: now,
    }).eq("id", projectId);
    if (error) throw new Error(error.message);
    await admin.rpc("wallet_adjust", { p_user: userId, p_amount: -SEO_ANALYSIS_CREDITS, p_type: "generation", p_reason: "seo_website_analysis" });
    // A site that already posts daily from this website writes from the new analysis from now on.
    // The analysis itself succeeded, so a problem here is logged and does not mark it failed.
    await syncPostingWithAnalysis(admin, projectId, userId, before?.brand, { brand: r.brand, competitors: r.competitors, keywords: r.keywords, gaps: r.gaps, plan: r.plan, language: r.brand.language })
      .catch((e) => captureError(e, { category: "jobs", feature: "seo-analysis-sync", projectId }));
  } catch (e) {
    if (!(e instanceof PolicyBlockedError)) captureError(e, { category: "jobs", feature: "seo-analysis", projectId });
    if (e instanceof PolicyBlockedError && e.verdict) await recordViolation(admin, { userId, where: "website analysis", subject: origin, verdict: e.verdict });
    const message = e instanceof Error ? e.message : "The analysis failed.";
    // Technical notes (if any) go into a field the dashboard does not show, so support can see what the model returned.
    const diag = (e as { diag?: string[] } | null)?.diag;
    await admin.from("seo_projects").update({
      status: "failed", progress: null, error: message.slice(0, 300), updated_at: new Date().toISOString(),
      ...(diag && diag.length ? { gaps: [`diagnostic: ${diag.join(" | ").slice(0, 3000)}`] } : {}),
    }).eq("id", projectId);
  }
}
