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

import { hasSetupScope, pageHasVerification, verificationContent } from "./scope";

describe("hasSetupScope", () => {
  it("needs both the verification and the sitemap permission", () => {
    const v = "https://www.googleapis.com/auth/siteverification.verify_only";
    const w = "https://www.googleapis.com/auth/webmasters";
    expect(hasSetupScope(`${v} ${w}`)).toBe(true);
    expect(hasSetupScope(v)).toBe(false);
    expect(hasSetupScope(w)).toBe(false);
  });
});

describe("verification tag", () => {
  const tag = '<meta name="google-site-verification" content="abc_123-XYZ" />';
  it("reads the code out of Google's tag", () => {
    expect(verificationContent(tag)).toBe("abc_123-XYZ");
    expect(verificationContent("<meta name='google-site-verification' content='q'>")).toBe("q");
    expect(verificationContent('<meta content="z" name="google-site-verification">')).toBe("z");
    expect(verificationContent("<meta name=\"viewport\" content=\"x\">")).toBeNull();
  });
  it("finds it in a page, but only with the right code", () => {
    const html = `<html><head><title>x</title>${tag}</head><body>hi</body></html>`;
    expect(pageHasVerification(html, "abc_123-XYZ")).toBe(true);
    expect(pageHasVerification(html, "other")).toBe(false);
    expect(pageHasVerification("<html><head></head></html>", "abc_123-XYZ")).toBe(false);
  });
});
