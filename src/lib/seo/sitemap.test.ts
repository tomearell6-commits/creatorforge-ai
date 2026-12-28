import { describe, expect, it } from "vitest";
import { parseRobotsSitemaps, parseSitemapXml, sameSite } from "./sitemap";

describe("parseSitemapXml", () => {
  it("reads the pages of a urlset and decodes &amp;", () => {
    const r = parseSitemapXml(`<?xml version="1.0"?><urlset xmlns="x"><url><loc>https://a.com/one?x=1&amp;y=2</loc></url><url><loc> https://a.com/two </loc></url></urlset>`);
    expect(r.kind).toBe("urlset");
    expect(r.locs).toEqual(["https://a.com/one?x=1&y=2", "https://a.com/two"]);
  });
  it("recognises a sitemap index", () => {
    const r = parseSitemapXml(`<sitemapindex><sitemap><loc>https://a.com/post-sitemap.xml</loc></sitemap></sitemapindex>`);
    expect(r.kind).toBe("index");
    expect(r.locs).toEqual(["https://a.com/post-sitemap.xml"]);
  });
  it("rejects html and non-http addresses", () => {
    expect(parseSitemapXml("<html><body>Not found</body></html>").kind).toBe("unknown");
    expect(parseSitemapXml(`<urlset><url><loc>javascript:alert(1)</loc></url></urlset>`).locs).toEqual([]);
  });
  it("stops at the limit", () => {
    const xml = `<urlset>${Array.from({ length: 10 }, (_, i) => `<url><loc>https://a.com/${i}</loc></url>`).join("")}</urlset>`;
    expect(parseSitemapXml(xml, 3).locs).toHaveLength(3);
  });
});

describe("parseRobotsSitemaps", () => {
  it("finds Sitemap lines in any case and ignores the rest", () => {
    expect(parseRobotsSitemaps("User-agent: *\nDisallow: /x\nSitemap: https://a.com/s.xml\nsitemap:https://a.com/s.xml\nSITEMAP: ftp://no")).toEqual(["https://a.com/s.xml"]);
  });
});

describe("sameSite", () => {
  it("treats www and the bare domain as one website", () => {
    expect(sameSite("https://www.a.com/x", "a.com")).toBe(true);
    expect(sameSite("https://blog.a.com/x", "a.com")).toBe(false);
    expect(sameSite("nonsense", "a.com")).toBe(false);
  });
});
