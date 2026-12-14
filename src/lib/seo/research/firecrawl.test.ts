import { afterEach, describe, expect, it, vi } from "vitest";
import { isBotCheckPage } from "./evidence";
import { fcScrape, fcSearch, ReaderUnavailableError } from "./firecrawl";

const answer = (status: number, body: unknown) => {
  const fn = vi.fn(async (_url: string | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
};
afterEach(() => vi.unstubAllGlobals());

describe("page reader (Firecrawl v2)", () => {
  it("reads a page through the v2 address, fresh, and understands its answer", async () => {
    const fn = answer(200, { success: true, data: { markdown: "# Grain", links: ["https://x.example/a"], metadata: { title: ["Grain supplier", "dup"], description: "Bulk grain" } } });
    const r = await fcScrape("https://x.example/", { full: true, strict: true });
    expect(r).toMatchObject({ title: "Grain supplier", description: "Bulk grain", links: ["https://x.example/a"] });
    expect(String(fn.mock.calls[0][0])).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(JSON.parse(String(fn.mock.calls[0][1]?.body))).toMatchObject({ onlyMainContent: false, maxAge: 0 });
  });
  it("reads search results from data.web", async () => {
    answer(200, { success: true, data: { web: [{ url: "https://a.example", title: "A", description: "d" }, { title: "no url" }] } });
    expect(await fcSearch("wheat")).toEqual([{ url: "https://a.example", title: "A", description: "d" }]);
  });
  it("says the SERVICE failed (not the website) when the service refuses us, only where asked to", async () => {
    for (const status of [402, 410, 429]) {
      answer(status, { success: false });
      await expect(fcScrape("https://x.example/", { strict: true })).rejects.toBeInstanceOf(ReaderUnavailableError);
    }
    answer(410, { success: false });
    expect(await fcScrape("https://x.example/about")).toBeNull();
  });
  it("treats a page that cannot be read as unreadable, not as a service failure", async () => {
    answer(500, { success: false, error: "could not load the page" });
    expect(await fcScrape("https://x.example/", { strict: true })).toBeNull();
  });
});

describe("bot-check pages", () => {
  it("recognises a short verification page, not a real page that mentions one", () => {
    expect(isBotCheckPage("Just a moment...", "Checking your browser before accessing the site.")).toBe(true);
    expect(isBotCheckPage("Verification", "Please verify you are a human")).toBe(true);
    expect(isBotCheckPage("Grain supplier", "Bulk wheat and barley.")).toBe(false);
    expect(isBotCheckPage("Captcha guide", "How a security check works. ".repeat(60))).toBe(false);
  });
});
