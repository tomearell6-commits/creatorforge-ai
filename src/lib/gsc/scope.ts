/** Google Search Console permissions. Reading is the default; the wider ones are asked for only when the user chooses. */
export const GSC_READ_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_WRITE_SCOPE = "https://www.googleapis.com/auth/webmasters";
/** Lets us prove ownership of a website the user is setting up through us (and nothing else of theirs). */
export const GSC_VERIFY_SCOPE = "https://www.googleapis.com/auth/siteverification.verify_only";

const has = (scope: string | null | undefined, one: string) => (scope ?? "").split(/\s+/).includes(one);

/** Did Google grant the permission that allows submitting sitemaps? */
export const hasWriteScope = (scope: string | null | undefined) => has(scope, GSC_WRITE_SCOPE);
/** Did Google grant the permission to verify and add a website for the user? */
export const hasSetupScope = (scope: string | null | undefined) => has(scope, GSC_VERIFY_SCOPE) && has(scope, GSC_WRITE_SCOPE);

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

/**
 * The code inside Google's verification tag, e.g. <meta name="google-site-verification" content="abc" /> gives "abc".
 * Null when the text is not that tag.
 */
export function verificationContent(tag: string | null | undefined): string | null {
  const m = /name=["']google-site-verification["'][^>]*content=["']([^"']+)["']/i.exec(tag ?? "")
    ?? /content=["']([^"']+)["'][^>]*name=["']google-site-verification["']/i.exec(tag ?? "");
  return m ? m[1] : null;
}

/** Does this page's html carry the verification code in a google-site-verification tag? */
export function pageHasVerification(html: string, content: string): boolean {
  const re = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) if (verificationContent(m[0]) === content) return true;
  return false;
}
