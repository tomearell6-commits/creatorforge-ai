import "server-only";
import { fetchWithTimeout } from "@/lib/http";
import { validateAuditUrl } from "@/lib/seo-audit/ssrf";
import { parseRobotsSitemaps, parseSitemapXml, sameSite, type ParsedSitemap } from "./sitemap";

const UA = { "User-Agent": "Mozilla/5.0 (compatible; CreatorsForgeBot/1.0)" };

async function getText(url: string, ms = 10_000): Promise<string | null> {
  const safe = await validateAuditUrl(url);
  if (!safe.ok) return null;
  try {
    const res = await fetchWithTimeout(url, { headers: UA }, ms);
    if (!res.ok) return null;
    return (await res.text()).slice(0, 5_000_000);
  } catch { return null; }
}

/** The text of a public web page (blocked for private addresses), or null. */
export const fetchPublicText = getText;

export type FoundSitemap = { url: string; kind: "index" | "urlset"; count: number };

/** The sitemaps a website really serves: those its robots.txt names, then the usual file names. */
export async function discoverSitemaps(siteUrl: string): Promise<FoundSitemap[]> {
  let base: URL;
  try { base = new URL(siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`); } catch { return []; }
  const origin = base.origin;
  const robots = await getText(`${origin}/robots.txt`, 8_000);
  const candidates = [
    ...(robots ? parseRobotsSitemaps(robots).filter((u) => sameSite(u, base.hostname)) : []),
    `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`,
  ];
  const found: FoundSitemap[] = [];
  for (const url of [...new Set(candidates)].slice(0, 6)) {
    const xml = await getText(url);
    if (!xml) continue;
    const p = parseSitemapXml(xml);
    if (p.kind === "unknown") continue;
    found.push({ url, kind: p.kind, count: p.locs.length });
    if (found.length >= 3) break;
  }
  return found;
}

/** Page addresses on this website, read from a sitemap (following an index into its child sitemaps). */
export async function collectPageUrls(sitemapUrl: string, host: string, limit = 500): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = async (url: string, depth: number) => {
    if (seen.has(url) || out.length >= limit || depth > 2) return;
    seen.add(url);
    const xml = await getText(url);
    if (!xml) return;
    const p: ParsedSitemap = parseSitemapXml(xml);
    if (p.kind === "urlset") {
      for (const u of p.locs) { if (out.length >= limit) break; if (sameSite(u, host)) out.push(u); }
    } else if (p.kind === "index") {
      for (const child of p.locs.filter((u) => sameSite(u, host)).slice(0, 8)) await visit(child, depth + 1);
    }
  };
  await visit(sitemapUrl, 0);
  return [...new Set(out)];
}
