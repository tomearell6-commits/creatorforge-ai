/** Turns the raw error from the login service into something a customer can act on. */
export function friendlyAuthError(message: string | undefined, mode: "login" | "signup"): string {
  const m = (message ?? "").trim();
  if (/rate limit|too many requests|over_.*_rate_limit/i.test(m)) {
    return mode === "signup"
      ? "We're sending a lot of confirmation emails right now. Please try again in a little while, or use \"Continue with Google\" above, which needs no email."
      : "Too many attempts. Please wait a few minutes and try again.";
  }
  return m || "Something went wrong.";
}
