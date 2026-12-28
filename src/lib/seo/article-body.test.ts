import { describe, expect, it } from "vitest";
import { extractArticleBody } from "./article-body";

const html = (n: number) => `<h2>Titel</h2>${"<p>Ein ausführlicher Absatz über Kosten und Ablauf.</p>".repeat(n)}`;

describe("extractArticleBody", () => {
  it("returns articleContent when present", () => {
    expect(extractArticleBody({ articleContent: "<p>short but named right</p>" })).toBe("<p>short but named right</p>");
  });
  it("finds the article under another name", () => {
    const a = html(60);
    expect(extractArticleBody({ seoTitle: "x", content: a })).toBe(a);
    expect(extractArticleBody({ article_content: a })).toBe(a);
  });
  it("joins a list of sections", () => {
    const parts = [html(20), html(20), html(20)];
    expect(extractArticleBody({ articleContent: parts })).toBe(parts.join("\n"));
  });
  it("finds it nested and picks the longest article-like text", () => {
    const small = html(40), big = html(80);
    expect(extractArticleBody({ result: { package: { note: small, draft: { html: big } } } })).toBe(big);
  });
  it("does not mistake short fields or plain text for an article", () => {
    expect(extractArticleBody({ seoTitle: "Titel", metaDescription: "Kurz", faq: [{ q: "a", a: "b" }] })).toBeNull();
    expect(extractArticleBody({ content: "x".repeat(5000) })).toBeNull(); // no HTML structure
    expect(extractArticleBody({ articleContent: "   " })).toBeNull();
    expect(extractArticleBody(null)).toBeNull();
    expect(extractArticleBody("text")).toBeNull();
  });
});
