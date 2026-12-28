/**
 * Find the article text in the model's answer, wherever it put it.
 * The prompt asks for { ..., articleContent: "<html>" }, but the model sometimes answers with the article under
 * another name (article, content, body...), as a list of sections, or nested one level deeper. Throwing a finished
 * 2,000-word article away because of a key name wastes two minutes and the customer's day, so we look for it.
 * Pure function: no network.
 */

const ALIASES = ["articleContent", "article_content", "articleHtml", "articleBody", "article", "content", "body", "html", "text", "post"];
const MIN_CHARS = 1500;

const looksLikeHtmlArticle = (s: string) => s.length >= MIN_CHARS && /<(h2|h3|p)[\s>]/i.test(s);

function asText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() ? v : null;
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string")) return (v as string[]).join("\n");
  return null;
}

export function extractArticleBody(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  for (const k of ALIASES) {
    const t = asText(obj[k]);
    if (t && (k === "articleContent" || looksLikeHtmlArticle(t))) return t;
  }

  // Anywhere inside (up to five levels): the longest string that looks like an HTML article.
  let best: string | null = null;
  const walk = (v: unknown, depth: number) => {
    if (depth > 5 || v == null) return;
    const t = asText(v);
    if (t && looksLikeHtmlArticle(t) && (!best || t.length > best.length)) best = t;
    if (typeof v === "object" && !Array.isArray(v)) for (const x of Object.values(v as Record<string, unknown>)) walk(x, depth + 1);
    else if (Array.isArray(v) && !t) for (const x of v) walk(x, depth + 1);
  };
  walk(obj, 0);
  return best;
}
