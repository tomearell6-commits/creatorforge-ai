/**
 * Firearm websites whose dealer licence the platform owner has checked. Add the host here (without "www.") only after
 * seeing the licence; a website saying it is licensed is not enough.
 */
export const VERIFIED_DEALER_HOSTS: readonly string[] = [];

export function isVerifiedDealer(siteUrl: string): boolean {
  try {
    return VERIFIED_DEALER_HOSTS.includes(new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, ""));
  } catch {
    return false;
  }
}
