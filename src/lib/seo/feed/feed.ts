/**
 * "Feed" delivery: a connected website that renders its articles from CreatorsForge instead of receiving them.
 * The website is a WordPress-site record with `metadata.feed = true` (no WordPress login exists or is needed).
 * CreatorsForge keeps the article, the image and the approval state; the website fetches the published ones from
 * /api/site-feed/<site id>. Pure helpers only (no network, no database) so they are fully unit-tested.
 */

export type FeedArticle = {
  /** Stable source id: the CreatorsForge article id. Never changes across retries or revisions. */
  id: string;
  /** Stable URL part: the article lives at /articles/<slug> and keeps it. */
  slug: string;
  title: string;
  seoTitle: string;
  description: string;
  section: string;
  publishedOn: string;
  updatedOn: string;
  image: string | null;
  imageAlt: string;
  bodyHtml: string;
  /** Bumped when an approved article is edited; IndexNow is notified once per revision. */
  revision: number;
};

export type FeedSiteRecord = { metadata?: Record<string, unknown> | null };

/** A connected site that renders its articles from CreatorsForge. */
export function isFeedSite(site: FeedSiteRecord | null | undefined): boolean {
  return site?.metadata?.feed === true;
}

export const FEED_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]{1,40}){0,12}$/;

export function feedSlug(raw: string): string {
  return raw.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
}

/** The site's own pages and slugs that an article must never take (kept in the site record). */
export function reservedSlugs(site: FeedSiteRecord): string[] {
  const list = site.metadata?.reserved_slugs;
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : [];
}

/** A slug nobody on this site uses yet (`taken` = slugs of its articles plus the site's own reserved ones). */
export function uniqueFeedSlug(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const root = feedSlug(wanted) || "article";
  if (!used.has(root)) return root;
  for (let n = 2; n < 100; n++) {
    const candidate = `${root.slice(0, 74)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${root.slice(0, 60)}-${Date.now()}`;
}

/** Links must be http(s) or site-relative; anything else (javascript:, data:, …) is removed, keeping the text. */
export function safeLinks(html: string): string {
  return html.replace(/<a\b([^>]*)>/gi, (whole, attrs: string) => {
    const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (!m) return whole;
    const href = (m[1] ?? m[2] ?? "").trim();
    return /^(https?:\/\/|\/|#|mailto:)/i.test(href) ? whole : "<a>";
  });
}

/** Defence in depth: the website sanitizes again with an allow-list before it renders anything. */
export function cleanBody(html: string): string {
  return safeLinks(
    html
      .replace(/<\s*(script|style|iframe|object|embed|form|link|meta|base)\b[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, "")
      .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
      .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
      .replace(/javascript:/gi, "")
  );
}

type ArticleRow = {
  id: string; slug: string | null; seo_title: string | null; h1: string | null; main_keyword: string | null;
  meta_description: string | null; excerpt: string | null; category: string | null; article_content: string | null;
  alt_text_json: unknown; published_at: string | null; updated_at: string | null;
  metadata: { featuredImageUrl?: string; revision?: number } | null;
};

const day = (iso: string | null) => (iso ?? "").slice(0, 10);

/** One published article in the feed shape, or null when it is not complete enough to publish. */
export function toFeedArticle(row: ArticleRow): FeedArticle | null {
  const slug = row.slug ?? "";
  const title = (row.seo_title || row.h1 || row.main_keyword || "").trim();
  const body = (row.article_content ?? "").trim();
  if (!FEED_SLUG_RE.test(slug) || !title || body.length < 200 || !row.published_at) return null;
  const alts = row.alt_text_json as { featured?: string } | string[] | null;
  const alt = (Array.isArray(alts) ? alts[0] : alts?.featured) || title;
  const image = row.metadata?.featuredImageUrl;
  return {
    id: row.id,
    slug,
    title,
    seoTitle: title,
    description: (row.meta_description || row.excerpt || "").replace(/\s+/g, " ").trim().slice(0, 300),
    section: (row.category || "Buying guides").slice(0, 60),
    publishedOn: day(row.published_at),
    updatedOn: day(row.updated_at) || day(row.published_at),
    image: typeof image === "string" && /^https:\/\//i.test(image) ? image : null,
    imageAlt: String(alt).slice(0, 200),
    bodyHtml: cleanBody(body),
    revision: Number.isInteger(row.metadata?.revision) && (row.metadata?.revision as number) > 0 ? (row.metadata?.revision as number) : 1,
  };
}

export type FeedDocument = { version: 1; site: string; generatedAt: string; articles: FeedArticle[] };

export function buildFeed(siteUrl: string, rows: ArticleRow[], now = new Date()): FeedDocument {
  const articles = rows.map(toFeedArticle).filter((a): a is FeedArticle => !!a)
    .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn) || a.slug.localeCompare(b.slug));
  return { version: 1, site: siteUrl.replace(/\/+$/, ""), generatedAt: now.toISOString(), articles };
}

/** The canonical public address of an article on its website. */
export function feedArticleUrl(siteUrl: string, slug: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/articles/${slug}`;
}
