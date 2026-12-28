import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/admin";
import { apiError, readJsonBody } from "@/lib/api/respond";
import { limitRequestAsync } from "@/lib/security/ratelimit";
import { addProperty, getVerificationTag, submitSitemap, tokenFor, verifyWebsite, type Connection } from "@/lib/gsc/google";
import { hasSetupScope, pageHasVerification, verificationContent } from "@/lib/gsc/scope";
import { listSites } from "@/lib/gsc/sites";
import { discoverSitemaps, fetchPublicText } from "@/lib/seo/sitemap-fetch";
import { pickSite } from "@/lib/seo/indexing";
import { log } from "@/lib/logger";

/**
 * Set a website up in Google Search Console for the user, so they never have to open Search Console.
 *  POST { host, step: "tag" }    -> the one tag Google wants in the website's home page
 *  POST { host, step: "verify" } -> once the tag is there: Google verifies ownership, we add the website
 *                                   to the user's Search Console and send its sitemap
 * Needs the user to have allowed "automatic setup" (the extra Google permissions). The tag is the only
 * manual step: we cannot edit someone else's website.
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiError("Unauthorized", 401);
  const rl = await limitRequestAsync(request, "seo-indexing-setup", 12, 60_000);
  if (!rl.ok) return apiError("Too many requests. Please wait a minute.", 429);

  const body = await readJsonBody<{ host?: string; step?: string }>(request);
  const site = pickSite(await listSites(supabase, (await isPlatformAdmin()).ok), body?.host);
  if (!site) return apiError("That website is not one of your Autopilot sites.", 404);
  const step = body?.step === "verify" ? "verify" : "tag";

  let origin: string;
  try { origin = new URL(site.url.startsWith("http") ? site.url : `https://${site.url}`).origin; } catch { return apiError("This website's address is not valid.", 400); }

  const admin = createAdminClient();
  const { data: conns } = await admin.from("gsc_connections").select("*").eq("user_id", user.id).order("created_at", { ascending: true });
  const conn = ((conns ?? []) as Connection[]).find((c) => c.status === "connected" && hasSetupScope(c.scope));
  if (!conn) return NextResponse.json({ state: "needs_setup_permission" });
  const t = await tokenFor(admin, conn);
  if ("error" in t) return NextResponse.json({ state: "reconnect", message: t.error });

  const tag = await getVerificationTag(t.token, origin);
  if (!tag.ok) {
    log.warn("api", "Google verification tag failed", { status: tag.status });
    return apiError(tag.status === 403 ? "Google did not allow this. Allow automatic setup again, and make sure the Site Verification API is turned on for this app." : tag.message, tag.status === 403 ? 403 : 502);
  }
  const content = verificationContent(tag.data);
  if (!content) return apiError("Google gave an unexpected answer. Please try again.", 502);
  if (step === "tag") return NextResponse.json({ state: "ok", tag: tag.data, origin, email: conn.google_email });

  // 1. Is the tag really on the home page? (A clear answer here beats a vague one from Google.)
  const html = await fetchPublicText(`${origin}/`);
  if (!html) return NextResponse.json({ state: "unreachable", message: `We couldn't open ${origin}. Check that the website is online, then try again.` });
  if (!pageHasVerification(html, content)) {
    return NextResponse.json({ state: "tag_missing", message: "The tag is not on your home page yet. If you just added it, clear your site's cache (caching plugins keep the old page) and try again in a minute." });
  }

  // 2. Google verifies ownership.
  const v = await verifyWebsite(t.token, origin);
  if (!v.ok) {
    return NextResponse.json({ state: "not_verified", message: v.status === 400 ? "Google could not see the tag yet. Clear your site's cache and try again in a minute or two." : v.message });
  }

  // 3. Add the website to the user's Search Console, and tell Google about the sitemap.
  const add = await addProperty(t.token, `${origin}/`);
  if (!add.ok) return NextResponse.json({ state: "verified_not_added", message: `Google verified your website, but could not add it to Search Console: ${add.message}` });
  await admin.from("gsc_cache").delete().eq("user_id", user.id).eq("kind", "props");

  let sitemap: string | null = null;
  const found = await discoverSitemaps(site.url).catch(() => []);
  const pick = found.find((f) => f.kind === "index") ?? found[0];
  if (pick) { const s = await submitSitemap(t.token, `${origin}/`, pick.url); if (s.ok) sitemap = pick.url; }

  return NextResponse.json({ state: "ok", property: `${origin}/`, sitemap });
}
