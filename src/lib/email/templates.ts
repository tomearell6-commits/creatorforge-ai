/**
 * Branded transactional email templates (CreatorsForge design language).
 * Pure string builders — no secrets, no tokens are ever embedded beyond the
 * one-time action URL the caller passes in.
 */
const BRAND = "#84cc16";
const INK = "#0f1b0a";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://www.creatorsforge.io";

function layout(opts: { heading: string; body: string; buttonLabel?: string; buttonUrl?: string; footnote?: string }): string {
  const button =
    opts.buttonLabel && opts.buttonUrl
      ? `<tr><td style="padding:8px 0 24px">
           <a href="${opts.buttonUrl}" style="display:inline-block;background:${BRAND};color:${INK};font-weight:700;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:15px">${opts.buttonLabel}</a>
         </td></tr>`
      : "";
  return `<!doctype html><html><body style="margin:0;background:#f6f7f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${INK}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
      <tr><td align="center">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #e6e8e3;border-radius:16px;padding:32px">
          <tr><td style="font-size:20px;font-weight:800;padding-bottom:16px">CreatorsForge<span style="color:${BRAND}">.io</span></td></tr>
          <tr><td style="font-size:18px;font-weight:700;padding-bottom:12px">${opts.heading}</td></tr>
          <tr><td style="font-size:14px;line-height:1.6;color:#3f4b39;padding-bottom:20px">${opts.body}</td></tr>
          ${button}
          ${opts.footnote ? `<tr><td style="font-size:12px;line-height:1.5;color:#8a9382;border-top:1px solid #eee;padding-top:16px">${opts.footnote}</td></tr>` : ""}
        </table>
        <div style="font-size:11px;color:#9aa398;padding-top:16px">© CreatorsForge.io · The AI Business Operating System</div>
      </td></tr>
    </table>
  </body></html>`;
}

export function passwordResetEmail(resetUrl: string) {
  return {
    subject: "Reset your CreatorsForge.io password",
    html: layout({
      heading: "Reset your password",
      body: "We received a request to reset your password. Click the secure link below to create a new password. If you did not request this, you can safely ignore this email — your password will stay the same.",
      buttonLabel: "Reset Password",
      buttonUrl: resetUrl,
      footnote: "This link expires shortly for your security. If the button doesn't work, copy and paste the link into your browser.",
    }),
    text: `Reset your CreatorsForge.io password\n\nWe received a request to reset your password. Open this secure link to create a new password:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
  };
}

export function passwordChangedEmail() {
  const securityUrl = `${APP_URL}/dashboard/settings`;
  return {
    subject: "Your CreatorsForge.io password was changed",
    html: layout({
      heading: "Your password was changed",
      body: "Your CreatorsForge.io account password was changed successfully. If you made this change, no further action is needed. If you did not make this change, please secure your account immediately.",
      buttonLabel: "Review Account Security",
      buttonUrl: securityUrl,
    }),
    text: `Your CreatorsForge.io password was changed successfully. If this wasn't you, secure your account now: ${securityUrl}`,
  };
}

export function suspiciousActivityEmail(details: string) {
  const securityUrl = `${APP_URL}/dashboard/settings`;
  return {
    subject: "Security alert on your CreatorsForge.io account",
    html: layout({
      heading: "Unusual activity detected",
      body: `We noticed activity that may need your attention: ${details}. If this was you, no action is needed. If not, review your account security right away.`,
      buttonLabel: "Review Account Security",
      buttonUrl: securityUrl,
    }),
    text: `Security alert on your CreatorsForge.io account: ${details}. Review your security: ${securityUrl}`,
  };
}

