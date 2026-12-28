import { describe, expect, it } from "vitest";
import { dueForFollowUp, explainState, weekKey } from "./indexing-digest-core";

const NOW = Date.parse("2026-12-28T08:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

describe("dueForFollowUp", () => {
  it("keeps pages live 7 to 90 days, newest first, and skips unknown dates", () => {
    const r = dueForFollowUp([
      { title: "new", url: "u1", publishedAt: ago(2) },
      { title: "week", url: "u2", publishedAt: ago(7) },
      { title: "old", url: "u3", publishedAt: ago(40) },
      { title: "ancient", url: "u4", publishedAt: ago(200) },
      { title: "nodate", url: "u5", publishedAt: null },
      { title: "junk", url: "u6", publishedAt: "not a date" },
    ], NOW);
    expect(r.map((p) => p.title)).toEqual(["week", "old"]);
    expect(r[0].days).toBe(7);
  });
});

describe("weekKey", () => {
  it("is the Monday of that week", () => {
    expect(weekKey(new Date("2026-12-28T08:00:00Z"))).toBe("2026-12-28"); // a Monday
    expect(weekKey(new Date("2026-12-31T23:59:00Z"))).toBe("2026-12-28");
    expect(weekKey(new Date("2027-01-03T10:00:00Z"))).toBe("2026-12-28"); // Sunday
    expect(weekKey(new Date("2027-01-04T00:00:00Z"))).toBe("2027-01-04");
  });
});

describe("explainState", () => {
  it("gives plain advice for Google's wording", () => {
    expect(explainState("Discovered - currently not indexed")).toMatch(/has not visited/);
    expect(explainState("Crawled - currently not indexed")).toMatch(/chose not to add/);
    expect(explainState("Excluded by 'noindex' tag")).toMatch(/noindex/);
    expect(explainState(undefined)).toMatch(/days to a few weeks/);
  });
});
