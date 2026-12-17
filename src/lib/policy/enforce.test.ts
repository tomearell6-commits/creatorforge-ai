import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sent: { to: string; subject: string }[] = [];
vi.mock("@/lib/email/send", () => ({ sendEmail: async (m: { to: string; subject: string }) => { sent.push(m); return { sent: true }; } }));
vi.mock("@/lib/seo/policy-server", () => ({ screenSite: async () => ({ blocked: false, reasons: [] }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { recordViolation } from "./enforce";
import { banMail } from "./emails";

type Row = { created_at: string; metadata: Record<string, unknown>; user_id: unknown };
function db(email = "someone@example.com", team = false) {
  const rows: Row[] = [];
  const admin = {
    auth: { admin: { getUserById: async () => ({ data: { user: { email } } }) } },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      Object.assign(q, {
        select: chain, is: chain, eq: chain, order: chain,
        limit: async () => ({ data: [...rows].reverse(), error: null }),
        maybeSingle: async () => ({ data: table === "admin_users" && team ? { id: "a" } : null }),
        insert: async (r: Row) => { rows.push({ ...r, created_at: new Date().toISOString() }); return { error: null }; },
      });
      return q;
    },
  };
  return { admin: admin as never, rows, age: (days: number) => rows.forEach((r) => { r.created_at = new Date(Date.parse(r.created_at) - days * 86400000).toISOString(); }) };
}
const grey = { blocked: true, severity: "grey" as const, reasons: ["sells firearms"] };
const serious = { blocked: true, severity: "serious" as const, reasons: ["sells controlled substances"] };
const go = (d: ReturnType<typeof db>, verdict: typeof grey | typeof serious = grey) =>
  recordViolation(d.admin, { userId: "u1", where: "test", subject: "https://x.example", verdict });

beforeEach(() => { sent.length = 0; vi.stubEnv("ADMIN_EMAILS", "owner@example.com"); });

describe("warnings", () => {
  it("gives two warnings and then asks the owner to decide, without banning", async () => {
    const d = db();
    expect((await go(d)).stage).toBe("warning-1");
    d.age(2);
    expect((await go(d)).stage).toBe("warning-2");
    d.age(2);
    expect((await go(d)).stage).toBe("review");
    expect(sent.map((m) => m.to)).toEqual(["someone@example.com", "someone@example.com", "someone@example.com", "owner@example.com"]);
    expect(d.rows.every((r) => r.user_id === null)).toBe(true); // the user cannot delete their own count
  });
  it("does not count retries on the same day", async () => {
    const d = db();
    await go(d);
    expect(await go(d)).toEqual({});
    expect(d.rows).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
  it("sends a serious case straight to the owner, even after a warning the same day", async () => {
    const d = db();
    await go(d);
    expect((await go(d, serious)).stage).toBe("review");
    expect(await go(d, serious)).toEqual({});
  });
  it("never warns the platform's own team", async () => {
    expect(await go(db("Owner@example.com"))).toEqual({});
    expect(await go(db("staff@example.com", true))).toEqual({});
    expect(sent).toHaveLength(0);
  });
  it("puts the reason and the appeal address in the ban email", () => {
    const m = banMail("You published drug content.");
    expect(m.text).toContain("Reason: You published drug content.");
    expect(m.text).toContain("hello@creatorsforge.io");
  });
});
