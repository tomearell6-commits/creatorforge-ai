import { describe, expect, it } from "vitest";
import { buildFeed, cleanBody, feedArticleUrl, feedSlug, isFeedSite, safeLinks, toFeedArticle, uniqueFeedSlug } from "./feed";

const body = `<h2 id="a">First</h2><p>${"Useful buying advice. ".repeat(20)}</p>`;
const row = (over: Record<string, unknown> = {}) => ({
  id: "11111111-1111-1111-1111-111111111111", slug: "wheat-buying-guide", seo_title: "Wheat Buying Guide", h1: null, main_keyword: "wheat",
  meta_description: "How to buy wheat in bulk.", excerpt: null, category: "Buying guides", article_content: body, alt_text_json: null,
  published_at: "2026-12-15T10:00:00Z", updated_at: "2026-12-15T11:00:00Z", metadata: { featuredImageUrl: "https://img.example/a.jpg" }, ...over,
});

describe("feed articles", () => {
  it("recognises feed sites", () => {
    expect(isFeedSite({ metadata: { feed: true } })).toBe(true);
    expect(isFeedSite({ metadata: {} })).toBe(false);
    expect(isFeedSite(null)).toBe(false);
  });
  it("maps a published article to the website's article shape", () => {
    expect(toFeedArticle(row())).toMatchObject({
      id: "11111111-1111-1111-1111-111111111111", slug: "wheat-buying-guide", title: "Wheat Buying Guide", description: "How to buy wheat in bulk.",
      publishedOn: "2026-12-15", image: "https://img.example/a.jpg", imageAlt: "Wheat Buying Guide", revision: 1,
    });
  });
  it("leaves out anything incomplete or unsafe to publish", () => {
    expect(toFeedArticle(row({ published_at: null }))).toBeNull();
    expect(toFeedArticle(row({ slug: "Bad Slug!" }))).toBeNull();
    expect(toFeedArticle(row({ article_content: "<p>short</p>" }))).toBeNull();
    expect(toFeedArticle(row({ metadata: { featuredImageUrl: "javascript:alert(1)" } }))?.image).toBeNull();
  });
  it("builds a feed newest first without the unpublishable", () => {
    const f = buildFeed("https://erhaagro.com/", [row({ id: "a", slug: "old", published_at: "2026-12-01T00:00:00Z" }), row({ id: "b", slug: "new" }), row({ id: "c", slug: "" })]);
    expect(f.articles.map((a) => a.slug)).toEqual(["new", "old"]);
    expect(f.site).toBe("https://erhaagro.com");
  });
  it("keeps addresses stable and unique", () => {
    expect(feedSlug("Wheat & Barley: 2026 Guide!")).toBe("wheat-barley-2026-guide");
    expect(uniqueFeedSlug("wheat-guide", ["wheat-guide", "wheat-guide-2"])).toBe("wheat-guide-3");
    expect(uniqueFeedSlug("bulk-quote", ["bulk-quote"])).toBe("bulk-quote-2");
    expect(feedArticleUrl("https://erhaagro.com/", "x")).toBe("https://erhaagro.com/articles/x");
  });
  it("removes scripts, handlers and unsafe links but keeps the text", () => {
    const dirty = `<p onclick="x()">Hi <a href="javascript:alert(1)">link</a> <a href="https://ok.example/a">ok</a></p><script>alert(1)</script><iframe src="//e"></iframe>`;
    const clean = cleanBody(dirty);
    expect(clean).not.toMatch(/script|iframe|onclick|javascript:/i);
    expect(clean).toContain('<a href="https://ok.example/a">ok</a>');
    expect(safeLinks('<a href="data:text/html,x">d</a><a href="/contact">c</a>')).toBe('<a>d</a><a href="/contact">c</a>');
  });
});