// ---- Credit & subscription notification emails --------------------------
const CREDITS_URL = `${APP_URL}/dashboard/credits`;
const BILLING_URL = `${APP_URL}/dashboard/billing`;
const PLANS_URL = `${APP_URL}/dashboard/billing/plans`;
const SUPPORT_URL = `${APP_URL}/dashboard/support`;
const link = (url: string, label: string) => `<a href="${url}" style="color:#4d7c0f;font-weight:600;text-decoration:underline">${label}</a>`;
const SUPPORT_FOOT = `Need help? Contact ${link(SUPPORT_URL, "support")}. Manage alerts in Settings → Notifications.`;

export type CreditEmailCtx = { name?: string | null; planName: string; remaining: number; used: number };

function creditBody(ctx: CreditEmailCtx, lead: string): string {
  return `${lead}<br/><br/>
    <b>Plan:</b> ${ctx.planName}<br/>
    <b>Credits remaining:</b> ${ctx.remaining.toLocaleString()}<br/>
    <b>Credits used:</b> ${ctx.used.toLocaleString()}<br/><br/>
    Top up any time from your ${link(CREDITS_URL, "Credit Wallet")}, or review your ${link(BILLING_URL, "Billing")}.`;
}

export function creditLowEmail(ctx: CreditEmailCtx) {
  return {
    subject: "Your CreatorsForge.io credits are running low",
    html: layout({ heading: "Your credits are running low", body: creditBody(ctx, `Hi ${ctx.name || "there"}, you've used about 75% of your credits.`), buttonLabel: "Top Up Credits", buttonUrl: CREDITS_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io credits are running low. Plan ${ctx.planName}, ${ctx.remaining} remaining. Top up: ${CREDITS_URL}`,
  };
}
export function creditCriticalEmail(ctx: CreditEmailCtx) {
  return {
    subject: "Your CreatorsForge.io credits are almost finished",
    html: layout({ heading: "Your credits are almost finished", body: creditBody(ctx, `Hi ${ctx.name || "there"}, you have under 10% of your credits left. Top up now to avoid interruption.`), buttonLabel: "Top Up Credits", buttonUrl: CREDITS_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io credits are almost finished (${ctx.remaining} left). Top up: ${CREDITS_URL}`,
  };
}
export function creditExhaustedEmail(ctx: CreditEmailCtx) {
  return {
    subject: "Your CreatorsForge.io credits are exhausted",
    html: layout({ heading: "You're out of credits", body: creditBody(ctx, `Hi ${ctx.name || "there"}, you've used all your credits. Generation is paused until you top up — editing and browsing stay available.`), buttonLabel: "Top Up Credits", buttonUrl: CREDITS_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io credits are exhausted. Top up to continue: ${CREDITS_URL}`,
  };
}

export function topupSuccessEmail(credits: number) {
  return {
    subject: "Your CreatorsForge.io credit top-up was successful",
    html: layout({ heading: "Credits added", body: `${credits.toLocaleString()} credits were added to your wallet and are ready to use. Thank you!`, buttonLabel: "Open Credit Wallet", buttonUrl: CREDITS_URL, footnote: SUPPORT_FOOT }),
    text: `${credits} credits were added to your CreatorsForge.io wallet: ${CREDITS_URL}`,
  };
}

const REMINDER_SUBJECTS: Record<number, string> = {
  14: "Your CreatorsForge.io subscription renews soon",
  7: "Your CreatorsForge.io subscription renewal is coming up",
  3: "Your CreatorsForge.io subscription renews in 3 days",
  1: "Your CreatorsForge.io subscription renews tomorrow",
};
export function subscriptionReminderEmail(opts: { planName: string; days: number; renewalDate: string; autoRenews?: boolean }) {
  const autoRenews = opts.autoRenews !== false;
  const when = opts.days === 1 ? "tomorrow" : `in ${opts.days} days`;
  if (!autoRenews) {
    // Crypto plans are paid by hand and never renew on their own, so say what the customer has to do.
    const subject = opts.days === 1 ? "Your CreatorsForge.io plan ends tomorrow" : `Your CreatorsForge.io plan ends in ${opts.days} days`;
    return {
      subject,
      html: layout({ heading: subject, body: `Your <b>${opts.planName}</b> plan ends ${when} (${opts.renewalDate}). Crypto plans do not renew by themselves, so renew before then to keep your plan and its monthly credits. After the end date you still get 7 more days before the plan goes back to Free.`, buttonLabel: "Renew my plan", buttonUrl: PLANS_URL, footnote: SUPPORT_FOOT }),
      text: `Your CreatorsForge.io ${opts.planName} plan ends ${when} (${opts.renewalDate}). Crypto plans do not renew by themselves. Renew: ${PLANS_URL}`,
    };
  }
  const subject = REMINDER_SUBJECTS[opts.days] || "Your CreatorsForge.io subscription renews soon";
  return {
    subject,
    html: layout({ heading: subject, body: `Your <b>${opts.planName}</b> plan renews ${when} (${opts.renewalDate}). No action is needed if your payment details are up to date.`, buttonLabel: "Manage Billing", buttonUrl: BILLING_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io ${opts.planName} subscription renews ${when} (${opts.renewalDate}). Manage: ${BILLING_URL}`,
  };
}
/** Crypto plan: the paid period ended; full access continues until `lastDay`. */
export function cryptoGraceEmail(opts: { planName: string; endedOn: string; lastDay: string }) {
  const subject = "Your CreatorsForge.io plan has ended - you have 7 days to renew";
  return {
    subject,
    html: layout({ heading: "Your plan period has ended", body: `Your <b>${opts.planName}</b> plan ended on ${opts.endedOn}. Crypto plans do not renew by themselves, so we are keeping everything switched on for you until the end of <b>${opts.lastDay}</b>. Renew by then and nothing changes. If you do not, your account goes back to the Free plan. Your credits are kept either way.`, buttonLabel: "Renew my plan", buttonUrl: PLANS_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io ${opts.planName} plan ended on ${opts.endedOn}. Everything stays on until the end of ${opts.lastDay}. Renew to keep your plan: ${PLANS_URL}`,
  };
}
/** Crypto plan: last day of the grace period. */
export function cryptoGraceFinalEmail(opts: { planName: string; lastDay: string }) {
  const subject = "Last day: renew your CreatorsForge.io plan to keep it";
  return {
    subject,
    html: layout({ heading: "Your plan ends after today", body: `Today (<b>${opts.lastDay}</b>) is the last day of your <b>${opts.planName}</b> plan. Renew now and everything carries on. Otherwise your account moves to the Free plan tomorrow. Your credits stay in your wallet.`, buttonLabel: "Renew my plan", buttonUrl: PLANS_URL, footnote: SUPPORT_FOOT }),
    text: `Last day of your CreatorsForge.io ${opts.planName} plan (${opts.lastDay}). Renew: ${PLANS_URL}`,
  };
}
/** Crypto plan: the grace period is over and the account is back on Free. */
export function cryptoDowngradedEmail(opts: { planName: string }) {
  const subject = "Your CreatorsForge.io plan has ended";
  return {
    subject,
    html: layout({ heading: "Your account is back on the Free plan", body: `Your <b>${opts.planName}</b> plan was not renewed, so your account is now on the Free plan. Your credits and everything you created are still there. Renew any time and your plan comes back straight away.`, buttonLabel: "Renew my plan", buttonUrl: PLANS_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io ${opts.planName} plan ended and your account is on the Free plan. Your credits are kept. Renew: ${PLANS_URL}`,
  };
}
export function paymentFailedEmail(planName: string) {
  return {
    subject: "There was a problem with your CreatorsForge.io payment",
    html: layout({ heading: "Your payment didn't go through", body: `We couldn't process the payment for your <b>${planName}</b> plan. Please update your payment method to keep your subscription active.`, buttonLabel: "Update Payment Method", buttonUrl: BILLING_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io payment for ${planName} failed. Update payment: ${BILLING_URL}`,
  };
}
export function subscriptionExpiredEmail(planName: string) {
  return {
    subject: "Your CreatorsForge.io subscription has expired",
    html: layout({ heading: "Your subscription has expired", body: `Your <b>${planName}</b> subscription has ended. Renew any time to restore your plan's monthly credits and features.`, buttonLabel: "Renew Subscription", buttonUrl: BILLING_URL, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io ${planName} subscription has expired. Renew: ${BILLING_URL}`,
  };
}
export function subscriptionRenewedEmail(planName: string) {
  return {
    subject: "Your CreatorsForge.io subscription was renewed",
    html: layout({ heading: "Subscription renewed", body: `Your <b>${planName}</b> subscription renewed successfully and your monthly credits have been refreshed. Thank you for being with CreatorsForge.io!`, buttonLabel: "Open Dashboard", buttonUrl: `${APP_URL}/dashboard`, footnote: SUPPORT_FOOT }),
    text: `Your CreatorsForge.io ${planName} subscription renewed. ${APP_URL}/dashboard`,
  };
}

// ---- Weekly usage summary ----------------------------------------------
export type WeeklyEmailReport = {
  weekStart: string; weekEnd: string;
  creditsUsed: number; creditsRemaining: number; creditsToppedUp: number; monthlyCredits: number; purchasedCredits: number; estimatedDaysRemaining: number | null;
  videosCreated: number; seoArticlesCreated: number; imagesCreated: number; voiceoversCreated: number; adsCreated: number; booksCreated: number; chaptersCreated: number;
  postsPublished: number; postsScheduled: number; postsFailed: number; upcomingPosts: number;
  automationsActive: number; automationJobsDone: number; automationsPaused: number; automationJobsFailed: number;
  subscriptionStatus: string; plan: string; renewalDate: string | null;
  recommendations: string[];
};

function statRow(label: string, value: number | string): string {
  return `<tr><td style="padding:4px 0;color:#3f4b39">${label}</td><td style="padding:4px 0;text-align:right;font-weight:700">${value}</td></tr>`;
}
function section(title: string, rows: string): string {
  return `<tr><td style="padding:18px 0 6px;font-size:14px;font-weight:700;color:#0f1b0a;border-top:1px solid #eee">${title}</td></tr>
    <tr><td><table role="presentation" width="100%" style="font-size:13px">${rows}</table></td></tr>`;
}

export function weeklySummaryEmail(name: string | null, r: WeeklyEmailReport) {
  const recs = r.recommendations.map((x) => `<li style="margin:4px 0">${x}</li>`).join("");
  const body = `Hi ${name || "there"}, here's your CreatorsForge.io activity for <b>${r.weekStart} → ${r.weekEnd}</b>.
    <table role="presentation" width="100%" style="margin-top:8px">
      ${section("Credit Summary", [
        statRow("Credits used this week", r.creditsUsed.toLocaleString()),
        statRow("Credits remaining", r.creditsRemaining.toLocaleString()),
        statRow("Purchased credits", r.purchasedCredits.toLocaleString()),
        statRow("Monthly credits", r.monthlyCredits.toLocaleString()),
        statRow("Estimated days remaining", r.estimatedDaysRemaining ?? "—"),
      ].join(""))}
      ${section("Content Created", [
        statRow("Videos", r.videosCreated), statRow("SEO articles", r.seoArticlesCreated),
        statRow("Ads", r.adsCreated), statRow("Books / chapters", `${r.booksCreated} / ${r.chaptersCreated}`),
        statRow("Images", r.imagesCreated), statRow("Voiceovers", r.voiceoversCreated),
      ].join(""))}
      ${section("Publishing", [
        statRow("Published posts", r.postsPublished), statRow("Scheduled posts", r.postsScheduled),
        statRow("Failed jobs", r.postsFailed), statRow("Upcoming this week", r.upcomingPosts),
      ].join(""))}
      ${section("Automation", [
        statRow("Active automations", r.automationsActive), statRow("Completed jobs", r.automationJobsDone),
        statRow("Paused automations", r.automationsPaused), statRow("Failed automations", r.automationJobsFailed),
      ].join(""))}
      ${section("Billing", [
        statRow("Current plan", r.plan), statRow("Status", r.subscriptionStatus),
        statRow("Renewal date", r.renewalDate ? r.renewalDate.slice(0, 10) : "—"),
      ].join(""))}
    </table>
    <div style="margin-top:16px;padding:12px 14px;background:#f7fee7;border-radius:10px">
      <b>Recommended next actions</b><ul style="margin:8px 0 0;padding-left:18px;color:#3f4b39">${recs}</ul>
    </div>
    <div style="margin-top:16px;font-size:13px">
      ${link(`${APP_URL}/dashboard`, "View Dashboard")} &nbsp;·&nbsp;
      ${link(CREDITS_URL, "Top Up Credits")} &nbsp;·&nbsp;
      ${link(BILLING_URL, "Manage Subscription")} &nbsp;·&nbsp;
      ${link(`${APP_URL}/dashboard/calendar`, "Publishing Calendar")}
    </div>`;
  return {
    subject: "Your weekly CreatorsForge.io usage summary",
    html: layout({ heading: "CreatorsForge.io Weekly Summary", body, buttonLabel: "View Full Weekly Report", buttonUrl: `${APP_URL}/dashboard/reports/weekly`, footnote: SUPPORT_FOOT }),
    text: `Your weekly CreatorsForge.io summary (${r.weekStart}–${r.weekEnd}): ${r.creditsUsed} credits used, ${r.creditsRemaining} remaining, ${r.videosCreated} videos, ${r.postsPublished} posts published. Full report: ${APP_URL}/dashboard/reports/weekly`,
  };
}

const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type IndexingDigestGroup = { site: string; pages: { title: string; url: string; days: number; why: string }[] };

/** Weekly follow-up: pages live a week or more that Google has not indexed yet. */
export function indexingDigestEmail(name: string | null, groups: IndexingDigestGroup[]) {
  const total = groups.reduce((n, g) => n + g.pages.length, 0);
  const blocks = groups.map((g) => {
    const rows = g.pages.slice(0, 8).map((p) => `<li style="margin:8px 0">
        <a href="${escHtml(p.url)}" style="color:#0f1b0a;font-weight:600">${escHtml(p.title)}</a>
        <span style="color:#8a9382"> · live ${p.days} days</span><br/>
        <span style="font-size:12px;color:#5b6654">${escHtml(p.why)}</span></li>`).join("");
    const more = g.pages.length > 8 ? `<li style="color:#8a9382">…and ${g.pages.length - 8} more</li>` : "";
    return `<div style="margin-top:14px"><b>${escHtml(g.site)}</b> · ${g.pages.length} page${g.pages.length === 1 ? "" : "s"}<ul style="margin:6px 0 0;padding-left:18px">${rows}${more}</ul></div>`;
  }).join("");
  const body = `Hi ${escHtml(name || "there")}, ${total} of your pages ${total === 1 ? "has" : "have"} been live for a week or more, but Google has not added ${total === 1 ? "it" : "them"} to its index yet.${blocks}
    <div style="margin-top:16px;padding:12px 14px;background:#f7fee7;border-radius:10px">
      <b>What to do</b><ol style="margin:8px 0 0;padding-left:18px;color:#3f4b39">
        <li style="margin:4px 0">Open Indexing and make sure your sitemap was sent and shows no errors.</li>
        <li style="margin:4px 0">In Google Search Console, paste a page address in the top bar and press <b>Request indexing</b>. Google only allows that button to be pressed by hand.</li>
        <li style="margin:4px 0">Give it a few more days. Nobody can force Google to index a page.</li>
      </ol>
    </div>`;
  return {
    subject: `${total} page${total === 1 ? " is" : "s are"} not in Google yet`,
    html: layout({ heading: "Pages waiting to be indexed", body, buttonLabel: "Open Indexing", buttonUrl: `${APP_URL}/dashboard/seo/indexing`, footnote: `You get this once a week, only when something is waiting. Turn it off in Settings → Notifications (weekly summary email).` }),
    text: `${total} page${total === 1 ? "" : "s"} live a week or more are not in Google yet. Open ${APP_URL}/dashboard/seo/indexing to follow up.`,
  };
}

// ---- Two-Factor Authentication emails ------------------------------------
const SECURITY_URL = `${APP_URL}/dashboard/settings`;

export function twoFactorEnabledEmail() {
  return {
    subject: "Two-factor authentication enabled on your CreatorsForge.io account",
    html: layout({
      heading: "Two-factor authentication is on",
      body: "Two-factor authentication was just enabled on your CreatorsForge.io account. From now on, logging in requires your password plus a verification code. Save your backup codes somewhere safe — they can help you recover your account if you lose access to your authenticator app. If you did not enable this, secure your account immediately.",
      buttonLabel: "Review Security Settings",
      buttonUrl: SECURITY_URL,
    }),
    text: `Two-factor authentication was enabled on your CreatorsForge.io account. If this wasn't you, review your security now: ${SECURITY_URL}`,
  };
}

export function twoFactorDisabledEmail() {
  return {
    subject: "Your CreatorsForge.io 2FA settings were changed",
    html: layout({
      heading: "Two-factor authentication was turned off",
      body: "Two-factor authentication was just disabled on your CreatorsForge.io account. Your account is now protected by your password only. If you did not make this change, reset your password and re-enable 2FA immediately.",
      buttonLabel: "Review Security Settings",
      buttonUrl: SECURITY_URL,
    }),
    text: `Two-factor authentication was disabled on your CreatorsForge.io account. If this wasn't you, secure your account now: ${SECURITY_URL}`,
  };
}

export function backupCodesRegeneratedEmail() {
  return {
    subject: "Your CreatorsForge.io 2FA settings were changed",
    html: layout({
      heading: "New backup codes generated",
      body: "A new set of two-factor backup codes was just generated for your CreatorsForge.io account. All previous backup codes no longer work. If you did not request new codes, secure your account immediately.",
      buttonLabel: "Review Security Settings",
      buttonUrl: SECURITY_URL,
    }),
    text: `New 2FA backup codes were generated for your CreatorsForge.io account; old codes are now invalid. If this wasn't you: ${SECURITY_URL}`,
  };
}

export function twoFactorFailedAttemptsEmail(count: number) {
  return {
    subject: "Security alert: Failed 2FA attempts detected",
    html: layout({
      heading: "Failed verification attempts on your account",
      body: `We detected ${count} failed two-factor verification attempts on your CreatorsForge.io account. If this was you having trouble with your authenticator, you can use a backup code. If this wasn't you, your password may be compromised — change it now.`,
      buttonLabel: "Secure My Account",
      buttonUrl: SECURITY_URL,
    }),
    text: `${count} failed 2FA attempts were detected on your CreatorsForge.io account. If this wasn't you, change your password now: ${SECURITY_URL}`,
  };
}

export function twoFactorEmailCode(code: string, purpose: "login" | "action" | "setup") {
  const what = purpose === "login" ? "log in to" : purpose === "setup" ? "set up 2FA on" : "confirm a sensitive action on";
  return {
    subject: `${code} is your CreatorsForge.io verification code`,
    html: layout({
      heading: "Your verification code",
      body: `Use this code to ${what} your CreatorsForge.io account:<br><br><span style="font-size:28px;font-weight:800;letter-spacing:6px">${code}</span><br><br>The code expires in 10 minutes. Never share it with anyone — CreatorsForge staff will never ask for it.`,
      footnote: "If you didn't request this code, you can ignore this email, but consider changing your password.",
    }),
    text: `Your CreatorsForge.io verification code is ${code}. It expires in 10 minutes. Never share this code.`,
  };
}
