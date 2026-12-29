import { describe, it, expect } from "vitest";
import { composeIdea, validateQuick, withBusinessName, QUICK_COSTS, QUICK_GOALS, QUICK_LOOKS } from "./quickstart";

describe("validateQuick", () => {
  const ok = { name: "Green Leaf Cafe", what: "A small cafe selling coffee and fresh cakes in Douala." };
  it("accepts a normal form", () => expect(validateQuick(ok)).toBeNull());
  it("asks for the name and a real description", () => {
    expect(validateQuick({ ...ok, name: "  " })).toMatch(/business name/i);
    expect(validateQuick({ ...ok, what: "cafe" })).toMatch(/describe/i);
  });
  it("rejects a bad contact email but allows none", () => {
    expect(validateQuick({ ...ok, contactEmail: "nope" })).toMatch(/email/i);
    expect(validateQuick({ ...ok, contactEmail: "" })).toBeNull();
    expect(validateQuick({ ...ok, contactEmail: "hi@leaf.cm" })).toBeNull();
  });
});

describe("composeIdea / withBusinessName", () => {
  it("keeps the owner's name and forbids invented facts", () => {
    const idea = composeIdea({ name: "Green Leaf Cafe", what: "Coffee and cakes", where: "Douala" });
    expect(idea).toContain("Green Leaf Cafe");
    expect(idea).toContain("Douala");
    expect(idea).toMatch(/do not invent/i);
  });
  it("puts the real name first and drops duplicates", () => {
    expect(withBusinessName(["leaf cafe hq", "Green Leaf Cafe", "Leafy"], "Green Leaf Cafe")).toEqual(["Green Leaf Cafe", "leaf cafe hq", "Leafy"]);
    expect(withBusinessName(undefined, "Acme")).toEqual(["Acme"]);
  });
});

describe("catalogue", () => {
  it("adds up the cost", () => expect(QUICK_COSTS.total).toBe(QUICK_COSTS.write + QUICK_COSTS.publish));
  it("has 4 goals and 3 looks", () => { expect(QUICK_GOALS).toHaveLength(4); expect(QUICK_LOOKS).toHaveLength(3); });
});
