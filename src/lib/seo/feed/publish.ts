import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchWithTimeout } from "@/lib/http";
import { feedArticleUrl, isFeedSite, reservedSlugs, uniqueFeedSlug } from "./feed";
import { processFeedDelivery, type DeliveryOutcome } from "./deliver";

/**
 * Publishing to a feed website means: the article becomes "published" in CreatorsForge (that is what puts it in the
 * website's feed), it gets a stable address, credits are taken, and the delivery check starts. Used by Autopilot
 * (automatic mode) and by the owner's approval (review mode), so both behave the same.
 */
export type FeedPublishResult = { ok: true; url: string; slug: string; articleId: string } | { ok: false; error: string };

export async function publishToFeed(admin: SupabaseClient, a: { articleId: string; charge: number; reason: string }): Promise<FeedPublishResult> {
  const { data: art } = await admin.from("seo_articles").select("id, user_id, slug, h1, seo_title, wordpress_site_id, autopost_site_id, metadata, status").eq("id", a.articleId).maybeSingle();
  if (!art || !art.wordpress_site_id) return { ok: false, error: "Article not found." };
  const { data: site } = await admin.from("wordpress_sites").select("site_url, metadata").eq("id", art.wordpress_site_id).maybeSingle();
  if (!site || !isFeedSite(site)) return { ok: false, error: "This website does not take articles from CreatorsForge." };

  // A stable address: unique among this website's own articles and the pages it already has.
  const { data: others } = await admin.from("seo_articles").select("slug").eq("wordpress_site_id", art.wordpress_site_id).neq("id", art.id).not("slug", "is", null);
  const slug = uniqueFeedSlug((art.slug as string | null) || (art.seo_title as string | null) || "article", [...(others ?? []).map((r) => r.slug as string), ...reservedSlugs(site)]);
  const url = feedArticleUrl(site.site_url as string, slug);
  const nowIso = new Date().toISOString();
  const metadata = (art.metadata ?? {}) as Record<string, unknown> & { revision?: number };
  const revision = Number.isInteger(metadata.revision) ? (metadata.revision as number) : 1;

  const { error } = await admin.from("seo_articles").update({
    slug, status: "published", published_at: nowIso, updated_at: nowIso,
    metadata: { ...metadata, revision, delivery: { state: "awaiting_live", revision, url, attempts: 0 } },
  }).eq("id", art.id);
  if (error) return { ok: false, error: `Could not publish the article: ${error.message}` };

  await admin.from("wordpress_publish_history").insert({
    user_id: art.user_id, article_id: art.id, wordpress_site_id: art.wordpress_site_id, status: "published", wordpress_post_id: String(art.id), post_url: url, published_at: nowIso,
  });
  if (a.charge > 0) await admin.rpc("wallet_adjust", { p_user: art.user_id, p_amount: -a.charge, p_type: "publishing", p_reason: a.reason });
  return { ok: true, url, slug, articleId: art.id as string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Right after publishing, give the website a moment to pick the article up (it re-reads its feed every ~20 seconds), then
 * verify and notify. Stops early when the page is live; whatever is left is finished by the hourly sweep.
 */
export async function deliverSoon(admin: SupabaseClient, articleId: string, opts: { startedAt: number; budgetMs?: number } = { startedAt: Date.now() }): Promise<DeliveryOutcome | null> {
  const budget = opts.budgetMs ?? 240_000;
  let out: DeliveryOutcome | null = null;
  for (let i = 0; i < 3; i++) {
    if (Date.now() - opts.startedAt + 35_000 > budget) break;
    await sleep(i === 0 ? 30_000 : 25_000);
    out = await processFeedDelivery(admin, articleId);
    if (!out || out.state !== "awaiting_live") break;
  }
  return out;
}

/** Fetch the picture an article was written with, for the rare caller that needs the bytes. */
export async function fetchImage(url: string): Promise<{ data: Uint8Array; contentType: string } | null> {
  try {
    const r = await fetchWithTimeout(url, {}, 30_000);
    return r.ok ? { data: new Uint8Array(await r.arrayBuffer()), contentType: r.headers.get("content-type") || "image/jpeg" } : null;
  } catch {
    return null;
  }
}
