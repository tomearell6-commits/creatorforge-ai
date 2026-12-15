import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildFeed, isFeedSite } from "@/lib/seo/feed/feed";

/**
 * The published articles of one connected website that renders its articles from CreatorsForge ("feed" delivery).
 * Public on purpose: it only ever contains articles that are already live on that website. Drafts, articles waiting
 * for approval, rejected and unpublished ones are never included. Other sites and other customers' data cannot be
 * reached: the id must belong to a site marked as a feed site, and the query is limited to that site's own articles.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = "id, slug, seo_title, h1, main_keyword, meta_description, excerpt, category, article_content, alt_text_json, published_at, updated_at, metadata";

export async function GET(_request: Request, ctx: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await ctx.params;
  const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!UUID.test(siteId)) return notFound();

  const admin = createAdminClient();
  const { data: site } = await admin.from("wordpress_sites").select("id, site_url, metadata").eq("id", siteId).maybeSingle();
  if (!site || !isFeedSite(site)) return notFound();

  const { data: rows, error } = await admin.from("seo_articles").select(COLUMNS)
    .eq("wordpress_site_id", siteId).eq("status", "published").not("published_at", "is", null)
    .order("published_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: "Unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });

  return NextResponse.json(buildFeed(site.site_url as string, rows ?? []), { headers: { "Cache-Control": "no-store" } });
}
