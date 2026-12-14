import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { phraseList, unwrapResult } from "./analyze";

describe("reading the model's profile answer", () => {
  const profile = { name: "Acme", seedKeywords: ["a", "b", "c"] };
  it("takes the object out of a wrapper, or out of JSON text in one field", () => {
    expect(unwrapResult({ result: profile })).toEqual(profile);
    expect(unwrapResult({ result: JSON.stringify(profile) })).toEqual(profile);
  });
  it("leaves a normal answer alone", () => {
    expect(unwrapResult(profile)).toEqual(profile);
    expect(unwrapResult({ plan: [{ day: 1 }] })).toEqual({ plan: [{ day: 1 }] });
    expect(unwrapResult({ summary: "{not json" })).toEqual({ summary: "{not json" });
  });
  it("accepts keywords written as one text", () => {
    expect(phraseList("r32 gas, r134a price\nbulk refrigerant", 12)).toEqual(["r32 gas", "r134a price", "bulk refrigerant"]);
    expect(phraseList(undefined, 12)).toEqual([]);
  });
});
