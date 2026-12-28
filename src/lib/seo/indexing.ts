import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CREATORSFORGE_INDEXNOW_KEY } from "./indexnow";
import type { SiteEntry } from "@/lib/gsc/sites";

export type IndexNowState = {
  /** Can we announce this site's pages to IndexNow right now? */
  connected: boolean;
  /** The wordpress_sites row that holds the key (null for CreatorsForge's own blog). */
  siteId: string | null;
  key: string | null;
  fileName: string | null;
  error: string | null;
  rankMath: boolean;
  builtIn: boolean;
};

const hostOf = (u: string) => { try { return new URL(u.startsWith("http") ? u : `https://${u}`).hostname.toLowerCase(); } catch { return ""; } };

/** IndexNow readiness of one website: its key, and whether it proved it owns the key file. */
export async function indexNowStateFor(supabase: SupabaseClient, site: SiteEntry): Promise<IndexNowState> {
  if (site.kind === "blog") {
    return { connected: true, siteId: null, key: CREATORSFORGE_INDEXNOW_KEY, fileName: null, error: null, rankMath: false, builtIn: true };
  }
  const { data } = await supabase.from("wordpress_sites").select("id, site_url, metadata");
  const row = (data ?? []).find((w) => hostOf(w.site_url as string) === site.host);
  if (!row) return { connected: false, siteId: null, key: null, fileName: null, error: null, rankMath: false, builtIn: false };
  const m = (row.metadata ?? {}) as { indexnow_key?: string; indexnow_verified_at?: string | null; indexnow_error?: string | null; rank_math?: boolean | null };
  return {
    connected: !!m.indexnow_verified_at && !!m.indexnow_key,
    siteId: row.id as string,
    key: m.indexnow_key ?? null,
    fileName: m.indexnow_key ? `${m.indexnow_key}.txt` : null,
    error: m.indexnow_error ?? null,
    rankMath: m.rank_math === true,
    builtIn: false,
  };
}

/** What the page needs about one website: look it up among the user's sites. */
export function pickSite(sites: SiteEntry[], host: unknown): SiteEntry | null {
  if (typeof host !== "string") return null;
  const h = host.toLowerCase();
  return sites.find((s) => s.host === h) ?? null;
}
