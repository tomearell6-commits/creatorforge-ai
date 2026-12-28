import { describe, it, expect } from "vitest";
import { expiryStep, graceDeadline, graceLastDay, nextPeriodEnd, GRACE_DAYS } from "./crypto-expiry";
import { graceWarnings } from "./overview";

const at = (s: string) => new Date(s);

describe("graceDeadline / graceLastDay", () => {
  it("gives 7 full days after the period ends", () => {
    expect(graceLastDay("2027-02-10T14:00:00Z")).toBe("2027-02-17");
    expect(graceDeadline("2027-02-10T14:00:00Z").toISOString()).toBe("2027-02-18T00:00:00.000Z");
  });
  it("counts already-lapsed plans from the rollout day, not from when they ended", () => {
    expect(graceLastDay("2026-08-22T10:00:00Z")).toBe("2027-01-04");
  });
  it("is 7 days", () => expect(GRACE_DAYS).toBe(7));
});

describe("expiryStep", () => {
  const periodEnd = "2027-02-10T14:00:00Z";
  it("does nothing while the paid period is still running", () => {
    expect(expiryStep({ periodEnd, now: at("2027-02-10T13:00:00Z"), noticeAt: null, finalSent: false })).toBe("running");
  });
  it("tells the customer first, and never downgrades before they were told", () => {
    expect(expiryStep({ periodEnd, now: at("2027-02-11T08:30:00Z"), noticeAt: null, finalSent: false })).toBe("notify_grace");
    expect(expiryStep({ periodEnd, now: at("2027-03-30T08:30:00Z"), noticeAt: null, finalSent: false })).toBe("notify_grace");
  });
  it("keeps full access through the middle of the grace period", () => {
    expect(expiryStep({ periodEnd, now: at("2027-02-13T08:30:00Z"), noticeAt: at("2027-02-11T08:30:00Z"), finalSent: false })).toBe("in_grace");
  });
  it("sends one last-day reminder, once", () => {
    expect(expiryStep({ periodEnd, now: at("2027-02-17T08:30:00Z"), noticeAt: at("2027-02-11T08:30:00Z"), finalSent: false })).toBe("final_warning");
    expect(expiryStep({ periodEnd, now: at("2027-02-17T08:30:00Z"), noticeAt: at("2027-02-11T08:30:00Z"), finalSent: true })).toBe("in_grace");
  });
  it("still has access on the stated last day, and is downgraded the morning after", () => {
    const noticeAt = at("2027-02-11T08:30:00Z");
    expect(expiryStep({ periodEnd, now: at("2027-02-17T23:00:00Z"), noticeAt, finalSent: true })).toBe("in_grace");
    expect(expiryStep({ periodEnd, now: at("2027-02-18T08:30:00Z"), noticeAt, finalSent: true })).toBe("downgrade");
  });
  it("does not downgrade in the same run that sent the notice after a long outage", () => {
    const now = at("2027-04-01T08:30:00Z");
    expect(expiryStep({ periodEnd, now, noticeAt: new Date(now.getTime() - 60_000), finalSent: false })).toBe("in_grace");
    expect(expiryStep({ periodEnd, now, noticeAt: new Date(now.getTime() - 24 * 36e5), finalSent: false })).toBe("downgrade");
  });
  it("a plan that lapsed months ago gets its 7 days from the rollout date", () => {
    const old = "2026-08-22T10:00:00Z";
    expect(expiryStep({ periodEnd: old, now: at("2026-12-29T08:30:00Z"), noticeAt: at("2026-12-29T08:30:00Z"), finalSent: false })).toBe("in_grace");
    expect(expiryStep({ periodEnd: old, now: at("2027-01-05T08:30:00Z"), noticeAt: at("2026-12-29T08:30:00Z"), finalSent: true })).toBe("downgrade");
  });
});

describe("nextPeriodEnd", () => {
  const now = at("2027-02-01T10:00:00Z");
  it("adds 30 days to the days left when the same running plan is renewed early", () => {
    expect(nextPeriodEnd({ existingEnd: "2027-02-11T10:00:00Z", samePlan: true, now }).toISOString()).toBe("2027-03-13T10:00:00.000Z");
  });
  it("starts 30 days from today for a lapsed, new or different plan", () => {
    const fromNow = "2027-03-03T10:00:00.000Z";
    expect(nextPeriodEnd({ existingEnd: "2027-01-20T10:00:00Z", samePlan: true, now }).toISOString()).toBe(fromNow);
    expect(nextPeriodEnd({ existingEnd: "2027-02-11T10:00:00Z", samePlan: false, now }).toISOString()).toBe(fromNow);
    expect(nextPeriodEnd({ existingEnd: null, samePlan: false, now }).toISOString()).toBe(fromNow);
  });
});

describe("graceWarnings (billing page banner)", () => {
  const now = Date.parse("2027-02-12T10:00:00Z");
  it("shows a banner with the last day for an ended crypto plan", () => {
    const w = graceWarnings("crypto", "active", "2027-02-10T14:00:00Z", now);
    expect(w).toHaveLength(1);
    expect(w[0].body).toContain("2027-02-17");
  });
  it("stays quiet for running plans, card plans and closed plans", () => {
    expect(graceWarnings("crypto", "active", "2027-02-20T14:00:00Z", now)).toEqual([]);
    expect(graceWarnings("paddle", "active", "2027-02-10T14:00:00Z", now)).toEqual([]);
    expect(graceWarnings("crypto", "canceled", "2027-02-10T14:00:00Z", now)).toEqual([]);
  });
});
