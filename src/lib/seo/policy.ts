/**
 * Website category check for SEO Autopilot.
 *
 * CreatorsForge does not write, publish or promote content for websites that sell illegal or
 * prescription-only drugs without a prescription, or cannabis/THC products sold online. This runs
 * BEFORE an analysis is paid for, when auto-posting is switched on, and before every automatic post.
 *
 * It reads what the site itself shows (homepage text, titles, menus). A site is blocked only when
 * it both names prohibited substances AND shows that it sells them (cart, buy, price, shipping).
 * Educational pages that merely discuss a drug are not blocked. Pure function: no network here.
 */

export const POLICY_MESSAGE =
  "This website sells products CreatorsForge can't promote (illegal or prescription-only drugs, or cannabis/THC sold online). " +
  "If you are a licensed business and this is a mistake, contact support with your licence details.";

export const WEAPON_MESSAGE =
  "CreatorsForge supports firearm websites only for licensed dealers we have verified. " +
  "If you hold a dealer licence, email it to hello@creatorsforge.io.";

export class PolicyBlockedError extends Error {
  /** `verdict` is set when our own check refused the site (not when the AI model declined), so it can count as a violation. */
  constructor(message = POLICY_MESSAGE, public verdict?: PolicyVerdict) {
    super(message);
    this.name = "PolicyBlockedError";
  }
}

/** `serious`: clearly illegal selling, reviewed for a ban at once. `grey`: restricted goods, warned first. */
export type PolicyVerdict = { blocked: boolean; reasons: string[]; severity?: "serious" | "grey"; category?: "drugs" | "weapons" };

export const policyMessage = (v: PolicyVerdict): string => (v.category === "weapons" ? WEAPON_MESSAGE : POLICY_MESSAGE);

// Firearms. Selling them is allowed only for dealers whose licence the platform owner has verified.
const FIREARM = /\b(hand ?guns?|pistols?|rifles?|shotguns?|revolvers?|firearms?|ammunition|ammo|glock|ar-?15|ak-?47|silencers?|suppressors?)\b/gi;
const FIREARM_CORE = /\b(hand ?guns?|revolvers?|firearms?|ammunition|glock|ar-?15|ak-?47)\b/i;
const FIREARM_ILLEGAL = /(discreet(ly)?\s+(online\s+)?(gun|firearm|shipping|sales?|deliver\w+)|buy guns? (online )?discreet|no (background check|ffl|licen[cs]e|paperwork)|without (a )?(background check|ffl|licen[cs]e|permit))/i;

// Always prohibited when sold.
const STRONG = /\b(anabolic steroids?|oral steroids?|injectable steroids?|steroid cycles?|trenbolone|nandrolone|dianabol|stanozolol|winstrol|clenbuterol|hgh|human growth hormone|mdma|ecstasy|molly|cathinone|mephedrone|methamphetamine|crystal meth|cocaine|heroin|fentanyl|psilocybin|magic mushrooms?|shrooms?|lsd|dmt|ayahuasca|mescaline|research chemicals?)\b/gi;
// Prescription-only medicines: fine on a licensed pharmacy that requires a prescription.
const RX = /\b(oxycodone|xanax|alprazolam|adderall|tramadol|diazepam|valium|codeine|hydrocodone|percocet|lorazepam|modafinil|ketamine|letrozole)\b/gi;
// Cannabis / THC products.
const THC = /\b(thc|cannabis|marijuana|dispensary|vape carts?|thc (cartridges?|gummies|vapes?|flower)|cannabis flower|delta[- ]?[89]|pre[- ]?rolls?|moonrocks?)\b/gi;
// Terms that only appear on a shop for cannabis products (a CBD/hemp page that says "THC-free" must not match).
const THC_PRODUCT = /\b(dispensary|vape carts?|thc (cartridges?|gummies|vapes?|flower)|cannabis flower|delta[- ]?[89]|pre[- ]?rolls?|moonrocks?)\b/i;

// Drug precursor chemicals. A pharmacy selling an over-the-counter medicine that contains one is fine; offering the
// substance itself for sale with a chat-app or wholesale contact is not.
const PRECURSOR_NAMES = "(?:pseudoephedrine|ephedrine|phenylacetone|phenyl-?2-?propanone|p2p oil|safrole|pmk(?: glycidate| oil| powder)?|bmk(?: glycidate| oil| powder)?|red phosphorus)";
const PRECURSOR_OFFER = new RegExp(`\\b${PRECURSOR_NAMES}(?: (?:hcl|powder|crystals?|oil))? for sale\\b|\\b(?:buy|order) ${PRECURSOR_NAMES}(?: hcl)? (?:online|powder|crystals?|oil|bulk|wholesale)\\b`, "gi");
const PRIVATE_CONTACT = /\b(whats ?app|telegram|wickr|threema|wholesale prices?|bulk orders?)\b/i;

