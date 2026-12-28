/** Google Search Console permissions. Reading is the default; submitting a sitemap needs the wider one, asked for only when the user chooses. */
export const GSC_READ_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_WRITE_SCOPE = "https://www.googleapis.com/auth/webmasters";

/** Did Google grant the permission that allows submitting sitemaps? */
export function hasWriteScope(scope: string | null | undefined): boolean {
  return (scope ?? "").split(/\s+/).includes(GSC_WRITE_SCOPE);
}

export type SitemapStatus = {
  path: string; lastSubmitted: string | null; lastDownloaded: string | null;
  pending: boolean; errors: number; warnings: number; submitted: number;
};

type RawSitemap = {
  path?: string; lastSubmitted?: string; lastDownloaded?: string; isPending?: boolean;
  errors?: string | number; warnings?: string | number; contents?: { submitted?: string | number }[];
};

/** Google's sitemap list, reduced to what the page shows (Google sends counts as text). */
export function shapeSitemaps(list: RawSitemap[] | undefined): SitemapStatus[] {
  return (list ?? []).filter((s) => !!s.path).map((s) => ({
    path: s.path as string,
    lastSubmitted: s.lastSubmitted ?? null,
    lastDownloaded: s.lastDownloaded ?? null,
    pending: !!s.isPending,
    errors: Number(s.errors ?? 0) || 0,
    warnings: Number(s.warnings ?? 0) || 0,
    submitted: (s.contents ?? []).reduce((n, c) => n + (Number(c.submitted ?? 0) || 0), 0),
  }));
}
