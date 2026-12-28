import { describe, expect, it } from "vitest";
import { indexingDigestEmail } from "./templates";

describe("indexingDigestEmail", () => {
  const groups = [{ site: "Shop <b>", pages: [{ title: "<script>alert(1)</script> Guide", url: "https://a.com/x?a=1&b=2", days: 9, why: "Google has not found this page yet." }] }];
  it("escapes titles and sites, and links to the Indexing page", () => {
    const m = indexingDigestEmail('Ann "A" <x>', groups);
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("Shop &lt;b&gt;");
    expect(m.html).toContain("a=1&amp;b=2");
    expect(m.html).toContain("/dashboard/seo/indexing");
    expect(m.html).toContain("live 9 days");
  });
  it("words the subject for one page and for several", () => {
    expect(indexingDigestEmail(null, groups).subject).toBe("1 page is not in Google yet");
    const many = [{ site: "S", pages: Array.from({ length: 12 }, (_, i) => ({ title: `p${i}`, url: `https://a.com/${i}`, days: 8, why: "w" })) }];
    const m = indexingDigestEmail(null, many);
    expect(m.subject).toBe("12 pages are not in Google yet");
    expect(m.html).toContain("and 4 more");
  });
});
