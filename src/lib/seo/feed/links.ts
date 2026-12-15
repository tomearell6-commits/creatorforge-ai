import "server-only";
import { fetchWithTimeout } from "@/lib/http";

/**
 * Real pages of a feed website to link to from a new article. A feed website has no WordPress API to ask, so its own
 * sitemap is the list of pages; the link text comes from each address (/products/grains/wheat -> "Wheat").
 */
export function titleFromPath(path: string): string {
  const last = path.split("/").filter(Boolean).pop() ?? "";
  const words = last.replace(/\.[a-z]+$/i, "").split("-").filter(Boolean);
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

export function candidatesFromSitemap(xml: string, base: string): { url: string; title: string }[] {
  const host = new URL(base).host;
  const out: { url: string; title: string }[] = [];
  for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    let u: URL;
    try { u = new URL(m[1].trim()); } catch { continue; }
    if (u.host !== host || u.pathname === "/" || /\.(pdf|png|jpe?g|webp|txt|xml)$/i.test(u.pathname)) continue;
    const title = titleFromPath(u.pathname);
    if (title) out.push({ url: u.href, title });
  }
  return out.slice(0, 40);
}

export async function feedLinkCandidates(base: string): Promise<{ url: string; title: string }[]> {
  try {
    const res = await fetchWithTimeout(`${base.replace(/\/+$/, "")}/sitemap.xml`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; CreatorsForgeBot/1.0)" } }, 15_000);
    return res.ok ? candidatesFromSitemap(await res.text(), base) : [];
  } catch {
    return [];
  }
}
