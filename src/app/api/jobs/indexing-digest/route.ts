import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cacheGet, cacheSet } from "@/lib/gsc/google";
import { buildIndexingDigest } from "@/lib/seo/indexing-digest";
import { weekKey } from "@/lib/seo/indexing-digest-core";
import { indexingDigestEmail } from "@/lib/email/templates";
import { sendEmail } from "@/lib/email/send";
import { captureError } from "@/lib/logger";

/**
 * Weekly follow-up email: pages live a week or more that Google has not indexed yet (Vercel Cron, Mondays and Tuesdays
 * 08:00 UTC; Tuesday finishes anyone Monday did not reach). Secured by CRON_SECRET.
 * - Only users with a working Google connection, and only when something is actually waiting.
 * - One per user per week (remembered in gsc_cache, kind "indexdigest"); a failed send is retried the next day.
 * - Respects Settings → Notifications: no email if the weekly summary or weekly email is switched off.
 * - Add ?dry=1 to see who would get one without sending anything.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const TIME_BUDGET_MS = 240_000;

async function run(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dry = new URL(request.url).searchParams.get("dry") === "1";
  const started = Date.now();
  const admin = createAdminClient();
  const week = weekKey(new Date());

  const { data: conns } = await admin.from("gsc_connections").select("user_id").eq("status", "connected");
  const userIds = [...new Set((conns ?? []).map((c) => c.user_id as string))];
  if (!userIds.length) return NextResponse.json({ ok: true, week, users: 0, sent: 0 });

  const [{ data: prefs }, { data: profiles }] = await Promise.all([
    admin.from("notification_preferences").select("user_id, weekly_summary, weekly_email").in("user_id", userIds),
    admin.from("profiles").select("user_id, full_name, status").in("user_id", userIds),
  ]);
  const prefBy = new Map((prefs ?? []).map((p) => [p.user_id as string, p as { weekly_summary?: boolean | null; weekly_email?: boolean | null }]));
  const profBy = new Map((profiles ?? []).map((p) => [p.user_id as string, p as { full_name?: string | null; status?: string | null }]));

  let sent = 0, skipped = 0, none = 0, left = 0;
  const wouldSend: { userId: string; pages: number }[] = [];

  for (const userId of userIds) {
    if (Date.now() - started > TIME_BUDGET_MS) { left++; continue; }
    try {
      const pref = prefBy.get(userId);
      const prof = profBy.get(userId);
      if (pref?.weekly_summary === false || pref?.weekly_email === false || prof?.status === "suspended") { skipped++; continue; }
      if (await cacheGet(admin, userId, "indexdigest", week, 10 * 86_400_000)) { skipped++; continue; }

      const { groups } = await buildIndexingDigest(admin, userId);
      const pages = groups.reduce((n, g) => n + g.pages.length, 0);
      if (!pages) { none++; if (!dry) await cacheSet(admin, userId, "indexdigest", week, { sent: false, pages: 0 }); continue; }
      if (dry) { wouldSend.push({ userId, pages }); continue; }

      const { data: u } = await admin.auth.admin.getUserById(userId);
      const to = u.user?.email;
      if (!to) { skipped++; continue; }
      const mail = indexingDigestEmail(prof?.full_name ?? null, groups);
      const res = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text });
      if (res.sent) { sent++; await cacheSet(admin, userId, "indexdigest", week, { sent: true, pages }); }
    } catch (e) {
      captureError(e, { category: "jobs", feature: "indexing-digest", userId });
    }
  }
  return NextResponse.json({ ok: true, week, users: userIds.length, sent, skipped, nothingWaiting: none, leftForTomorrow: left, ...(dry ? { wouldSend } : {}) });
}

export async function GET(request: Request) { return run(request); }
export async function POST(request: Request) { return run(request); }
