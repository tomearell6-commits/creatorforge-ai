import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { plainText, readWordPressContent } from "./wp-read";

const answer = (byPath: (url: string) => unknown) => {
  const fn = vi.fn(async (url: string | URL, _init?: RequestInit) => {
    const body = byPath(String(url));
    return typeof body === "string" ? new Response(body, { status: 200 }) : new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};
afterEach(() => vi.unstubAllGlobals());

describe("reading a site through its own WordPress", () => {
  it("strips markup, shortcodes and entities", () => {
    expect(plainText('<style>a{}</style><p>R32 &amp; R134a&#8230;</p>[vc_row]')).toBe("R32 & R134a…");
  });
  it("describes the business from categories, products and pages, using the login", async () => {
    const fn = answer((u) =>
      u.includes("product_cat") ? [{ name: "HFC Refrigerant" }]
      : u.includes("/wp/v2/product?") ? [{ title: { rendered: "R32 cylinder" } }]
      : u.includes("/wp/v2/pages") ? [{ slug: "about", content: { rendered: `<p>${"We manufacture refrigerant gas. ".repeat(10)}</p>` } }]
      : { name: "Gas Co" });
    const r = await readWordPressContent("https://gas.example", "Basic abc");
    expect(r?.title).toBe("Gas Co");
    expect(r?.text).toContain("Product categories: HFC Refrigerant");
    expect(r?.text).toContain("Products: R32 cylinder");
    expect(r?.text).toContain('Page "about"');
    expect((fn.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe("Basic abc");
  });
  it("gives nothing when the API also answers with a check page", async () => {
    answer(() => "<html>Checking your browser</html>");
    expect(await readWordPressContent("https://gas.example", null)).toBeNull();
  });
});
