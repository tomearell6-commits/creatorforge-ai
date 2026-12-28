import { describe, expect, it } from "vitest";
import { hasWriteScope, shapeSitemaps } from "./scope";

describe("hasWriteScope", () => {
  it("is false for the read-only permission and true for the full one", () => {
    expect(hasWriteScope("openid email https://www.googleapis.com/auth/webmasters.readonly")).toBe(false);
    expect(hasWriteScope("openid email https://www.googleapis.com/auth/webmasters")).toBe(true);
    expect(hasWriteScope(null)).toBe(false);
  });
});

describe("shapeSitemaps", () => {
  it("turns Google's text counts into numbers and sums submitted pages", () => {
    const [s] = shapeSitemaps([{ path: "https://a.com/sitemap.xml", errors: "2", warnings: "0", isPending: true, contents: [{ submitted: "10" }, { submitted: "5" }] }]);
    expect(s).toMatchObject({ path: "https://a.com/sitemap.xml", errors: 2, warnings: 0, pending: true, submitted: 15, lastSubmitted: null });
  });
  it("copes with nothing", () => {
    expect(shapeSitemaps(undefined)).toEqual([]);
    expect(shapeSitemaps([{}])).toEqual([]);
  });
});
