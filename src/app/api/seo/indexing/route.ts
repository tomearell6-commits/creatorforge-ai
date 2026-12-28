import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/admin";
import { apiError } from "@/lib/api/respond";
import { limitRequestAsync } from "@/lib/security/ratelimit";
import { gscConfigured, listSitemaps } from "@/lib/gsc/google";
import { resolveProperty } from "@/lib/gsc/resolve";
import { articlesFor, listSites } from "@/lib/gsc/sites";
import { discoverSitemaps } from "@/lib/seo/sitemap-fetch";
import { indexNowStateFor, pickSite } from "@/lib/seo/indexing";

/**
 * GET /api/seo/indexing            -> { configured, sites: [{ host, name, url, kind }] }
 * GET /api/seo/indexing?host=...   -> everything the Indexing page shows for one website:
 *   google    (connection, Search Console property, the sitemaps Google knows, may we submit?)
 *   sitemaps  (what the website itself serves)
 *   indexnow  (key + proof of ownership)
 *   last      (when we last announced pages to IndexNow)
 *   articles  (published pages, each with the last known "is it in Google?" answer)
 * Nothing here changes anything; it only reads.
 */
export const maxDuration = 60;

type Known = { verdict: string; state: string; lastCrawl: string | null; indexed: boolean };

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiError("Unauthorized", 401);
  const rl = await limitRequestAsync(request, "seo-indexing", 30, 60_000);
  if (!rl.ok) return apiError("Too many requests. Please wait a minute.", 429);

  const sites = await listSites(supabase, (await isPlatformAdmin()).ok);
  const hostParam = new URL(request.url).searchParams.get("host");
  if (!hostParam) return NextResponse.json({ configured: gscConfigured(), sites });

  const site = pickSite(sites, hostParam);
  if (!site) return apiError("That website is not one of your Autopilot sites.", 404);

  const admin = createAdminClient();
  const [found, resolved, articles, indexnow, lastRow] = await Promise.all([
    discoverSitemaps(site.url).catch(() => []),
    resolveProperty(admin, user.id, site.host),
    articlesFor(supabase, admin, site),
    indexNowStateFor(supabase, site),
    admin.from("gsc_cache").select("payload").eq("user_id", user.id).eq("kind", "ixlog").eq("cache_key", site.host).maybeSingle(),
  ]);

  let google: Record<string, unknown>;
  if (resolved.state === "ok") {
    const sm = await listSitemaps(resolved.token, resolved.property);
    google = {
      state: "ok", property: resolved.property, email: resolved.email, canSubmit: resolved.canSubmit,
      sitemaps: sm.ok ? sm.data : [], sitemapsError: sm.ok ? null : sm.message,
    };
  } else {
    google = { ...resolved };
  }

  // Last known "is it in Google?" answers, from the saved copies (no call to Google here).
  const urls = articles.slice(0, 50).map((a) => a.url);
  const known: Record<string, Known> = {};
  if (urls.length) {
    const { data } = await admin.from("gsc_cache").select("cache_key, payload, fetched_at").eq("user_id", user.id).eq("kind", "inspect").in("cache_key", urls);
    for (const r of data ?? []) known[r.cache_key as string] = { ...(r.payload as Known) };
  }

  return NextResponse.json({
    site, google, sitemaps: found, indexnow,
    last: (lastRow.data?.payload ?? null) as { at: string; count: number; scope: string; ok: boolean; message: string } | null,
    articles: articles.slice(0, 50).map((a) => ({ ...a, inGoogle: known[a.url] ?? null })),
  });
}
