/** The words of every content-policy email, in one place. Pure functions. */
export const SUPPORT_EMAIL = "hello@creatorsforge.io";
export const RULES_URL = "https://www.creatorsforge.io/terms";

export type Mail = { subject: string; text: string; html: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function mail(subject: string, paragraphs: string[]): Mail {
  const all = ["Hello,", ...paragraphs, "CreatorsForge Team"];
  return { subject, text: all.join("\n\n"), html: all.map((p) => `<p>${esc(p)}</p>`).join("") };
}

const RULES = `CreatorsForge does not write, publish or promote content for illegal drugs, drug ingredients, unlicensed weapon sales or other prohibited goods. Our rules: ${RULES_URL}`;

export type Stage = "warning-1" | "warning-2" | "review";

export function violationMail(stage: Stage, subjectName: string, reason: string): Mail {
  const what = `We could not accept ${subjectName}. Reason: it ${reason}.`;
  const appeal = `If you believe this is a mistake, or you hold a licence for this business, send your proof to ${SUPPORT_EMAIL}.`;
  if (stage === "review") {
    return mail("Your CreatorsForge account is under review", [what, RULES, "Because of this, your account is now under review and may be closed.", appeal]);
  }
  const first = stage === "warning-1";
  return mail(first ? "Warning 1 of 2: we cannot accept this website or topic" : "Final warning (2 of 2): we cannot accept this website or topic", [
    what,
    RULES,
    first
      ? "This is your first warning. You can keep using your account for websites that sell legal products. After two warnings, another violation puts your account up for closure."
      : "This is your second and final warning. Another violation puts your account up for closure. You can keep using your account for websites that sell legal products.",
    appeal,
  ]);
}

export function banMail(reason: string): Mail {
  return mail("Your CreatorsForge account has been closed", [
    "We have closed your CreatorsForge account.",
    `Reason: ${reason.trim().replace(/\.+$/, "")}.`,
    RULES,
    `If you believe this is a mistake, send your licence or other proof to ${SUPPORT_EMAIL} within 14 days.`,
  ]);
}
