import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchWithTimeout } from "@/lib/http";
import { submitToIndexNow, isValidIndexNowKey } from "@/lib/seo/indexnow";
import { captureError } from "@/lib/logger";
import { feedArticleUrl, isFeedSite } from "./feed";

/**
 * After a feed article is published (saved as live in CreatorsForge), prove it is really public on the website, then
 * tell IndexNow about that one address. Each step is recorded on its own, so a failed notification can be retried
 * without touching the (already verified) page, and a page that is not live yet is retried without notifying anyone.
 *
 * State lives in seo_articles.metadata.delivery:
 *   { revision, url, live: {at, sitemap}, indexnow: {status, http, at, revision, attempts, message}, attempts, state, lastError }
 */
export const MAX_CHECKS = 12; // roughly a day of hourly checks, then it is reported as failed
export const MAX_INDEXNOW_ATTEMPTS = 5;

export type Delivery = {
  state?: "awaiting_live" | "indexnow_retry" | "done" | "failed";
  revision?: number;
  url?: string;
  attempts?: number;
  lastError?: string | null;
  live?: { at: string; revision: number; sitemap: boolean; keyFile: boolean };
  indexnow?: { status: "submitted" | "failed"; http?: number; at: string; revision: number; attempts: number; message: string };
};

export type LiveCheck = { ok: boolean; reason?: string; sitemap?: boolean; keyFile?: boolean };

const UA = "Mozilla/5.0 (compatible; CreatorsForgeBot/1.0; +https://www.creatorsforge.io)";

async function fetchText(url: string): Promise<{ status: number; text: string }> {
  const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, "Cache-Control": "no-cache" }, redirect: "manual" }, 20_000);
  return { status: res.status, text: res.status === 200 ? await res.text() : "" };
}

