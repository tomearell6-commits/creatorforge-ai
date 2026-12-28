import { describe, it, expect, vi, beforeEach } from "vitest";

const notifyCalls: Array<{ type: string; userId: string; email?: string | null }> = [];
vi.mock("@/lib/notifications/service", () => ({
  notify: async (_admin: unknown, input: { type: string; userId: string; email?: string | null }) => { notifyCalls.push(input); return { sent: true }; },
}));
vi.mock("@/lib/logger", () => ({ captureError: vi.fn(), log: { info: vi.fn(), warn: vi.fn() } }));

import { runCryptoExpiry } from "./crypto-expiry-run";

type Row = Record<string, any>;

/** A tiny in-memory stand-in for the Supabase client: just the calls the expiry job makes. */
function fakeAdmin(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let patch: Row | null = null;
    let order: { col: string; desc: boolean } | null = null;
    const run = () => {
      let rows = (tables[name] ?? []).filter((r) => filters.every((f) => f(r)));
      if (patch) { rows.forEach((r) => Object.assign(r, patch)); }
      if (order) rows = [...rows].sort((a, b) => (Date.parse(a[order!.col]) - Date.parse(b[order!.col])) * (order!.desc ? -1 : 1));
      return { data: rows, error: null };
    };
    const b: any = {
      select: () => b,
      update: (p: Row) => { patch = p; return b; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return b; },
      not: (c: string, _op: string, v: unknown) => { filters.push((r) => r[c] !== v); return b; },
      lte: (c: string, v: string) => { filters.push((r) => Date.parse(r[c]) <= Date.parse(v)); return b; },
      order: (c: string, o: { ascending: boolean }) => { order = { col: c, desc: !o.ascending }; return b; },
      then: (res: (v: unknown) => unknown) => res(run()),
    };
    return b;
  };
  return { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } } } as any;
}

const NOW = new Date("2027-02-12T08:30:00Z");
const base = () => ({
  subscriptions: [{ id: "s1", user_id: "u1", plan: "pro", status: "active", provider: "crypto", current_period_end: "2027-02-10T14:00:00Z", created_at: "2027-01-11T00:00:00Z" }],
  profiles: [{ user_id: "u1", plan: "pro" }],
  notification_events: [] as Row[],
});

beforeEach(() => { notifyCalls.length = 0; });

describe("runCryptoExpiry", () => {
  it("tells the customer first and changes nothing else", async () => {
    const t = base();
    const r = await runCryptoExpiry(fakeAdmin(t), { now: NOW });
    expect(r.graceNotices).toBe(1);
    expect(notifyCalls.map((c) => c.type)).toEqual(["subscription_grace"]);
    expect(t.profiles[0].plan).toBe("pro");
    expect(t.subscriptions[0].status).toBe("active");
  });

  it("moves the account to Free only after the 7 days, and keeps nothing else changed", async () => {
    const t = base();
    t.notification_events.push({ user_id: "u1", notification_type: "subscription_grace", billing_period: "2027-02-10", created_at: "2027-02-11T08:30:00Z" });
    t.notification_events.push({ user_id: "u1", notification_type: "subscription_grace_final", billing_period: "2027-02-10", created_at: "2027-02-17T08:30:00Z" });
    const early = await runCryptoExpiry(fakeAdmin(t), { now: new Date("2027-02-17T23:00:00Z") });
    expect(early.downgraded).toBe(0);
    expect(t.profiles[0].plan).toBe("pro");

    const r = await runCryptoExpiry(fakeAdmin(t), { now: new Date("2027-02-18T08:30:00Z") });
    expect(r.downgraded).toBe(1);
    expect(t.profiles[0].plan).toBe("free");
    expect(t.subscriptions[0].status).toBe("canceled");
    expect(notifyCalls.map((c) => c.type)).toEqual(["subscription_expired"]);
  });

  it("sends the last-day reminder once", async () => {
    const t = base();
    t.notification_events.push({ user_id: "u1", notification_type: "subscription_grace", billing_period: "2027-02-10", created_at: "2027-02-11T08:30:00Z" });
    const r = await runCryptoExpiry(fakeAdmin(t), { now: new Date("2027-02-17T08:30:00Z") });
    expect(r.finalWarnings).toBe(1);
    expect(notifyCalls.map((c) => c.type)).toEqual(["subscription_grace_final"]);
  });

  it("leaves a hand-set plan alone", async () => {
    const t = base();
    t.profiles[0].plan = "enterprise";
    const r = await runCryptoExpiry(fakeAdmin(t), { now: NOW });
    expect(r.skipped).toBe(1);
    expect(notifyCalls).toHaveLength(0);
    expect(t.profiles[0].plan).toBe("enterprise");
    expect(t.subscriptions[0].status).toBe("active");
  });

  it("quietly closes a leftover row when the account is already on Free", async () => {
    const t = base();
    t.profiles[0].plan = "free";
    const r = await runCryptoExpiry(fakeAdmin(t), { now: NOW });
    expect(r.closedStale).toBe(1);
    expect(notifyCalls).toHaveLength(0);
    expect(t.subscriptions[0].status).toBe("canceled");
  });

  it("ignores an old row when the customer has a newer subscription", async () => {
    const t = base();
    t.subscriptions.push({ id: "s2", user_id: "u1", plan: "pro", status: "active", provider: "paddle", current_period_end: "2027-03-10T00:00:00Z", created_at: "2027-02-01T00:00:00Z" });
    const r = await runCryptoExpiry(fakeAdmin(t), { now: NOW });
    expect(r.skipped).toBe(1);
    expect(notifyCalls).toHaveLength(0);
    expect(t.profiles[0].plan).toBe("pro");
  });

  it("never touches card subscriptions, running plans or anything in a dry run", async () => {
    const t = base();
    t.subscriptions.push({ id: "s3", user_id: "u3", plan: "pro", status: "active", provider: "paddle", current_period_end: "2027-01-01T00:00:00Z", created_at: "2027-01-01T00:00:00Z" });
    t.profiles.push({ user_id: "u3", plan: "pro" });
    const dry = await runCryptoExpiry(fakeAdmin(t), { now: NOW, dryRun: true });
    expect(dry.actions).toHaveLength(1);
    expect(notifyCalls).toHaveLength(0);
    expect(t.subscriptions.map((s) => s.status)).toEqual(["active", "active"]);
    const running = await runCryptoExpiry(fakeAdmin(t), { now: new Date("2027-02-01T00:00:00Z") });
    expect(running.checked).toBe(0);
  });
});
