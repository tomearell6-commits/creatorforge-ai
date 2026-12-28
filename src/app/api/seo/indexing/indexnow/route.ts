import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/admin";
import { apiError, readJsonBody } from "@/lib/api/respond";
import { limitRequestAsync } from "@/lib/security/ratelimit";
import { cacheSet } from "@/lib/gsc/google";
import { articlesFor, listSites } from "@/lib/gsc/sites";
import { submitToIndexNow } from "@/lib/seo/indexnow";
import { collectPageUrls, discoverSitemaps } from "@/lib/seo/sitemap-fetch";
import { indexNowStateFor, pickSite } from "@/lib/seo/indexing";

/**
 * POST /api/seo/indexing/indexnow  { host, scope: "recent" | "all" }
 *  recent: the articles published for this website (newest 100)
 *  all:    every page in the website's sitemap (up to 500)
 * Announces the pages to Bing, Yandex, Naver, Seznam and Yep through IndexNow. Only for a website whose key file we verified.
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiError("Unauthorized", 401);
  const rl = await limitRequestAsync(request, "seo-indexing-indexnow", 6, 10 * 60_000);
  if (!rl.ok) return apiError("You have just sent pages. Please wait a few minutes before sending again.", 429);

  const body = await readJsonBody<{ host?: string; scope?: string }>(request);
  const site = pickSite(await listSites(supabase, (await isPlatformAdmin()).ok), body?.host);
  if (!site) return apiError("That website is not one of your Autopilot sites.", 404);
  const scope = body?.scope === "all" ? "all" : "recent";

  const ix = await indexNowStateFor(supabase, site);
  if (!ix.connected || !ix.key) return apiError("IndexNow is not connected for this website yet. Set it up first (it takes about 2 minutes).", 400);

  const admin = createAdminClient();
  let urls: string[];
  if (scope === "recent") {
    urls = (await articlesFor(supabase, admin, site)).slice(0, 100).map((a) => a.url);
  } else {
    const found = await discoverSitemaps(site.url).catch(() => []);
    const first = found.find((f) => f.kind === "index") ?? found[0];
    if (!first) return apiError(`We couldn't find a sitemap on ${site.host}, so we can't list all its pages. Use "Latest articles" instead.`, 404);
    urls = await collectPageUrls(first.url, site.host, 500);
  }
  // IndexNow accepts only pages on the host the key file belongs to.
  const keyHost = new URL(site.url.startsWith("http") ? site.url : `https://${site.url}`).host;
  urls = [...new Set(urls)].filter((u) => { try { return new URL(u).host === keyHost; } catch { return false; } });
  if (urls.length === 0) return apiError("There are no pages to send yet.", 400);

  const result = await submitToIndexNow({ host: keyHost, key: ix.key, urls });
  const ok = result.status === "submitted";
  await cacheSet(admin, user.id, "ixlog", site.host, { at: new Date().toISOString(), count: urls.length, scope, ok, message: result.message });
  if (!ok) return apiError(result.message, result.httpStatus === 429 ? 429 : 502);
  return NextResponse.json({ ok: true, count: urls.length, message: result.message });
}
