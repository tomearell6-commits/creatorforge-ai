import { describe, expect, it } from "vitest";
import { nicheFrom, postingUpdate, topicsFrom } from "./from-analysis";

const oldBrand = { niche: "Refrigerant gas supply (inferred from domain name)", rules: [] };
const next = {
  brand: { niche: "Refrigerant gas manufacturer", rules: ["Sells to businesses only"] },
  competitors: [1, 2, 3, 4, 5, 6, 7], keywords: [], gaps: ["g"], language: "en",
  plan: [
    { title: "R32 cylinder sizes explained", keyword: "r32 cylinder sizes" },
    { title: "Bulk R134a ordering guide", keyword: "bulk r134a" },
    { title: "no keyword" },
  ],
};

describe("daily posting after a re-analysis", () => {
  it("takes the new niche, rules, research and plan, leaving out what was already published", () => {
    const p = postingUpdate({ niche: nicheFrom(oldBrand), writer_rules: "" }, oldBrand, next, ["R32 cylinder sizes explained", "r32 cylinder sizes"]);
    expect(p.niche).toBe("Refrigerant gas manufacturer");
    expect(p.writer_rules).toBe("Sells to businesses only");
    expect((p.research as { competitors: unknown[] }).competitors).toHaveLength(6);
    expect((p.topic_queue as { keyword: string }[]).map((t) => t.keyword)).toEqual(["bulk r134a"]);
  });
  it("keeps a niche and rules the owner typed themselves", () => {
    const p = postingUpdate({ niche: "My own words", writer_rules: "No prices" }, oldBrand, next, []);
    expect(p).not.toHaveProperty("niche");
    expect(p).not.toHaveProperty("writer_rules");
    expect(p.topic_queue).toEqual([]);
  });
  it("maps plan items to queue topics", () => {
    expect(topicsFrom([{ keyword: "k" }])).toEqual([{ keyword: "k", title: "k", secondaryKeywords: [], intent: "informational", angle: "" }]);
  });
});
