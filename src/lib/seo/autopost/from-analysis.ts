/**
 * What daily posting takes from a website analysis, both when it is first switched on and
 * when the website is analysed again (server-only). Without the second part, a re-analysis
 * changes the dashboard but the daily articles keep being written from the old reading.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { filterNewTopics, type Topic } from "./topics";

export type AnalysisForPosting = {
  brand: unknown; competitors: unknown; keywords: unknown; gaps: unknown; plan: unknown; language?: string | null;
};

type PostingSettings = { niche: string | null; writer_rules: string | null };

export function cleanNiche(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const n = v.replace(/\s+/g, " ").trim();
  return n.length >= 3 && n.length <= 200 ? n : null;
}

const brandOf = (brand: unknown) => (brand ?? {}) as { niche?: string; summary?: string; rules?: unknown };

export function nicheFrom(brand: unknown): string {
  const b = brandOf(brand);
  return cleanNiche(b.niche || b.summary || "") ?? "";
}

export function rulesFrom(brand: unknown): string {
  const rules = brandOf(brand).rules;
  return Array.isArray(rules) ? rules.filter((r) => typeof r === "string").join("\n").slice(0, 1500) : "";
}

/** The plan in the shape the auto-poster's topic queue uses, plus the planned angle. */
export function topicsFrom(plan: unknown): (Topic & { angle: string })[] {
  const items = (Array.isArray(plan) ? plan : []) as { title?: string; keyword?: string; secondaryKeywords?: string[]; intent?: string; angle?: string }[];
  return items
    .filter((p) => p?.keyword)
    .map((p) => ({ keyword: p.keyword as string, title: p.title ?? (p.keyword as string), secondaryKeywords: p.secondaryKeywords ?? [], intent: p.intent ?? "informational", angle: p.angle ?? "" }));
}

export function researchFrom(a: AnalysisForPosting) {
  return {
    brand: a.brand,
    competitors: Array.isArray(a.competitors) ? a.competitors.slice(0, 6) : [],
    keywords: Array.isArray(a.keywords) ? a.keywords.slice(0, 20) : [],
    gaps: a.gaps ?? [],
  };
}

/**
 * The changes a fresh analysis makes to a site that is already posting. A niche or writer rules
 * the owner typed themselves (different from what the previous analysis gave) are kept.
 */
export function postingUpdate(site: PostingSettings, oldBrand: unknown, next: AnalysisForPosting, publishedTitles: string[]): Record<string, unknown> {
  const patch: Record<string, unknown> = { research: researchFrom(next), language: next.language || "en" };
  const current = (site.niche ?? "").trim();
  const ownNiche = !!current && current !== nicheFrom(oldBrand);
  const niche = nicheFrom(next.brand);
  if (!ownNiche && niche) patch.niche = niche;
  // With the owner's own niche, an empty queue makes the planner plan again from that niche and the new research.
  patch.topic_queue = ownNiche ? [] : filterNewTopics(topicsFrom(next.plan), publishedTitles);
  const rules = (site.writer_rules ?? "").trim();
  if (!rules || rules === rulesFrom(oldBrand).trim()) patch.writer_rules = rulesFrom(next.brand);
  return patch;
}

/** Bring every posting schedule made from this website up to date. Returns how many were updated. */
export async function syncPostingWithAnalysis(admin: SupabaseClient, projectId: string, userId: string, oldBrand: unknown, next: AnalysisForPosting): Promise<number> {
  const { data: sites, error } = await admin.from("seo_autopost_sites").select("id, niche, writer_rules").eq("project_id", projectId).eq("user_id", userId);
  if (error) throw new Error(error.message);
  for (const site of sites ?? []) {
    const { data: articles } = await admin.from("seo_articles").select("seo_title, main_keyword").eq("autopost_site_id", site.id as string).order("created_at", { ascending: false }).limit(150);
    const published = (articles ?? []).flatMap((a) => [a.seo_title, a.main_keyword]).filter((t): t is string => typeof t === "string" && !!t);
    const patch = postingUpdate(site as PostingSettings, oldBrand, next, published);
    const { error: upErr } = await admin.from("seo_autopost_sites").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", site.id as string);
    if (upErr) throw new Error(upErr.message);
  }
  return sites?.length ?? 0;
}
