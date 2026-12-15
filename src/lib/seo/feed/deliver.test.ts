import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { checkArticleLive, processFeedDelivery } from "./deliver";

const KEY = "92bb6cffdd4ad67ac87218487d85004d";
const URL_ = "https://erhaagro.com/articles/wheat-guide";
const page = (canonical = URL_) => `<html><head><link rel="canonical" href="${canonical}"></head><body>ok</body></html>`;

type Routes = Record<string, { status?: number; body?: string }>;
function web(routes: Routes) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, method: init?.method ?? "GET" });
    const r = routes[url] ?? { status: 404 };
    return new Response(r.body ?? "", { status: r.status ?? 200 });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const liveRoutes: Routes = {
  [URL_]: { body: page() },
  "https://erhaagro.com/sitemap.xml": { body: `<urlset><url><loc>${URL_}</loc></url></urlset>` },
  [`https://erhaagro.com/${KEY}.txt`]: { body: KEY },
  "https://api.indexnow.org/indexnow": { status: 200 },
};

describe("live check", () => {
  it("passes only with 200, its own canonical, a sitemap entry and the key file", async () => {
    web(liveRoutes);
    expect(await checkArticleLive("https://erhaagro.com", "wheat-guide", KEY)).toMatchObject({ ok: true });
  });
  it("says what is missing", async () => {
    web({ ...liveRoutes, [URL_]: { status: 404 } });
    expect((await checkArticleLive("https://erhaagro.com", "wheat-guide", KEY)).reason).toMatch(/404/);
    web({ ...liveRoutes, [URL_]: { body: page("https://erhaagro.com/other") } });
    expect((await checkArticleLive("https://erhaagro.com", "wheat-guide", KEY)).reason).toMatch(/canonical/);
    web({ ...liveRoutes, "https://erhaagro.com/sitemap.xml": { body: "<urlset></urlset>" } });
    expect((await checkArticleLive("https://erhaagro.com", "wheat-guide", KEY)).reason).toMatch(/sitemap/);
    web({ ...liveRoutes, [`https://erhaagro.com/${KEY}.txt`]: { body: "nope" } });
    expect((await checkArticleLive("https://erhaagro.com", "wheat-guide", KEY)).reason).toMatch(/key file/);
  });
});

/** A tiny in-memory stand-in for the two tables the delivery touches. */
function db(initial: { metadata?: Record<string, unknown>; status?: string } = {}) {
  const article = { id: "art1", user_id: "u1", slug: "wheat-guide", status: initial.status ?? "published", seo_title: "Wheat", wordpress_site_id: "site1", autopost_site_id: null, metadata: initial.metadata ?? {} };
  const site = { site_url: "https://erhaagro.com", metadata: { feed: true, indexnow_key: KEY } };
  const updates: Record<string, unknown>[] = [];
  const admin = {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      Object.assign(q, {
        select: chain, eq: chain, in: chain,
        maybeSingle: async () => ({ data: table === "seo_articles" ? article : site }),
        update: (patch: Record<string, unknown>) => {
          if (table === "seo_articles") { updates.push(patch); Object.assign(article, patch); }
          return q;
        },
        then: (res: (v: unknown) => void) => res({ data: null }),
      });
      return q;
    },
  };
  return { admin: admin as never, article, updates };
}

describe("delivery", () => {
  it("verifies the live page, then notifies IndexNow once with exactly that address", async () => {
    const calls = web(liveRoutes);
    const { admin, article } = db();
    const out = await processFeedDelivery(admin, "art1");
    expect(out).toMatchObject({ state: "done", url: URL_, indexnowHttp: 200 });
    const submit = calls.filter((c) => c.url.includes("indexnow"));
    expect(submit).toHaveLength(1);
    const meta = article.metadata as { delivery: { indexnow: { http: number }; live: unknown } };
    expect(meta.delivery.indexnow.http).toBe(200);
    expect(meta.delivery.live).toBeTruthy();
  });
  it("does not notify again when the same job runs twice", async () => {
    const calls = web(liveRoutes);
    const { admin } = db();
    await processFeedDelivery(admin, "art1");
    const again = await processFeedDelivery(admin, "art1");
    expect(again).toMatchObject({ state: "done", skipped: true });
    expect(calls.filter((c) => c.url.includes("indexnow"))).toHaveLength(1);
  });
  it("waits (no notification) while the page is not live, then continues", async () => {
    const calls = web({ ...liveRoutes, [URL_]: { status: 404 } });
    const { admin, article } = db();
    expect((await processFeedDelivery(admin, "art1"))?.state).toBe("awaiting_live");
    expect(calls.some((c) => c.url.includes("indexnow"))).toBe(false);
    web(liveRoutes);
    expect((await processFeedDelivery(admin, "art1"))?.state).toBe("done");
    expect((article.metadata as { delivery: { attempts: number } }).delivery.attempts).toBe(2);
  });
  it("retries only the notification after a failed IndexNow request, keeping the verified page", async () => {
    web({ ...liveRoutes, "https://api.indexnow.org/indexnow": { status: 429 } });
    const { admin, article } = db();
    const first = await processFeedDelivery(admin, "art1");
    expect(first).toMatchObject({ state: "indexnow_retry", indexnowHttp: 429 });
    const calls = web(liveRoutes);
    const second = await processFeedDelivery(admin, "art1");
    expect(second).toMatchObject({ state: "done", indexnowHttp: 200 });
    expect(calls.some((c) => c.url === URL_)).toBe(false); // the page was not checked again
    expect((article.metadata as { delivery: { indexnow: { attempts: number } } }).delivery.indexnow.attempts).toBe(2);
  });
  it("does nothing for an article that is not published", async () => {
    const calls = web(liveRoutes);
    const { admin } = db({ status: "pending_review" });
    expect(await processFeedDelivery(admin, "art1")).toMatchObject({ skipped: true });
    expect(calls).toHaveLength(0);
  });
});
