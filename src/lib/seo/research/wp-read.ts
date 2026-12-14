/**
 * Read a website through the owner's own WordPress connection (server-only). Some hosts show the
 * page reader a "checking your browser" page; the site's API, used with the owner's saved login,
 * still gives the products and pages. Only for a WordPress site the same user connected.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/security/secrets";
import { normalizeSite, WP_USER_AGENT } from "@/lib/publishing/providers/wordpress";
import { fetchWithTimeout } from "@/lib/http";
import { hostOf } from "./evidence";

export type OwnSiteContent = { title: string; text: string };

const PAGE_SLUGS = "home,about,about-us,contact,contact-us,shipping,delivery,shipping-delivery,payment,faq,faqlist,terms,how-do-i-import,services";

/** WordPress HTML → plain text (no scripts, styles, shortcodes or tags). */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[\/?[a-z][^\]]*\]/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

type Rendered = { rendered?: string };

export async function readWordPressContent(base: string, auth: string | null): Promise<OwnSiteContent | null> {
  const get = async (path: string): Promise<unknown> => {
    try {
      const res = await fetchWithTimeout(`${base}/wp-json${path}`, {
        headers: { "User-Agent": WP_USER_AGENT, Accept: "application/json", ...(auth ? { Authorization: auth } : {}) },
      }, 30_000);
      return res.ok ? await res.json() : null;
    } catch {
      return null; // includes a check page served instead of JSON
    }
  };
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const [root, categories, products, pages] = await Promise.all([
    get("/?_fields=name,description"),
    get("/wp/v2/product_cat?per_page=50&hide_empty=true&_fields=name"),
    get("/wp/v2/product?per_page=40&_fields=title"),
    get(`/wp/v2/pages?per_page=14&slug=${PAGE_SLUGS}&_fields=slug,title,content`),
  ]);
  const site = (root ?? {}) as { name?: string; description?: string };
  const categoryNames = list<{ name?: string }>(categories).map((c) => plainText(c.name ?? "")).filter(Boolean);
  const productNames = list<{ title?: Rendered }>(products).map((p) => plainText(p.title?.rendered ?? "")).filter(Boolean);
  const pageTexts = list<{ slug?: string; content?: Rendered }>(pages)
    .map((p) => ({ slug: p.slug ?? "", text: plainText(p.content?.rendered ?? "").slice(0, 1500) }))
    .filter((p) => p.text.length > 80);
  // Too little to describe a business: better to say the site could not be read than to guess.
  if (!categoryNames.length && !productNames.length && pageTexts.reduce((n, p) => n + p.text.length, 0) < 300) return null;
  const title = plainText(site.name ?? "");
  const text = [
    `Site name: ${title}${site.description ? ` — ${plainText(site.description)}` : ""}`,
    categoryNames.length ? `Product categories: ${categoryNames.join("; ")}` : "",
    productNames.length ? `Products: ${productNames.join("; ").slice(0, 2500)}` : "",
    ...pageTexts.slice(0, 5).map((p) => `Page "${p.slug}": ${p.text}`),
  ].filter(Boolean).join("\n").slice(0, 8000);
  return { title, text };
}

/** The content of the user's connected WordPress site at this address, or null when there is none. */
export async function readConnectedWordPress(admin: SupabaseClient, userId: string, origin: string): Promise<OwnSiteContent | null> {
  const { data } = await admin.from("wordpress_sites").select("site_url, username, encrypted_application_password, delivery").eq("user_id", userId);
  const wp = (data ?? []).find((s) => hostOf(normalizeSite(s.site_url as string)) === hostOf(origin));
  if (!wp) return null;
  // Pull-delivery sites are never logged into; their public content is read without the login.
  const password = wp.delivery === "pull" ? "" : decryptSecret(wp.encrypted_application_password as string) ?? "";
  const auth = password ? `Basic ${Buffer.from(`${wp.username}:${password.replace(/\s+/g, "")}`).toString("base64")}` : null;
  return readWordPressContent(normalizeSite(wp.site_url as string), auth);
}
