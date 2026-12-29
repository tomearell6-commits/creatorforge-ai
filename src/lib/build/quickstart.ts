/**
 * "Create my website" quick start: the plain-language form behind the one-page website flow.
 * Pure helpers (no network), so the rules are easy to test.
 */
import { BUILD_CREDIT_COSTS } from "@/config/buildStudio";
import type { SiteTemplateId } from "@/lib/build/site";

/** What the visitor should do on the site, in words a business owner uses. */
export const QUICK_GOALS = [
  { id: "enquiries", label: "Get enquiries", hint: "Visitors contact me or ask for a quote", goal: "Leads" },
  { id: "sell", label: "Sell products or services", hint: "Visitors see what I offer and buy or order", goal: "Sales" },
  { id: "bookings", label: "Get bookings", hint: "Visitors book a call, visit or appointment", goal: "Bookings" },
  { id: "showcase", label: "Show my work", hint: "A professional home for my brand or portfolio", goal: "Brand awareness" },
] as const;
export type QuickGoalId = (typeof QUICK_GOALS)[number]["id"];

/** The three looks, each tied to one site template and one writing style. */
export const QUICK_LOOKS: { id: SiteTemplateId; name: string; hint: string; style: string }[] = [
  { id: "modern", name: "Clean & modern", hint: "Bright and friendly. Works for most businesses.", style: "Modern" },
  { id: "bold", name: "Bold & strong", hint: "Dark, high contrast, big headlines.", style: "Bold" },
  { id: "minimal", name: "Simple & elegant", hint: "Quiet, lots of white space.", style: "Minimal" },
];

/** What the whole thing costs, so nobody is surprised: writing the site + putting it online. */
export const QUICK_COSTS = {
  write: BUILD_CREDIT_COSTS.fullPackage,
  publish: BUILD_CREDIT_COSTS.publishSite,
  total: BUILD_CREDIT_COSTS.fullPackage + BUILD_CREDIT_COSTS.publishSite,
} as const;

export type QuickInput = {
  name: string;
  what: string;
  where?: string;
  customers?: string;
  contactEmail?: string;
};

export const QUICK_LIMITS = { name: 60, what: 600, where: 80, customers: 200 } as const;

/** Friendly message for the first thing that is missing or wrong, or null when the form is fine. */
export function validateQuick(i: QuickInput): string | null {
  if (!i.name.trim()) return "Please tell us your business name.";
  if (i.name.trim().length > QUICK_LIMITS.name) return `Your business name is a bit long (max ${QUICK_LIMITS.name} letters).`;
  if (i.what.trim().length < 15) return "Please describe what you do in a sentence or two, so we can write your pages.";
  if (i.what.trim().length > QUICK_LIMITS.what) return `Please shorten the description (max ${QUICK_LIMITS.what} letters).`;
  const email = i.contactEmail?.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "That contact email does not look right. Fix it or leave it empty.";
  return null;
}

/** The brief the writer receives. It must keep the owner's real business name. */
export function composeIdea(i: QuickInput): string {
  const parts = [
    `Business name: ${i.name.trim()}. Use exactly this name; never invent a different one.`,
    `What the business does: ${i.what.trim()}`,
  ];
  if (i.where?.trim()) parts.push(`Where it operates: ${i.where.trim()}.`);
  parts.push("Write the real website pages for this business (home, about, services or products, contact and so on). Use only facts given here; do not invent prices, awards, addresses or testimonials.");
  return parts.join("\n");
}

/** Put the owner's own business name first, so the site shows it as its brand. */
export function withBusinessName(names: string[] | undefined, name: string): string[] {
  const own = name.trim();
  const rest = (names ?? []).filter((n) => n && n.trim().toLowerCase() !== own.toLowerCase());
  return [own, ...rest];
}
