import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/admin";
import { apiError, readJsonBody } from "@/lib/api/respond";
import { limitRequestAsync } from "@/lib/security/ratelimit";
import { submitSitemap } from "@/lib/gsc/google";
import { resolveProperty } from "@/lib/gsc/resolve";
import { listSites } from "@/lib/gsc/sites";
import { discoverSitemaps } from "@/lib/seo/sitemap-fetch";
import { sameSite } from "@/lib/seo/sitemap";
import { pickSite } from "@/lib/seo/indexing";
import { log } from "@/lib/logger";

/**
 * POST /api/seo/indexing/sitemap  { host, sitemapUrl? }
 * Tells Google where this website's sitemap is (Search Console "Sitemaps"). It never touches anything else.
 * Needs the user's Google connection to hold the wider permission; otherwise answers state "needs_write".
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiError("Unauthorized", 401);
  const rl = await limitRequestAsync(request, "seo-indexing-sitemap", 10, 60_000);
  if (!rl.ok) return apiError("Too many requests. Please wait a minute.", 429);

  const body = await readJsonBody<{ host?: string; sitemapUrl?: string }>(request);
  const site = pickSite(await listSites(supabase, (await isPlatformAdmin()).ok), body?.host);
  if (!site) return apiError("That website is not one of your Autopilot sites.", 404);

  const admin = createAdminClient();
  const r = await resolveProperty(admin, user.id, site.host);
  if (r.state !== "ok") return NextResponse.json({ ...r });
  if (!r.canSubmit) return NextResponse.json({ state: "needs_write", email: r.email });

  let sitemapUrl = typeof body?.sitemapUrl === "string" ? body.sitemapUrl.trim() : "";
  if (sitemapUrl) {
    if (!/^https?:\/\//i.test(sitemapUrl) || !sameSite(sitemapUrl, site.host)) return apiError("That sitemap is not on this website.", 400);
  } else {
    const found = await discoverSitemaps(site.url).catch(() => []);
    // Prefer an index (it covers every other sitemap); otherwise the first one found.
    sitemapUrl = (found.find((f) => f.kind === "index") ?? found[0])?.url ?? "";
    if (!sitemapUrl) return apiError(`We couldn't find a sitemap on ${site.host}. Most WordPress sites have one at /sitemap.xml or /wp-sitemap.xml; make sure it opens in a browser, then try again.`, 404);
  }

  const res = await submitSitemap(r.token, r.property, sitemapUrl);
  if (!res.ok) {
    log.warn("api", "Google sitemap submit failed", { status: res.status });
    const why = res.status === 403
      ? "Google says this connection is not allowed to submit sitemaps for that website. The Google account must be an owner of the property in Search Console, and it must have allowed sitemap submission."
      : res.message;
    return apiError(why, res.status === 403 ? 403 : 502);
  }
  return NextResponse.json({ state: "ok", sitemapUrl, property: r.property });
}