/** The exact canonical address must answer 200 with its own canonical tag, be in the live sitemap, and the key file must match. */
export async function checkArticleLive(siteUrl: string, slug: string, indexNowKey: string): Promise<LiveCheck> {
  const base = siteUrl.replace(/\/+$/, "");
  const url = feedArticleUrl(base, slug);
  try {
    const page = await fetchText(url);
    if (page.status !== 200) return { ok: false, reason: `The article address answered HTTP ${page.status || "no response"}, not 200 yet.` };
    const canonical = /<link[^>]+rel=["']canonical["'][^>]*>/i.exec(page.text)?.[0] ?? "";
    if (!canonical.includes(`href="${url}"`)) return { ok: false, reason: "The article page does not carry its own canonical address yet." };
    const sitemap = await fetchText(`${base}/sitemap.xml`);
    const inSitemap = sitemap.status === 200 && sitemap.text.includes(`<loc>${url}</loc>`);
    if (!inSitemap) return { ok: false, sitemap: false, reason: "The article is not in the live sitemap yet." };
    const key = await fetchText(`${base}/${indexNowKey}.txt`);
    if (key.status !== 200 || key.text.trim() !== indexNowKey) return { ok: false, sitemap: true, keyFile: false, reason: "The IndexNow key file on the website does not match." };
    return { ok: true, sitemap: true, keyFile: true };
  } catch (e) {
    return { ok: false, reason: `The website could not be reached: ${e instanceof Error ? e.message : "network error"}.` };
  }
}

type ArticleForDelivery = {
  id: string; user_id: string; slug: string | null; status: string; seo_title: string | null; wordpress_site_id: string | null;
  autopost_site_id: string | null; metadata: (Record<string, unknown> & { delivery?: Delivery; revision?: number }) | null;
};

export type DeliveryOutcome = { state: NonNullable<Delivery["state"]>; message: string; url?: string; indexnowHttp?: number; skipped?: boolean };

/**
 * One pass for one article. Idempotent: repeating it for the same revision never submits to IndexNow twice
 * (only a failed submission is retried), and it never changes the article's address.
 */
export async function processFeedDelivery(admin: SupabaseClient, articleId: string): Promise<DeliveryOutcome | null> {
  const { data: art } = await admin.from("seo_articles").select("id, user_id, slug, status, seo_title, wordpress_site_id, autopost_site_id, metadata").eq("id", articleId).maybeSingle();
  const a = art as ArticleForDelivery | null;
  if (!a || !a.wordpress_site_id) return null;
  if (a.status !== "published" || !a.slug) return { state: "done", message: "Not published, so nothing to verify or announce.", skipped: true };

  const { data: site } = await admin.from("wordpress_sites").select("site_url, metadata").eq("id", a.wordpress_site_id).maybeSingle();
  if (!site || !isFeedSite(site)) return null;
  const meta = (site.metadata ?? {}) as { indexnow_key?: string };
  const key = meta.indexnow_key ?? "";
  const siteUrl = (site.site_url as string).replace(/\/+$/, "");
  const url = feedArticleUrl(siteUrl, a.slug);
  const revision = Number.isInteger(a.metadata?.revision) ? (a.metadata?.revision as number) : 1;
  const d: Delivery = { ...(a.metadata?.delivery ?? {}), revision, url };
  const nowIso = new Date().toISOString();

  const save = async (patch: Partial<Delivery>, message?: string): Promise<void> => {
    const next = { ...d, ...patch };
    await admin.from("seo_articles").update({ metadata: { ...(a.metadata ?? {}), delivery: next }, updated_at: nowIso }).eq("id", a.id);
    if (message) await admin.from("seo_autopost_log").update({ message, post_url: url }).eq("article_id", a.id).in("status", ["published", "drafted"]);
  };

  // Already announced for this revision: nothing to do (a repeated job must not notify again).
  if (d.indexnow?.status === "submitted" && d.indexnow.revision === revision) {
    return { state: "done", message: "Already live and announced.", url, indexnowHttp: d.indexnow.http, skipped: true };
  }
  if (!isValidIndexNowKey(key)) {
    await save({ state: "failed", lastError: "The website has no IndexNow key saved." }, "Live, but IndexNow is not set up for this website.");
    return { state: "failed", message: "The website has no IndexNow key saved.", url };
  }

  // 1) The page. Verified once per revision; a later IndexNow retry does not repeat it.
  if (!(d.live && d.live.revision === revision)) {
    const check = await checkArticleLive(siteUrl, a.slug, key);
    const attempts = (d.attempts ?? 0) + 1;
    if (!check.ok) {
      const failed = attempts >= MAX_CHECKS;
      const reason = check.reason ?? "The article is not live yet.";
      await save({ state: failed ? "failed" : "awaiting_live", attempts, lastError: reason },
        failed ? `The article could not be confirmed on your website: ${reason}` : "Saved. Waiting for your website to show it.");
      return { state: failed ? "failed" : "awaiting_live", message: reason, url };
    }
    d.live = { at: nowIso, revision, sitemap: true, keyFile: true };
    d.attempts = attempts;
  }

  // 2) The notification: exactly this one address.
  const prior = d.indexnow?.revision === revision ? d.indexnow.attempts : 0;
  const result = await submitToIndexNow({ host: new URL(siteUrl).host, key, urls: [url] });
  if (result.status === "submitted") {
    await save({
      state: "done", lastError: null,
      indexnow: { status: "submitted", http: result.httpStatus, at: nowIso, revision, attempts: prior + 1, message: result.message },
    }, `Live and verified. IndexNow answered HTTP ${result.httpStatus}.`);
    return { state: "done", message: result.message, url, indexnowHttp: result.httpStatus };
  }
  const attempts = prior + 1;
  const giveUp = attempts >= MAX_INDEXNOW_ATTEMPTS;
  await save({
    state: giveUp ? "failed" : "indexnow_retry", lastError: result.message,
    indexnow: { status: "failed", http: result.httpStatus, at: nowIso, revision, attempts, message: result.message },
  }, `Live and verified, but ${result.message}${giveUp ? "" : " It will be tried again."}`);
  return { state: giveUp ? "failed" : "indexnow_retry", message: result.message, url, indexnowHttp: result.httpStatus };
}

/** Every published feed article that is not finished yet (page not confirmed, or notification to retry). */
export async function sweepFeedDeliveries(admin: SupabaseClient): Promise<{ checked: number; done: number }> {
  const { data: sites } = await admin.from("wordpress_sites").select("id, metadata").limit(200);
  const feedIds = (sites ?? []).filter((s) => isFeedSite(s)).map((s) => s.id as string);
  if (!feedIds.length) return { checked: 0, done: 0 };
  const { data: rows } = await admin.from("seo_articles").select("id, metadata").in("wordpress_site_id", feedIds).eq("status", "published").order("published_at", { ascending: false }).limit(200);
  let checked = 0, done = 0;
  for (const r of rows ?? []) {
    const m = r.metadata as { delivery?: Delivery; revision?: number } | null;
    const revision = Number.isInteger(m?.revision) ? (m?.revision as number) : 1;
    // Finished or given up for THIS revision; a newly approved revision is picked up again.
    if ((m?.delivery?.state === "done" || m?.delivery?.state === "failed") && m.delivery.revision === revision) continue;
    checked++;
    try {
      const out = await processFeedDelivery(admin, r.id as string);
      if (out?.state === "done") done++;
    } catch (e) {
      captureError(e, { category: "jobs", feature: "feed-delivery", articleId: r.id });
    }
    if (checked >= 20) break;
  }
  return { checked, done };
}