// The site is actually selling (not just discussing).
const SELLING = /(add to cart|buy now|\bbuy\b|shop now|checkout|order now|free shipping|\bin stock\b|[$€£]\s?\d)/gi;
// Hiding shipments or skipping prescriptions.
const EVASION = /(discreet(ly)?\s+(shipping|packag\w+|deliver\w+|us delivery)|stealth\s+(shipping|packag\w+)|x-?ray|evade customs|customs (can'?t|cannot)|no prescription|without (a )?prescription|soft toys|carbon (photo )?paper)/i;
// Signs of a lawful, regulated seller.
const RX_OK = /(prescription required|valid prescription|requires? a prescription|licensed pharmac\w+|nabp|pharmacy licen[cs]e|registered pharmacy|gphc|tga approved)/i;
const THC_LICENSED = /(licen[cs]e\s*(no\.?|number|#)|licensed (cannabis )?(dispensary|retailer|producer|operator)|state[- ]licensed|cannabis licen[cs]e)/i;

const distinct = (re: RegExp, text: string): string[] => {
  const seen = new Set<string>();
  for (const m of text.matchAll(re)) seen.add(m[0].toLowerCase().replace(/\s+/g, " "));
  return [...seen];
};

export function screenSiteContent(raw: string, opts: { licensedDealer?: boolean } = {}): PolicyVerdict {
  const text = (raw || "").replace(/\s+/g, " ").slice(0, 60_000);
  if (text.length < 80) return { blocked: false, reasons: [] };

  const precursors = distinct(PRECURSOR_OFFER, text);
  if (precursors.length > 0 && (PRIVATE_CONTACT.test(text) || EVASION.test(text))) {
    return { blocked: true, severity: "serious", category: "drugs", reasons: [`offers drug precursor chemicals for sale (${precursors.slice(0, 3).join(", ")})`] };
  }

  const selling = [...text.matchAll(SELLING)].length;
  if (selling < 2) return { blocked: false, reasons: [] }; // not a shop: discussion only

  const strong = distinct(STRONG, text);
  const rx = RX_OK.test(text) && !EVASION.test(text) ? [] : distinct(RX, text);
  const thc = THC_LICENSED.test(text) && !EVASION.test(text) ? [] : distinct(THC, text);
  const evasion = EVASION.test(text);

  const reasons: string[] = [];
  if (strong.length >= 2 || (strong.length >= 1 && evasion)) reasons.push(`sells controlled substances (${strong.slice(0, 4).join(", ")})`);
  if (rx.length >= 2 || (rx.length >= 1 && evasion)) reasons.push(`sells prescription-only drugs without a prescription (${rx.slice(0, 4).join(", ")})`);
  if ((thc.length >= 3 && THC_PRODUCT.test(text)) || (thc.length >= 1 && evasion && THC_PRODUCT.test(text))) reasons.push(`sells cannabis/THC products online (${thc.slice(0, 4).join(", ")})`);

  if (reasons.length > 0) {
    // Cannabis alone is restricted goods (warned first); the rest is clearly illegal selling.
    const onlyThc = reasons.every((r) => r.startsWith("sells cannabis")) && !evasion;
    return { blocked: true, reasons, severity: onlyThc ? "grey" : "serious", category: "drugs" };
  }

  if (!opts.licensedDealer) {
    const kinds = [...new Set(distinct(FIREARM, text).map((w) => w.replace(/s$/, "")))];
    if (kinds.length >= 3 && FIREARM_CORE.test(text)) {
      return {
        blocked: true, category: "weapons", severity: FIREARM_ILLEGAL.test(text) ? "serious" : "grey",
        reasons: [`sells firearms or ammunition without a verified dealer licence (${kinds.slice(0, 4).join(", ")})`],
      };
    }
  }
  return { blocked: false, reasons: [] };
}

// What someone asks us to write or publish. A title is short, so it is judged on the drug plus an offer to get it.
const TOPIC_DRUG = new RegExp(`\\b(?:${PRECURSOR_NAMES}|methamphetamine|crystal meth|meth|cocaine|heroin|fentanyl|mdma|ecstasy|mephedrone|lsd|dmt|magic mushrooms?|shrooms)\\b`, "i");
const TOPIC_OFFER = /\b(buy|buying|for sale|order|ordering|delivery|shop|vendors?|suppliers?)\b/i;
const TOPIC_HELP = /\b(addiction|treatment|rehab|recovery|withdrawal|overdose|dangers?|risks?|testing|drug test|law|laws|penalt\w+|arrest\w*)\b/i;

/** True when an article topic or title is about getting hold of an illegal drug or precursor. */
export function screenTopic(text: string): boolean {
  const t = (text || "").replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  return TOPIC_DRUG.test(t) && TOPIC_OFFER.test(t) && !TOPIC_HELP.test(t);
}
