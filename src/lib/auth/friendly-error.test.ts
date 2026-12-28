import { describe, expect, it } from "vitest";
import { friendlyAuthError } from "./friendly-error";

describe("friendlyAuthError", () => {
  it("explains the email limit on signup and points to Google", () => {
    const t = friendlyAuthError("email rate limit exceeded", "signup");
    expect(t).toMatch(/confirmation emails/);
    expect(t).toMatch(/Google/);
    expect(t).not.toMatch(/rate limit/i);
  });
  it("asks for patience on login", () => {
    expect(friendlyAuthError("Request rate limit reached", "login")).toMatch(/wait a few minutes/);
  });
  it("leaves other messages alone", () => {
    expect(friendlyAuthError("Invalid login credentials", "login")).toBe("Invalid login credentials");
    expect(friendlyAuthError(undefined, "signup")).toBe("Something went wrong.");
  });
});
