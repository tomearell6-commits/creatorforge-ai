/**
 * Sitemap reading helpers. Pure functions only (no network), so they are easy to test.
 * The network side lives in sitemap-fetch.ts.
 */

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();

export type ParsedSitemap = { kind: "index" | "urlset" | "unknown"; locs: string[] };

/** The addresses inside a sitemap file. An "index" lists other sitemaps; a "urlset" lists pages. */
export function parseSitemapXml(xml: string, max = 50_000): ParsedSitemap {
  const head = xml.slice(0, 4000).toLowerCase();
  const kind = head.includes("<sitemapindex") ? "index" : head.includes("<urlset") ? "urlset" : "unknown";
  if (kind === "unknown") return { kind, locs: [] };
  const locs: string[] = [];
  const re = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && locs.length < max) {
    const v = decode(m[1]);
    if (/^https?:\/\//i.test(v)) locs.push(v);
  }
  return { kind, locs };
}

/** "Sitemap:" lines of a robots.txt. */
export function parseRobotsSitemaps(txt: string): string[] {
  const out: string[] = [];
  for (const line of txt.split(/\r?\n/)) {
    const m = /^\s*sitemap:\s*(\S+)/i.exec(line);
    if (m && /^https?:\/\//i.test(m[1])) out.push(m[1]);
  }
  return [...new Set(out)];
}

const strip = (h: string) => h.toLowerCase().replace(/^www\./, "");

/** Is this address on the same website (www or not)? */
export function sameSite(url: string, host: string): boolean {
  try { return strip(new URL(url).hostname) === strip(host); } catch { return false; }
}
