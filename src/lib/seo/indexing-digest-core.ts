/** Pure helpers for the weekly "pages not in Google yet" email. No network, easy to test. */

export type Page = { title: string; url: string; publishedAt: string | null };
export type DuePage = Page & { days: number };
export type MissingPage = { title: string; url: string; days: number; state: string; why: string };
export type SiteGroup = { site: string; pages: MissingPage[] };

/** A page is worth a follow-up once it has been live a week, and not after three months (then it is a different problem). */
export const MIN_DAYS = 7;
export const MAX_DAYS = 90;

export function dueForFollowUp(pages: Page[], now: number): DuePage[] {
  const out: DuePage[] = [];
  for (const p of pages) {
    if (!p.publishedAt) continue;
    const t = new Date(p.publishedAt).getTime();
    if (!Number.isFinite(t)) continue;
    const days = Math.floor((now - t) / 86_400_000);
    if (days >= MIN_DAYS && days <= MAX_DAYS) out.push({ ...p, days });
  }
  return out.sort((a, b) => a.days - b.days);
}

/** The Monday (UTC) of the week a moment falls in, as YYYY-MM-DD. One email per user per this key. */
export function weekKey(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** Google's wording for why a page is not indexed, in plain English with the usual remedy. */
export function explainState(state: string | null | undefined): string {
  const s = (state ?? "").toLowerCase();
  if (s.includes("discovered") && s.includes("not indexed")) return "Google knows the page exists but has not visited it yet. This usually fixes itself with time; sending the sitemap helps.";
  if (s.includes("crawled") && s.includes("not indexed")) return "Google visited the page but chose not to add it yet. Adding more useful detail to the article, and links to it from other pages, helps.";
  if (s.includes("unknown to google")) return "Google has not found this page yet. Make sure it is in your sitemap and the sitemap was sent.";
  if (s.includes("noindex")) return "The page tells Google not to index it (a noindex tag). Remove that setting in your SEO plugin.";
  if (s.includes("robots")) return "Your robots.txt blocks Google from this page.";
  if (s.includes("duplicate") || s.includes("canonical")) return "Google thinks this page duplicates another one. Make sure it has its own clear topic and canonical address.";
  if (s.includes("soft 404")) return "Google thinks the page looks empty or like an error page. Check it opens normally and has real content.";
  if (s.includes("redirect")) return "The address redirects somewhere else, so Google indexes the other address instead.";
  return "Google has not added this page yet. New pages often take days to a few weeks.";
}
