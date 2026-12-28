/**
 * SEO Auto-Poster — run ONE post for ONE site (server-only, service-role client).
 *
 * Order matters and is deliberate:
 *   1. connection  — is the WordPress login still valid?        (hard fail → pause site)
 *   2. credits     — can the user afford a full post?           (soft: wait + alert)
 *   3. topic       — next planned topic, replenishing the queue
 *   4. image       — render the realistic image FIRST          (soft: wait, costs us ~nothing if it fails)
 *   5. article     — write ≥ min words, strict (never placeholder text)
 *   6. publish     — post to WordPress with the featured image
 * Credits are charged only after a post is really live. Soft failures (credits,
 * image) never deactivate a site — it just waits and retries next hour; hard or
 * repeated failures pause the site and tell the user why.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/security/secrets";
import { normalizeSite, checkWordPressAuth } from "@/lib/publishing/providers/wordpress";
import { fetchWithTimeout } from "@/lib/http";
import { generateSeoPackage, countWords, type SeoPackage } from "@/lib/seo/generate";
import { generateArticleImage } from "@/lib/seo/images";
import { publishArticleToWordPress, CAPTCHA_MESSAGE } from "@/lib/seo/publish";
import { enqueuePull } from "@/lib/wp-pull/queue";
import { isFeedSite } from "@/lib/seo/feed/feed";
import { publishToFeed, deliverSoon } from "@/lib/seo/feed/publish";
import { feedLinkCandidates } from "@/lib/seo/feed/links";
import { composeArticleHtml } from "@/lib/seo/compose";
import { notify } from "@/lib/notifications/service";
import { notifyIndexNow, blogPostUrl } from "@/lib/seo/indexnow";
import { slugifyBlog, estimateReadingMinutes, sanitizeBlogHtml } from "@/lib/blog/blog";
import { captureError } from "@/lib/logger";
import { isProviderBillingError, PROVIDER_WAIT_MESSAGE, writingServiceAvailable } from "@/lib/ai/billing";
import { planTopics, type Topic } from "./topics";
import { isSiteDue, startOfUtcDay } from "./schedule";
import { CREDITS_PER_POST, ARTICLE_IMAGE_CREDITS, MAX_PENDING_REVIEW, needsReview, maxFailuresFor } from "./limits";
import { chooseCategory } from "./category";
import { ensureInternalLinks } from "./links";
import { screenSite } from "@/lib/seo/policy-server";
import { policyMessage } from "@/lib/seo/policy";
import { recordViolation } from "@/lib/policy/enforce";
import { uploadMedia } from "@/lib/media/storage";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://www.creatorsforge.io";

type Stage = "connection" | "policy" | "credits" | "review" | "topic" | "image" | "article" | "publish" | "provider";

class StageError extends Error {
  constructor(
    public stage: Stage,
    message: string,
    public opts: { soft?: boolean; hard?: boolean } = {}
  ) {
    super(message);
  }
}

export type RunOutcome = {
  status: "published" | "drafted" | "failed" | "skipped";
  stage?: Stage;
  message: string;
  title?: string;
  postUrl?: string;
  words?: number;
  articleId?: string;
};

type SiteRow = {
  id: string; user_id: string; wordpress_site_id: string | null; destination?: string; active: boolean; niche: string;
  posts_per_day: number; audience: string; language: string; min_words: number;
  mode?: string; writer_rules?: string; publish_hours: number[]; topic_queue: Topic[] | null; research: unknown;
  consecutive_failures: number; posts_published: number;
};

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Unknown error";
}

/**
 * A failure while calling the AI. If our own provider account is out of credit, that is not the customer's problem and
 * not a failure of their site: wait quietly and retry every hour (soft), never pause. Anything else is a normal failure.
 */
function aiStageError(stage: Stage, prefix: string, e: unknown): StageError {
  if (isProviderBillingError(e)) {
    captureError(e, { category: "system", feature: "seo-autopost-provider-credit" });
    return new StageError("provider", PROVIDER_WAIT_MESSAGE, { soft: true });
  }
  return new StageError(stage, `${prefix}${errMsg(e)}`);
}

/** Before spending on an image, make sure the writing service can actually write. Costs a fraction of a cent. */
async function requireWritingService(): Promise<void> {
  if (!(await writingServiceAvailable())) throw new StageError("provider", PROVIDER_WAIT_MESSAGE, { soft: true });
}

/** Titles to avoid repeating: our own previous articles plus the site's recent posts. */
async function existingTitles(admin: SupabaseClient, siteId: string, wpBase: string): Promise<string[]> {
  const out: string[] = [];
  const { data } = await admin.from("seo_articles").select("seo_title, main_keyword").eq("autopost_site_id", siteId).order("created_at", { ascending: false }).limit(150);
  for (const r of data ?? []) {
    if (r.seo_title) out.push(r.seo_title as string);
    if (r.main_keyword) out.push(r.main_keyword as string);
  }
  try {
    const res = await fetchWithTimeout(`${wpBase}/wp-json/wp/v2/posts?per_page=50&_fields=title`, { headers: { "User-Agent": UA } }, 15_000);
    if (res.ok) {
      const posts = (await res.json()) as { title?: { rendered?: string } }[];
      for (const p of posts) if (p.title?.rendered) out.push(p.title.rendered.replace(/<[^>]+>/g, ""));
    }
  } catch { /* best-effort */ }
  return out;
}

