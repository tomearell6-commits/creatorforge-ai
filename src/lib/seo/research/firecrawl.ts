/**
 * Minimal Firecrawl client for the SEO research engine: read a page, and search the web
 * (real search-engine results = what actually ranks). Server-only. Returns null/[] on any
 * failure so one bad page never sinks a whole analysis.
 */
import { fetchWithTimeout } from "@/lib/http";

// v2: Firecrawl removed v1 (HTTP 410) in December 2026.
const BASE = "https://api.firecrawl.dev/v2";

/** The page-reading SERVICE failed (our account or their API), as opposed to the website being unreadable. */
export class ReaderUnavailableError extends Error {
  constructor(public status: number) {
    super("Our page-reading service is unavailable right now. This is a problem on our side, not with your website. Please try again later — no credits were charged.");
    this.name = "ReaderUnavailableError";
  }
}
const SERVICE_STATUSES = new Set([401, 402, 403, 404, 410, 429]);

export function hasFirecrawl(): boolean {
  return !!process.env.FIRECRAWL_API_KEY;
}

async function post(path: string, body: unknown, ms: number, onStatus?: (status: number) => void): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchWithTimeout(
      `${BASE}${path}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      ms
    );
    if (!res.ok) {
      console.error(`[firecrawl] ${path} answered HTTP ${res.status}`);
      onStatus?.(res.status);
      return null;
    }
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export type Scraped = { url: string; title: string; description: string; markdown: string; links: string[] };

/**
 * Read one public page as markdown (+ its links). `full` also keeps the navigation and
 * footer, which is what you want on a homepage to discover the site's key pages.
 */
export async function fcScrape(url: string, opts: { full?: boolean; strict?: boolean } = {}): Promise<Scraped | null> {
  let failed = 0;
  // maxAge 0 = read the page as it is now (v2 would otherwise serve a copy up to two days old).
  const j = await post("/scrape", { url, formats: ["markdown", "links"], onlyMainContent: !opts.full, maxAge: 0 }, 45_000, (s) => { failed = s; });
  // strict (the home page of an analysis): say when it is the service that failed, not the website.
  if (opts.strict && SERVICE_STATUSES.has(failed)) throw new ReaderUnavailableError(failed);
  const d = j?.data as { markdown?: string; links?: string[]; metadata?: { title?: string | string[]; description?: string | string[] } } | undefined;
  if (!d || !d.markdown) return null;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  return {
    url,
    title: first(d.metadata?.title),
    description: first(d.metadata?.description),
    markdown: d.markdown,
    links: Array.isArray(d.links) ? d.links : [],
  };
}

export type SerpHit = { url: string; title: string; description: string };

/** Real web-search results for a query, in ranking order. */
export async function fcSearch(query: string, opts: { limit?: number; country?: string } = {}): Promise<SerpHit[]> {
  const body: Record<string, unknown> = { query, limit: opts.limit ?? 8 };
  if (opts.country) body.country = opts.country;
  const j = await post("/search", body, 45_000);
  const data = (j?.data as { web?: { url?: string; title?: string; description?: string }[] } | undefined)?.web ?? [];
  return data
    .filter((r) => r.url)
    .map((r) => ({ url: r.url as string, title: r.title ?? "", description: r.description ?? "" }));
}
