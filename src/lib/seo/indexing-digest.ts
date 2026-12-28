import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheSet, inspectUrl, type Inspection } from "@/lib/gsc/google";
import { resolveProperty } from "@/lib/gsc/resolve";
import { dueForFollowUp, explainState, type SiteGroup } from "./indexing-digest-core";

const FRESH_MS = 12 * 60 * 60_000;
const MAX_SITES = 5;

const hostOf = (u: string) => { try { return new URL(u.startsWith("http") ? u : `https://${u}`).hostname.toLowerCase(); } catch { return ""; } };

/**
 * The pages of ONE user that have been live a week or more and that Google reports as not indexed.
 * Quota-friendly: a page found indexed once is never asked about again, answers under 12 hours old are reused,
 * and at most `budget` new questions go to Google per user. A page whose status could not be read is left out,
 * so an email never claims something we are not sure of.
 */
export async function buildIndexingDigest(admin: SupabaseClient, userId: string, budget = 20): Promise<{ groups: SiteGroup[]; asked: number }> {
  const { data: autos } = await admin.from("seo_autopost_sites").select("id, wordpress_site_id").eq("user_id", userId);
  const wpIds = [...new Set((autos ?? []).map((a) => a.wordpress_site_id as string).filter(Boolean))];
  if (!wpIds.length) return { groups: [], asked: 0 };
  const { data: wps } = await admin.from("wordpress_sites").select("id, site_name, site_url").eq("user_id", userId).in("id", wpIds);

  const sites = new Map<string, { name: string; wp: string[] }>();
  for (const w of wps ?? []) {
    const host = hostOf(w.site_url as string);
    if (!host) continue;
    const cur = sites.get(host) ?? { name: (w.site_name as string) || host, wp: [] };
    cur.wp.push(w.id as string);
    sites.set(host, cur);
  }

  const groups: SiteGroup[] = [];
  let asked = 0;
  const now = Date.now();

  for (const [host, site] of [...sites].slice(0, MAX_SITES)) {
    const r = await resolveProperty(admin, userId, host);
    if (r.state !== "ok") continue; // no Google access for this site: nothing reliable to say

    const autoIds = (autos ?? []).filter((a) => site.wp.includes(a.wordpress_site_id as string)).map((a) => a.id as string);
    const { data: logs } = await admin.from("seo_autopost_log").select("title, post_url, created_at")
      .eq("user_id", userId).in("site_id", autoIds).eq("status", "published").not("post_url", "is", null)
      .order("created_at", { ascending: false }).limit(100);
    const due = dueForFollowUp((logs ?? []).map((l) => ({ title: (l.title as string) || (l.post_url as string), url: l.post_url as string, publishedAt: l.created_at as string })), now);
    if (!due.length) continue;

    const { data: cached } = await admin.from("gsc_cache").select("cache_key, payload, fetched_at")
      .eq("user_id", userId).eq("kind", "inspect").in("cache_key", due.map((p) => p.url));
    const known = new Map<string, { p: Inspection; at: number }>();
    for (const c of cached ?? []) known.set(c.cache_key as string, { p: c.payload as Inspection, at: new Date(c.fetched_at as string).getTime() });

    const pages: SiteGroup["pages"] = [];
    const ask: typeof due = [];
    for (const p of due) {
      const k = known.get(p.url);
      if (k?.p.indexed) continue;                              // indexed once: done
      if (k && now - k.at <= FRESH_MS) { pages.push({ title: p.title, url: p.url, days: p.days, state: k.p.state, why: explainState(k.p.state) }); continue; }
      if (asked + ask.length < budget) ask.push(p);
    }

    for (let i = 0; i < ask.length; i += 5) {
      await Promise.all(ask.slice(i, i + 5).map(async (p) => {
        asked++;
        const res = await inspectUrl(r.token, r.property, p.url);
        if (!res.ok) return;                                   // unknown: say nothing
        await cacheSet(admin, userId, "inspect", p.url, res.data);
        if (!res.data.indexed) pages.push({ title: p.title, url: p.url, days: p.days, state: res.data.state, why: explainState(res.data.state) });
      }));
    }
    if (pages.length) groups.push({ site: site.name, pages: pages.sort((a, b) => a.days - b.days) });
  }
  return { groups, asked };
}
