import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { logAudit } from "@/lib/audit";
import { sendEmail } from "@/lib/email/send";
import { banMail } from "@/lib/policy/emails";

/**
 * User management (Phase 7 — Module 2).
 * GET ?q= -> list/search users (profiles).
 * PATCH { userId, action } -> suspend | ban | notice | activate | reset_credits | set_role | set_credits.
 *   suspend blocks sign-in; ban does the same and emails the reason (value); notice emails the reason again.
 * DELETE { userId } -> delete the auth user (cascades profile + owned rows).
 */
export async function GET(request: Request) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { admin } = gate;

  const q = new URL(request.url).searchParams.get("q")?.trim();
  let query = admin
    .from("profiles")
    .select("user_id, full_name, plan, credits, status, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (q) query = query.ilike("full_name", `%${q}%`);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ users: data ?? [] });
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { admin, user } = gate;

  const { userId, action, value } = await request.json();
  if (!userId || !action) return NextResponse.json({ error: "userId and action required" }, { status: 400 });

  const reason = typeof value === "string" ? value.trim().slice(0, 600) : "";
  if ((action === "ban" || action === "notice") && !reason) return NextResponse.json({ error: "Write the reason first; it is emailed to the user." }, { status: 400 });
  if ((action === "ban" || action === "suspend") && userId === user.id) return NextResponse.json({ error: "You cannot block your own account." }, { status: 400 });

  // Blocking has to happen at sign-in: the profile status on its own stops nothing.
  if (action === "ban" || action === "suspend" || action === "activate") {
    const { error: authError } = await admin.auth.admin.updateUserById(userId, { ban_duration: action === "activate" ? "none" : "876000h" });
    if (authError) return NextResponse.json({ error: authError.message }, { status: 500 });
    if (action !== "activate") {
      await admin.from("seo_autopost_sites").update({ active: false, paused_reason: "Paused: this account is blocked.", updated_at: new Date().toISOString() }).eq("user_id", userId);
    }
  }

  let emailSent: boolean | undefined;
  if (action === "ban" || action === "notice") {
    const { data: target } = await admin.auth.admin.getUserById(userId);
    const to = target.user?.email;
    const m = banMail(reason);
    emailSent = to ? (await sendEmail({ to, subject: m.subject, html: m.html, text: m.text })).sent : false;
  }
  if (action === "notice") {
    await logAudit(admin, { userId: user.id, actorEmail: user.email, action: "user.notice_emailed", targetType: "user", targetId: userId, metadata: { reason, emailSent } });
    return NextResponse.json({ emailSent });
  }

  const update: Record<string, unknown> = {};
  let auditAction = "user.updated";
  if (action === "suspend") { update.status = "suspended"; auditAction = "user.suspended"; }
  else if (action === "ban") { update.status = "suspended"; auditAction = "user.banned"; }
  else if (action === "activate") { update.status = "active"; auditAction = "user.activated"; }
  else if (action === "reset_credits") { update.credits = 0; auditAction = "credits.changed"; }
  else if (action === "set_credits") { update.credits = Math.max(0, Number(value) || 0); auditAction = "credits.changed"; }
  else if (action === "set_role") { update.plan = String(value); auditAction = "role.changed"; }
  else return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const { data, error } = await admin.from("profiles").update(update).eq("user_id", userId).select("*").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(admin, {
    userId: user.id, actorEmail: user.email, action: auditAction,
    targetType: "user", targetId: userId, metadata: { action, value, emailSent },
  });
  return NextResponse.json({ user: data, emailSent });
}

export async function DELETE(request: Request) {
  const gate = await requireAdmin();
  if ("error" in gate) return gate.error;
  const { admin, user } = gate;

  const { userId } = await request.json();
  if (!userId) return NextResponse.json({ error: "userId required" }, { status: 400 });

  // Deleting the auth user cascades to profile and all user-owned rows.
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(admin, { userId: user.id, actorEmail: user.email, action: "user.deleted", targetType: "user", targetId: userId });
  return NextResponse.json({ ok: true });
}