/** The site's own published posts and pages (public REST), used for internal linking. */
async function internalLinkCandidates(wpBase: string): Promise<{ url: string; title: string }[]> {
  const out: { url: string; title: string }[] = [];
  for (const kind of ["posts?per_page=40", "pages?per_page=20"]) {
    try {
      const res = await fetchWithTimeout(`${wpBase}/wp-json/wp/v2/${kind}&_fields=title,link`, { headers: { "User-Agent": UA } }, 15_000);
      if (!res.ok) continue;
      const rows = (await res.json()) as { title?: { rendered?: string }; link?: string }[];
      for (const r of rows) {
        const title = (r.title?.rendered ?? "").replace(/<[^>]+>/g, "").replace(/&#8217;|&#8216;/g, "'").replace(/&amp;/g, "&").trim();
        if (r.link && title) out.push({ url: r.link, title });
      }
    } catch { /* best-effort */ }
  }
  return out.slice(0, 40);
}

async function writeLog(admin: SupabaseClient, row: Record<string, unknown>) {
  await admin.from("seo_autopost_log").insert(row).then(() => {}, () => {});
}

/** The CreatorsForge blog's own base URL (used for internal links and IndexNow). */
const BLOG_SITE = "https://www.creatorsforge.io";

async function uniqueBlogSlug(admin: SupabaseClient, base: string): Promise<string> {
  const root = base || "post";
  let slug = root;
  for (let n = 2; n < 50; n++) {
    const { data } = await admin.from("blog_posts").select("id").eq("slug", slug).limit(1);
    if (!(data ?? []).length) return slug;
    slug = `${root}-${n}`.slice(0, 70);
  }
  return `${root}-${Date.now()}`.slice(0, 70);
}

/**
 * Destination = the CreatorsForge blog (platform owner only). Same pipeline as WordPress, but the post is
 * written straight into blog_posts. First-party content: no customer credits are charged.
 * "review" mode saves a draft (publish it from Admin → Blog); every other mode publishes immediately.
 */
async function runBlogDestination(admin: SupabaseClient, s: SiteRow, started: number): Promise<RunOutcome> {
  let title: string | undefined;
  try {
    const draft = s.mode === "review";

    if (draft) {
      const { count: pending } = await admin.from("blog_posts").select("id", { count: "exact", head: true }).eq("created_by", s.user_id).eq("source", "autopilot").eq("status", "draft");
      if ((pending ?? 0) >= MAX_PENDING_REVIEW) {
        throw new StageError("review", `You have ${pending} drafts waiting in Admin → Blog. Publish or delete some and writing will continue.`, { soft: true });
      }
    }

    // Topic (avoid repeating what the blog already covers).
    const { data: existing } = await admin.from("blog_posts").select("title, focus_keyword, slug, status").order("created_at", { ascending: false }).limit(200);
    let queue: Topic[] = Array.isArray(s.topic_queue) ? s.topic_queue : [];
    if (queue.length === 0) {
      const have = (existing ?? []).flatMap((r) => [r.title as string, r.focus_keyword as string]).filter(Boolean);
      try {
        queue = await planTopics({ niche: s.niche, existingTitles: have, research: s.research });
      } catch (e) {
        throw aiStageError("topic", "Could not plan new topics: ", e);
      }
      if (queue.length === 0) throw new StageError("topic", "The topic planner found no new topics to write.");
    }
    const topic = queue[0];
    const rest = queue.slice(1);
    title = topic.title || topic.keyword;

    await requireWritingService(); // no point paying for an image if the writer is out of credit
    // Image first, so an image-service problem stops us before paying for the article.
    let img;
    try {
      img = await generateArticleImage({ title, keyword: topic.keyword });
    } catch (e) {
      throw new StageError("image", `Image generation is unavailable right now: ${errMsg(e).slice(0, 200)}`, { soft: true });
    }

    // Article.
    const links = (existing ?? []).filter((r) => r.status === "published" && r.slug && r.title).slice(0, 40).map((r) => ({ url: blogPostUrl(r.slug as string), title: r.title as string }));
    let pkg;
    try {
      const research = (s.research ?? {}) as { brand?: { name?: string; summary?: string; offerings?: string[]; audience?: string; tone?: string } };
      ({ pkg } = await generateSeoPackage(
        {
          mainKeyword: topic.keyword,
          secondaryKeywords: topic.secondaryKeywords,
          brandContext: research.brand,
          angle: (topic as Topic & { angle?: string }).angle,
          rules: s.writer_rules || undefined,
          internalLinks: links.length ? links : undefined,
          niche: s.niche,
          targetAudience: "creators, marketers and small businesses",
          searchIntent: topic.intent,
          minWords: s.min_words,
          language: s.language,
          brandName: "CreatorsForge",
          productName: "CreatorsForge",
          cta: "Start free at CreatorsForge.io",
          model: process.env.SEO_AUTOPOST_MODEL || "claude-sonnet-5-5",
        },
        { strict: true }
      ));
    } catch (e) {
      throw aiStageError("article", "", e);
    }
    const words = countWords(pkg.articleContent);
    // The blog page renders the FAQ from faq_json, so it is NOT composed into the body here.
    const html = sanitizeBlogHtml(ensureInternalLinks(pkg.articleContent, links, { siteUrl: BLOG_SITE, keyword: topic.keyword, title: pkg.seoTitle || title || topic.keyword }).html);

    let coverUrl: string;
    try {
      coverUrl = (await uploadMedia(admin, { userId: s.user_id, type: "image", bytes: img.data, contentType: img.contentType, ext: "jpg" })).url;
    } catch (e) {
      throw new StageError("publish", `Could not save the cover image: ${errMsg(e)}`);
    }

    const slug = await uniqueBlogSlug(admin, slugifyBlog(pkg.slug || topic.keyword));
    const nowIso = new Date().toISOString();
    const postTitle = pkg.seoTitle || pkg.h1 || topic.keyword;
    const { data: post, error: insErr } = await admin.from("blog_posts").insert({
      slug, title: postTitle, meta_title: pkg.metaTitle || null, meta_description: pkg.metaDescription || null, excerpt: pkg.excerpt || null,
      content_html: html, cover_image_url: coverUrl, cover_image_alt: postTitle, tags: (pkg.tags ?? []).slice(0, 12),
      category: chooseCategory({ fromWriter: pkg.category, intent: topic.intent }), focus_keyword: pkg.focusKeyword || topic.keyword, faq_json: pkg.faq ?? [],
      status: draft ? "draft" : "published", published_at: draft ? null : nowIso, source: "autopilot",
      reading_minutes: estimateReadingMinutes(html), seo_score: typeof pkg.seoScore === "number" ? pkg.seoScore : null, created_by: s.user_id,
    }).select("id, slug").single();
    if (insErr || !post) throw new StageError("publish", `Could not save the post: ${insErr?.message ?? "unknown error"}`);

    const url = blogPostUrl(post.slug as string);
    const indexNow = draft ? null : await notifyIndexNow(admin, url);
    await admin.from("seo_autopost_sites").update({
      topic_queue: rest, last_run_at: nowIso, consecutive_failures: 0, paused_reason: null, updated_at: nowIso,
      ...(draft ? {} : { last_success_at: nowIso, posts_published: (s.posts_published ?? 0) + 1 }),
    }).eq("id", s.id);
    const message = draft ? "Draft saved. Publish it from Admin → Blog." : indexNow?.message ?? "Published.";
    await writeLog(admin, { user_id: s.user_id, site_id: s.id, status: draft ? "drafted" : "published", message, title: postTitle, post_url: draft ? null : url, words, credits_charged: 0, duration_ms: Date.now() - started });

    return { status: draft ? "drafted" : "published", message: draft ? message : `Published. ${message}`, title: postTitle, postUrl: draft ? undefined : url, words };
  } catch (e) {
    const err = e instanceof StageError ? e : new StageError("article", errMsg(e));
    if (!(e instanceof StageError)) captureError(e, { category: "jobs", feature: "seo-autopost-blog", siteId: s.id });
    return handleFailure(admin, s, err, title, started);
  } finally {
    await admin.from("seo_autopost_sites").update({ claimed_at: null }).eq("id", s.id);
  }
}

export async function runAutopostForSite(admin: SupabaseClient, siteId: string, opts: { force?: boolean } = {}): Promise<RunOutcome> {
  const started = Date.now();
  const { data: s } = (await admin.from("seo_autopost_sites").select("*").eq("id", siteId).maybeSingle()) as { data: SiteRow | null };
  if (!s) return { status: "skipped", message: "Auto-poster not found." };
  if (!s.active && !opts.force) return { status: "skipped", message: "Auto-poster is paused." };

  // A manual run takes the site's lock first, so a second click (or a click during a scheduled run)
  // can never write the same topic twice in parallel. The lock is released in every path's finally block.
  if (opts.force) {
    const cutoff = new Date(Date.now() - 10 * 60_000).toISOString();
    const { data: got } = await admin.from("seo_autopost_sites").update({ claimed_at: new Date().toISOString() }).eq("id", siteId).or(`claimed_at.is.null,claimed_at.lt.${cutoff}`).select("id");
    if (!got || got.length === 0) return { status: "skipped", message: "An article is already being written for this site. Please wait about 3 minutes. You do not need to click again." };
  }

  // Due check (a manual "run now" is allowed only while today's quota is not used up).
  const since = startOfUtcDay(new Date()).toISOString();
  const { count } = await admin.from("seo_autopost_log").select("id", { count: "exact", head: true }).eq("site_id", siteId).in("status", ["published", "drafted"]).gte("created_at", since);
  const publishedToday = count ?? 0;
  if (opts.force ? publishedToday >= s.posts_per_day : !isSiteDue({ hours: s.publish_hours, publishedToday, now: new Date() })) {
    await admin.from("seo_autopost_sites").update({ claimed_at: null }).eq("id", siteId);
    return { status: "skipped", message: opts.force ? `You have already used today's ${s.posts_per_day === 1 ? "article" : s.posts_per_day + " articles"} (your site is set to ${s.posts_per_day} a day). The next one goes out tomorrow at the usual time.${s.posts_per_day === 1 ? ' To write another one now, change "Articles per day" to 2.' : ""}` : "Not due yet." };
  }

  // The CreatorsForge blog is its own destination (no WordPress, no customer credits).
  if (s.destination === "creatorforge_blog") return runBlogDestination(admin, s, started);

  let title: string | undefined;
  try {
    // 1) Connection
    const { data: wp } = await admin.from("wordpress_sites").select("*").eq("id", s.wordpress_site_id ?? "").maybeSingle();
    if (!wp) throw new StageError("connection", "The WordPress site was disconnected.", { hard: true });
    // "Pull" sites (the host blocks our publisher) are not logged into at all: the plugin on the site collects the article itself.
    const pull = (wp.delivery as string | undefined) === "pull";
    // "Feed" sites render their articles from CreatorsForge: there is no WordPress and no login to check.
    const feed = isFeedSite(wp);
    const appPassword: string = pull || feed ? "" : (decryptSecret(wp.encrypted_application_password as string) ?? "");
    if (!pull && !feed && !appPassword) throw new StageError("connection", "Could not read the saved WordPress login — please reconnect the site.", { hard: true });
    const base = normalizeSite(wp.site_url as string);
    if (!pull && !feed) {
      const auth = `Basic ${Buffer.from(`${wp.username}:${appPassword.replace(/\s+/g, "")}`).toString("base64")}`;
      const check = await checkWordPressAuth(base, auth);
      if (!check.ok) {
        // A wrong login or a firewall block needs the owner's attention (pause); a down site just retries.
        // A website that is only slow or briefly down (kind "unreachable") is retried every hour without pausing: nothing is charged for a failed connection check.
        throw new StageError("connection", check.message, { hard: check.kind === "bad_login" || check.kind === "blocked", soft: check.kind === "unreachable" });
      }
    }

    // 1b) Category check on every run: pause (and tell the owner) if the site sells products we cannot promote.
    const policy = await screenSite(base);
    if (policy.blocked) {
      await recordViolation(admin, { userId: s.user_id, where: "autopilot", subject: base, verdict: policy });
      throw new StageError("policy", policyMessage(policy), { hard: true });
    }

    // 2) Credits
    const { data: prof } = await admin.from("profiles").select("credits").eq("user_id", s.user_id).maybeSingle();
    if ((prof?.credits ?? 0) < CREDITS_PER_POST) {
      throw new StageError("credits", `Not enough credits — each post needs ${CREDITS_PER_POST}. Top up to continue.`, { soft: true });
    }

    // 2b) Review mode: don't pile up drafts nobody has read (each one costs credits).
    const reviewMode = needsReview(s.mode, s.posts_published ?? 0);
    if (reviewMode) {
      const { count: pending } = await admin.from("seo_articles").select("id", { count: "exact", head: true }).eq("autopost_site_id", s.id).eq("status", "pending_review");
      if ((pending ?? 0) >= MAX_PENDING_REVIEW) {
        throw new StageError("review", `You have ${pending} articles waiting for your review. Approve or reject some and writing will continue.`, { soft: true });
      }
    }

    // 3) Topic
    let queue: Topic[] = Array.isArray(s.topic_queue) ? s.topic_queue : [];
    if (queue.length === 0) {
      try {
        queue = await planTopics({ niche: s.niche, existingTitles: await existingTitles(admin, s.id, base), research: s.research });
      } catch (e) {
        throw aiStageError("topic", "Could not plan new topics: ", e);
      }
      if (queue.length === 0) throw new StageError("topic", "The topic planner found no new topics to write.");
    }
    const topic = queue[0];
    const rest = queue.slice(1);
    title = topic.title || topic.keyword;

    await requireWritingService(); // no point paying for an image if the writer is out of credit
    // 4) Image first — if the image service is unavailable we stop before paying for the article.
    let img;
    try {
      img = await generateArticleImage({ title, keyword: topic.keyword });
    } catch (e) {
      throw new StageError("image", `Image generation is unavailable right now: ${errMsg(e).slice(0, 200)}`, { soft: true });
    }

    // 5) Article (strict: never placeholder text)
    let pkg;
    let links: { url: string; title: string }[] = [];
    try {
      // What the SEO analysis learned about this brand, and the real pages we can link to.
      const research = (s.research ?? {}) as { brand?: { name?: string; summary?: string; offerings?: string[]; audience?: string; tone?: string } };
      links = feed ? await feedLinkCandidates(base) : await internalLinkCandidates(base);
      ({ pkg } = await generateSeoPackage(
        {
          mainKeyword: topic.keyword,
          secondaryKeywords: topic.secondaryKeywords,
          brandContext: research.brand,
          angle: (topic as Topic & { angle?: string }).angle,
          rules: s.writer_rules || undefined,
          internalLinks: links.length ? links : undefined,
          niche: s.niche,
          targetAudience: s.audience === "worldwide" ? "readers worldwide" : s.audience,
          searchIntent: topic.intent,
          minWords: s.min_words,
          language: s.language,
          brandName: (wp.site_name as string) || undefined,
          model: process.env.SEO_AUTOPOST_MODEL || "claude-sonnet-5-5",
        },
        { strict: true }
      ));
    } catch (e) {
      throw aiStageError("article", "", e);
    }
    const words = countWords(pkg.articleContent);
    // The writer sometimes skips internal links; guarantee at least a few real ones.
    const content = ensureInternalLinks(composeArticleHtml(pkg.articleContent, pkg.faq), links, { siteUrl: base, keyword: topic.keyword, title: pkg.seoTitle || title || topic.keyword }).html;
    const category = chooseCategory({ siteDefault: wp.default_category as string | null, fromWriter: pkg.category, intent: topic.intent });

    // 5b) Review mode: save the finished article + image for the owner and stop here.
    if (reviewMode) {
      return await saveDraftForReview({ admin, s, topic, pkg, content, words, category, img, rest, started });
    }

    // 6) Save + publish
    const { data: art, error: insErr } = await admin.from("seo_articles").insert({
      user_id: s.user_id, wordpress_site_id: s.wordpress_site_id, main_keyword: topic.keyword,
      secondary_keywords: pkg.secondaryKeywords, target_audience: s.audience, search_intent: pkg.searchIntent,
      language: s.language, seo_title: pkg.seoTitle, meta_title: pkg.metaTitle, meta_description: pkg.metaDescription,
      slug: pkg.slug, h1: pkg.h1, outline_json: pkg.outline, article_content: content, faq_json: pkg.faq,
      featured_image_prompt: pkg.featuredImagePrompt, alt_text_json: pkg.altText, excerpt: pkg.excerpt,
      tags: pkg.tags, category, internal_links: pkg.internalLinks, external_links: pkg.externalLinks,
      seo_score: pkg.seoScore, readability_score: pkg.readabilityScore, word_count: words,
      status: "publishing", source: "autopost", autopost_site_id: s.id,
    }).select("id").single();
    if (insErr || !art) throw new StageError("publish", `Could not save the article: ${insErr?.message ?? "unknown error"}`);

    // Feed delivery: the article goes live from CreatorsForge itself; the website shows it from its feed.
    if (feed) {
      return await publishFeedArticle({ admin, s, articleId: art.id as string, pkg, img, rest, words, started });
    }

    // Pull delivery: hand the finished article to the queue. Credits are taken when the plugin confirms the post exists.
    if (pull) {
      return await queueForPull({ admin, s, wordpressSiteId: wp.id as string, articleId: art.id as string, pkg, content, category, img, rest, words, started });
    }

    const res = await publishArticleToWordPress({
      siteUrl: wp.site_url as string, username: wp.username as string, appPassword,
      title: pkg.seoTitle || pkg.h1 || topic.keyword, contentHtml: content, excerpt: pkg.excerpt, slug: pkg.slug,
      category, tags: pkg.tags, metaTitle: pkg.metaTitle, metaDescription: pkg.metaDescription, focusKeyword: pkg.focusKeyword,
      status: "publish", featuredImage: { data: img.data, contentType: img.contentType }, imageAlt: pkg.focusKeyword || pkg.seoTitle,
    });
    if (!res.ok) {
      await admin.from("seo_articles").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", art.id);
      await admin.from("wordpress_publish_history").insert({ user_id: s.user_id, article_id: art.id, wordpress_site_id: s.wordpress_site_id, status: "failed", error: res.error });
      // A captcha cannot be solved by us: pause at once instead of hitting the site two more times (which only deepens the block).
      throw new StageError("publish", res.error, { hard: res.error === CAPTCHA_MESSAGE });
    }

    // Some sites keep a new post as pending or draft until their owner approves it (the site answers with that status).
    // It is delivered, but it is NOT public: say so honestly, and do not announce a page that would still show a 404.
    const heldOnSite = typeof res.status === "string" && res.status !== "publish" && res.status !== "future";

    // Delivered. Record it, then charge (only now).
    const nowIso = new Date().toISOString();
    await admin.from("seo_articles").update({ status: heldOnSite ? "draft" : "published", wordpress_post_id: res.postId, published_at: heldOnSite ? null : nowIso, updated_at: nowIso }).eq("id", art.id);
    await admin.from("wordpress_publish_history").insert({ user_id: s.user_id, article_id: art.id, wordpress_site_id: s.wordpress_site_id, status: heldOnSite ? "pending_on_site" : "published", wordpress_post_id: res.postId, post_url: heldOnSite ? null : res.url, published_at: heldOnSite ? null : nowIso });
    await admin.rpc("wallet_adjust", { p_user: s.user_id, p_amount: -CREDITS_PER_POST, p_type: "publishing", p_reason: "seo_autopost" });
    // Tell Bing, Yandex, Naver, Seznam and Yep immediately (free; skipped honestly if not connected).
    const indexNow = heldOnSite
      ? { message: "Sent to your website, which is holding it for your approval. It is not public yet, so search engines have not been told. If you did not ask your site to hold new posts, check your site's own publishing settings. On WordPress, the user CreatorsForge signs in with also needs the Editor role (WordPress, Users)." }
      : await notifyIndexNow(admin, res.url);
    await admin.from("seo_autopost_sites").update({
      topic_queue: rest, last_run_at: nowIso, last_success_at: nowIso, posts_published: (s.posts_published ?? 0) + 1,
      consecutive_failures: 0, paused_reason: null, updated_at: nowIso,
    }).eq("id", s.id);
    await writeLog(admin, { user_id: s.user_id, site_id: s.id, article_id: art.id, status: heldOnSite ? "drafted" : "published", message: indexNow.message, title: pkg.seoTitle, post_url: heldOnSite ? null : res.url, words, credits_charged: CREDITS_PER_POST, duration_ms: Date.now() - started });

    // Automatic mode: tell the owner what just went live (they can undo it from the dashboard).
    if (!heldOnSite) try {
      const { data: u } = await admin.auth.admin.getUserById(s.user_id);
      const safeTitle = (pkg.seoTitle || "").replace(/</g, "&lt;");
      await notify(admin, {
        userId: s.user_id, email: u.user?.email ?? null, type: "seo_article_published", category: "subscription",
        title: "A new article was published", message: pkg.seoTitle,
        ctaLabel: "View the article", ctaUrl: res.url,
        mail: { subject: "New article published on your website", html: `<p>${safeTitle}</p><p><a href="${res.url}">View it live</a></p><p>Not happy with it? Open <a href="${APP_URL}/dashboard/seo/autopilot">SEO Autopilot</a> and click Unpublish.</p>` },
        dedup: { threshold: art.id as string, billingPeriod: "" },
      });
    } catch { /* notification is best-effort */ }

    if (heldOnSite) return { status: "drafted", message: indexNow.message, title: pkg.seoTitle, words, articleId: art.id };
    return { status: "published", message: `Published. ${indexNow.message}`, title: pkg.seoTitle, postUrl: res.url, words, articleId: art.id };
  } catch (e) {
    const err = e instanceof StageError ? e : new StageError("article", errMsg(e));
    if (!(e instanceof StageError)) captureError(e, { category: "jobs", feature: "seo-autopost", siteId });
    return handleFailure(admin, s, err, title, started);
  } finally {
    await admin.from("seo_autopost_sites").update({ claimed_at: null }).eq("id", siteId);
  }
}

/** Feed delivery: save the picture, publish from CreatorsForge, then verify the live page and tell IndexNow. */
async function publishFeedArticle(a: {
  admin: SupabaseClient; s: SiteRow; articleId: string; pkg: SeoPackage; img: { data: Uint8Array; contentType: string }; rest: Topic[]; words: number; started: number;
}): Promise<RunOutcome> {
  const { admin, s, pkg, img, rest, words, started } = a;
  let imageUrl: string;
  try {
    imageUrl = (await uploadMedia(admin, { userId: s.user_id, type: "image", bytes: img.data, contentType: img.contentType, ext: "jpg" })).url;
  } catch (e) {
    await admin.from("seo_articles").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", a.articleId);
    throw new StageError("publish", `Could not save the article image: ${errMsg(e)}`);
  }
  await admin.from("seo_articles").update({ metadata: { featuredImageUrl: imageUrl, focusKeyword: pkg.focusKeyword, revision: 1 } }).eq("id", a.articleId);
  const res = await publishToFeed(admin, { articleId: a.articleId, charge: CREDITS_PER_POST, reason: "seo_autopost" });
  if (!res.ok) {
    await admin.from("seo_articles").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", a.articleId);
    throw new StageError("publish", res.error);
  }
  const nowIso = new Date().toISOString();
  await admin.from("seo_autopost_sites").update({
    topic_queue: rest, last_run_at: nowIso, last_success_at: nowIso, posts_published: (s.posts_published ?? 0) + 1,
    consecutive_failures: 0, paused_reason: null, updated_at: nowIso,
  }).eq("id", s.id);
  await writeLog(admin, { user_id: s.user_id, site_id: s.id, article_id: a.articleId, status: "published", message: "Saved. Waiting for your website to show it.", title: pkg.seoTitle, post_url: res.url, words, credits_charged: CREDITS_PER_POST, duration_ms: Date.now() - started });
  // Give the website a moment to pick it up, then verify the live page and notify IndexNow (the hourly sweep finishes anything left).
  const out = await deliverSoon(admin, a.articleId, { startedAt: started }).catch((e) => { captureError(e, { category: "jobs", feature: "feed-delivery", articleId: a.articleId }); return null; });
  return { status: "published", message: out?.message ?? "Published. Waiting for your website to show it.", title: pkg.seoTitle, postUrl: res.url, words, articleId: a.articleId };
}

/** Pull delivery: save the picture, queue the article for the site's plugin, and count the slot as used. */
async function queueForPull(a: {
  admin: SupabaseClient; s: SiteRow; wordpressSiteId: string; articleId: string; pkg: SeoPackage; content: string; category: string | null;
  img: { data: Uint8Array; contentType: string }; rest: Topic[]; words: number; started: number;
}): Promise<RunOutcome> {
  const { admin, s, pkg, content, category, img, rest, words, started } = a;
  let imageUrl: string;
  try {
    imageUrl = (await uploadMedia(admin, { userId: s.user_id, type: "image", bytes: img.data, contentType: img.contentType, ext: "jpg" })).url;
  } catch (e) {
    throw new StageError("publish", `Could not save the article image: ${errMsg(e)}`);
  }
  await enqueuePull(admin, {
    userId: s.user_id, wordpressSiteId: a.wordpressSiteId, autopostSiteId: s.id, articleId: a.articleId, charge: CREDITS_PER_POST,
    payload: {
      title: pkg.seoTitle || pkg.h1 || "Article", contentHtml: content, excerpt: pkg.excerpt, slug: pkg.slug, category, tags: pkg.tags ?? [],
      metaTitle: pkg.metaTitle, metaDescription: pkg.metaDescription, focusKeyword: pkg.focusKeyword, imageUrl, imageAlt: pkg.focusKeyword || pkg.seoTitle, status: "publish",
    },
  });
  const nowIso = new Date().toISOString();
  const message = "Queued for your website. The Pull plugin collects it within a few minutes, and credits are taken once it is created there.";
  await admin.from("seo_autopost_sites").update({ topic_queue: rest, last_run_at: nowIso, consecutive_failures: 0, paused_reason: null, updated_at: nowIso }).eq("id", s.id);
  await writeLog(admin, { user_id: s.user_id, site_id: s.id, article_id: a.articleId, status: "drafted", message, title: pkg.seoTitle, words, credits_charged: 0, duration_ms: Date.now() - started });
  return { status: "drafted", message, title: pkg.seoTitle, words, articleId: a.articleId };
}

/**
 * Review mode: keep the finished article and its image, and wait for the owner to approve.
 * The writing cost (article + image) is charged now because it has been spent; the small
 * publishing fee is charged when the owner approves.
 */
async function saveDraftForReview(a: {
  admin: SupabaseClient; s: SiteRow; topic: Topic; pkg: SeoPackage; content: string; words: number;
  category: string | null; img: { data: Uint8Array; contentType: string }; rest: Topic[]; started: number;
}): Promise<RunOutcome> {
  const { admin, s, topic, pkg, content, words, category, img, rest, started } = a;

  let imageUrl: string;
  try {
    imageUrl = (await uploadMedia(admin, { userId: s.user_id, type: "image", bytes: img.data, contentType: img.contentType, ext: "jpg" })).url;
  } catch (e) {
    throw new StageError("publish", `Could not save the article image for review: ${errMsg(e)}`);
  }

  const { data: art, error: insErr } = await admin.from("seo_articles").insert({
    user_id: s.user_id, wordpress_site_id: s.wordpress_site_id, main_keyword: topic.keyword,
    secondary_keywords: pkg.secondaryKeywords, target_audience: s.audience, search_intent: pkg.searchIntent,
    language: s.language, seo_title: pkg.seoTitle, meta_title: pkg.metaTitle, meta_description: pkg.metaDescription,
    slug: pkg.slug, h1: pkg.h1, outline_json: pkg.outline, article_content: content, faq_json: pkg.faq,
    featured_image_prompt: pkg.featuredImagePrompt, alt_text_json: pkg.altText, excerpt: pkg.excerpt,
    tags: pkg.tags, category, internal_links: pkg.internalLinks, external_links: pkg.externalLinks,
    seo_score: pkg.seoScore, readability_score: pkg.readabilityScore, word_count: words,
    status: "pending_review", source: "autopost", autopost_site_id: s.id,
    metadata: { featuredImageUrl: imageUrl, focusKeyword: pkg.focusKeyword },
  }).select("id").single();
  if (insErr || !art) throw new StageError("publish", `Could not save the draft: ${insErr?.message ?? "unknown error"}`);

  const nowIso = new Date().toISOString();
  const { data: logRow } = await admin.from("seo_autopost_log").insert({
    user_id: s.user_id, site_id: s.id, article_id: art.id, status: "drafted", message: "Ready for your review.",
    title: pkg.seoTitle, words, credits_charged: ARTICLE_IMAGE_CREDITS, duration_ms: Date.now() - started,
  }).select("id").single();
  if (logRow) {
    await admin.from("seo_articles").update({ metadata: { featuredImageUrl: imageUrl, focusKeyword: pkg.focusKeyword, logId: logRow.id } }).eq("id", art.id);
  }

  await admin.rpc("wallet_adjust", { p_user: s.user_id, p_amount: -ARTICLE_IMAGE_CREDITS, p_type: "publishing", p_reason: "seo_autopost_draft" });
  await admin.from("seo_autopost_sites").update({
    topic_queue: rest, last_run_at: nowIso, consecutive_failures: 0, paused_reason: null, updated_at: nowIso,
  }).eq("id", s.id);

  // Tell the owner there is something to read (best-effort).
  try {
    const { data: u } = await admin.auth.admin.getUserById(s.user_id);
    await notify(admin, {
      userId: s.user_id, email: u.user?.email ?? null, type: "seo_article_review", category: "subscription",
      title: "A new article is ready for your review", message: pkg.seoTitle,
      ctaLabel: "Review the article", ctaUrl: "/dashboard/seo/autopilot",
      mail: { subject: "A new article is ready for your review", html: `<p>${pkg.seoTitle.replace(/</g, "&lt;")}</p><p><a href="${APP_URL}/dashboard/seo/autopilot">Read it and approve or reject</a></p>` },
      dedup: { threshold: art.id as string, billingPeriod: "" },
    });
  } catch { /* notification is best-effort */ }

  return { status: "drafted", message: "Draft ready for your review.", title: pkg.seoTitle, words, articleId: art.id as string };
}

async function handleFailure(admin: SupabaseClient, s: SiteRow, err: StageError, title: string | undefined, started: number): Promise<RunOutcome> {
  const soft = !!err.opts.soft;
  const failures = soft ? s.consecutive_failures ?? 0 : (s.consecutive_failures ?? 0) + 1;
  const deactivate = !soft && (!!err.opts.hard || failures >= maxFailuresFor(err.stage));
  const nowIso = new Date().toISOString();

  await admin.from("seo_autopost_sites").update({
    last_run_at: nowIso,
    consecutive_failures: failures,
    active: deactivate ? false : s.active,
    paused_reason: deactivate ? `Paused: ${err.message}` : soft ? `Waiting: ${err.message}` : s.consecutive_failures ? `Retrying after: ${err.message}` : null,
    updated_at: nowIso,
  }).eq("id", s.id);

  // Don't spam the log with the same soft failure every hour.
  let skipLog = false;
  if (soft) {
    const { data: last } = await admin.from("seo_autopost_log").select("stage, message, created_at").eq("site_id", s.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last && last.stage === err.stage && last.message === err.message && Date.now() - new Date(last.created_at as string).getTime() < 6 * 3600_000) skipLog = true;
  }
  if (!skipLog) {
    await writeLog(admin, { user_id: s.user_id, site_id: s.id, status: "failed", stage: err.stage, message: err.message, title, duration_ms: Date.now() - started });
  }

  // Tell the user once per day per reason when something needs their attention.
  if (err.stage === "provider") {
    // Our own account problem: tell the platform operator (once a day), not the customer.
    try {
      const { data: u } = await admin.auth.admin.getUserById(s.user_id);
      const mail = (u.user?.email ?? "").toLowerCase();
      const operators = (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (mail && operators.includes(mail)) {
        await notify(admin, {
          userId: s.user_id, email: mail, type: "seo_autopost_provider_credit", category: "subscription",
          title: "Autopilot is waiting: the AI provider account is out of credit",
          message: "Add credit to the Anthropic (API) account behind CreatorsForge. Autopilot resumes by itself, no need to press Resume.",
          ctaLabel: "Open SEO Auto-Poster", ctaUrl: "/dashboard/seo/autopost",
          mail: { subject: "Autopilot is waiting: AI provider account out of credit", html: `<p>The Anthropic API account behind CreatorsForge has no credit left, so Autopilot cannot write articles. Add credit (console.anthropic.com, Plans &amp; Billing). Autopilot resumes by itself within the hour; there is nothing to resume by hand.</p><p><a href="${APP_URL}/dashboard/seo/autopost">Open SEO Auto-Poster</a></p>` },
          dedup: { threshold: `provider:${s.id}`, billingPeriod: nowIso.slice(0, 10) },
        });
      }
    } catch { /* best-effort */ }
  } else if (deactivate || err.stage === "credits") {
    try {
      const { data: u } = await admin.auth.admin.getUserById(s.user_id);
      const day = nowIso.slice(0, 10);
      await notify(admin, {
        userId: s.user_id,
        email: u.user?.email ?? null,
        type: deactivate ? "seo_autopost_paused" : "seo_autopost_credits",
        category: err.stage === "credits" ? "credit" : "subscription",
        title: deactivate ? "SEO Auto-Poster paused" : "SEO Auto-Poster is waiting for credits",
        message: err.message,
        ctaLabel: "Open SEO Auto-Poster",
        ctaUrl: "/dashboard/seo/autopost",
        mail: {
          subject: deactivate ? "Your SEO Auto-Poster was paused" : "Your SEO Auto-Poster needs credits",
          html: `<p>${err.message}</p><p><a href="${APP_URL}/dashboard/seo/autopost">Open SEO Auto-Poster</a></p>`,
        },
        dedup: { threshold: `${err.stage}:${s.id}`, billingPeriod: day },
      });
    } catch { /* notification is best-effort */ }
  }

  return { status: "failed", stage: err.stage, message: err.message, title };
}
