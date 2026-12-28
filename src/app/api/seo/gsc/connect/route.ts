import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { apiError, readJsonBody } from "@/lib/api/respond";
import { authorizeUrl, gscConfigured } from "@/lib/gsc/google";

/**
 * Start connecting a Google account. Sets a one-time state cookie, checked in the callback.
 * Body (optional): { write?: boolean, setup?: boolean, back?: "indexing", email?: string }
 *  - write: also ask for the permission to submit sitemaps (only when the user chose that)
 *  - setup: also ask to verify and add the website for them (only when the user chose that)
 *  - back:  where to return the user afterwards
 *  - email: the Google account to pre-select (when upgrading an existing connection)
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiError("Unauthorized", 401);
  if (!gscConfigured()) {
    return NextResponse.json({ available: false, message: "Google Search Console isn't set up on this server yet (missing Google client keys)." });
  }
  const body = (await readJsonBody<{ write?: boolean; setup?: boolean; back?: string; email?: string }>(request)) ?? {};
  const state = crypto.randomUUID();
  const hint = typeof body.email === "string" && /^[^@\s]+@[^@\s]+$/.test(body.email) ? body.email : undefined;
  const res = NextResponse.json({ available: true, authorizeUrl: authorizeUrl(state, body.setup === true ? "setup" : body.write === true ? "write" : "read", hint) });
  const cookie = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" };
  res.cookies.set("gsc_oauth_state", state, cookie);
  res.cookies.set("gsc_oauth_back", body.back === "indexing" ? "indexing" : "results", cookie);
  return res;
}
