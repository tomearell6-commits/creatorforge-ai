"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";

type Site = { host: string; name: string; url: string; kind: "wordpress" | "blog" };
type Known = { verdict: string; state: string; lastCrawl: string | null; indexed: boolean };
type Inspect = Known | { error: string };
type SitemapRow = { path: string; lastSubmitted: string | null; lastDownloaded: string | null; pending: boolean; errors: number; warnings: number; submitted: number };
type Google =
  | { state: "ok"; property: string; email: string; canSubmit: boolean; sitemaps: SitemapRow[]; sitemapsError: string | null }
  | { state: "not_connected" }
  | { state: "no_property"; properties: string[]; canSetup: boolean; email: string | null }
  | { state: "reconnect"; message: string };
type Detail = {
  site: Site;
  google: Google;
  sitemaps: { url: string; kind: "index" | "urlset"; count: number }[];
  indexnow: { connected: boolean; siteId: string | null; key: string | null; fileName: string | null; error: string | null; rankMath: boolean; builtIn: boolean };
  last: { at: string; count: number; scope: string; ok: boolean; message: string } | null;
  articles: { title: string; url: string; publishedAt: string | null; inGoogle: Known | null }[];
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const said = (j as { error?: string }).error;
    throw new Error(said || (res.status === 504 || res.status === 502 || res.status === 524 ? "Google took too long to answer. Please try again." : "Something went wrong. Please try again in a moment."));
  }
  return j as T;
}

type SetupReply = { state: string; tag?: string; message?: string; property?: string; sitemap?: string | null };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");
const daysSince = (iso: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : null);

export function IndexingHub() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [host, setHost] = useState("");
  const [d, setD] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [checked, setChecked] = useState<Record<string, Inspect>>({});
  const [tag, setTag] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const b = await api<{ configured: boolean; sites: Site[] }>("/api/seo/indexing");
        setConfigured(b.configured); setSites(b.sites); setHost(b.sites[0]?.host ?? "");
      } catch (e) { setSites([]); setMsg({ kind: "error", text: e instanceof Error ? e.message : "Could not load." }); }
    })();
    const q = new URLSearchParams(window.location.search);
    if (q.get("gsc") === "connected") setMsg({ kind: "success", text: "Google connected." });
    else if (q.get("gsc") === "error") {
      const why = q.get("reason");
      setMsg({ kind: "error", text: why === "access_denied" ? "You cancelled the Google sign-in. Nothing was changed."
        : why === "no_refresh_token" ? "Google did not give a lasting login. Remove this app at myaccount.google.com/permissions and connect again."
        : "Could not connect Google. Please try again." });
    }
  }, []);

  const load = useCallback(async () => {
    if (!host) return;
    setLoading(true);
    try { setD(await api<Detail>(`/api/seo/indexing?host=${encodeURIComponent(host)}`)); }
    catch (e) { setD(null); setMsg({ kind: "error", text: e instanceof Error ? e.message : "Could not load." }); }
    finally { setLoading(false); }
  }, [host]);
  useEffect(() => { setChecked({}); setTag(null); void load(); }, [load]);

  // When a website is not in Search Console yet and the user allowed automatic setup, fetch the one tag Google needs.
  const needsTag = d?.google.state === "no_property" && d.google.canSetup && !tag;
  useEffect(() => {
    if (!needsTag || !host) return;
    (async () => {
      try { const r = await api<SetupReply>("/api/seo/indexing/setup", { method: "POST", body: JSON.stringify({ host, step: "tag" }) }); if (r.tag) setTag(r.tag); else if (r.message) setMsg({ kind: "error", text: r.message }); }
      catch (e) { setMsg({ kind: "error", text: e instanceof Error ? e.message : "Could not get the tag." }); }
    })();
  }, [needsTag, host]);

  async function run(key: string, fn: () => Promise<string | void>) {
    setBusy(key); setMsg(null);
    try { const text = await fn(); if (text) setMsg({ kind: "success", text }); }
    catch (e) { setMsg({ kind: "error", text: e instanceof Error ? e.message : "Something went wrong." }); }
    finally { setBusy(null); }
  }

  const connect = (level: "read" | "write" | "setup", email?: string | null) => run(level === "read" ? "connect" : level, async () => {
    const r = await api<{ available: boolean; authorizeUrl?: string; message?: string }>("/api/seo/gsc/connect", { method: "POST", body: JSON.stringify({ write: level === "write", setup: level === "setup", back: "indexing", email: email ?? undefined }) });
    if (!r.available || !r.authorizeUrl) throw new Error(r.message ?? "Not available.");
    window.location.href = r.authorizeUrl;
  });

  const verifyNow = () => run("verify", async () => {
    const r = await api<SetupReply>("/api/seo/indexing/setup", { method: "POST", body: JSON.stringify({ host, step: "verify" }) });
    if (r.state !== "ok") throw new Error(r.message ?? "Please try again in a minute.");
    setTag(null); await load();
    return r.sitemap ? "Done. Your website is now in Google Search Console and its sitemap has been sent." : "Done. Your website is now in Google Search Console.";
  });

  const copyTag = async () => { if (!tag) return; try { await navigator.clipboard.writeText(tag); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the tag is shown in full, so it can be copied by hand */ } };

  const submitSitemap = (url?: string) => run("sitemap", async () => {
    const r = await api<{ state: string; sitemapUrl?: string }>("/api/seo/indexing/sitemap", { method: "POST", body: JSON.stringify({ host, sitemapUrl: url }) });
    if (r.state === "needs_write") throw new Error("Allow sitemap submission first (the button above).");
    if (r.state !== "ok") throw new Error("Connect a Google account that owns this website in Search Console first.");
    await load();
    return `Sent to Google: ${r.sitemapUrl}. Google reads it within a few days.`;
  });

  const sendIndexNow = (scope: "recent" | "all") => run(`ix-${scope}`, async () => {
    const r = await api<{ count: number }>("/api/seo/indexing/indexnow", { method: "POST", body: JSON.stringify({ host, scope }) });
    await load();
    return `${r.count} page${r.count === 1 ? "" : "s"} sent to Bing, Yandex, Naver, Seznam and Yep.`;
  });

  const setupIndexNow = () => run("ix-setup", async () => {
    if (!d?.indexnow.siteId) throw new Error("Connect this website to SEO Autopilot first.");
    await api("/api/seo/indexnow", { method: "POST", body: JSON.stringify({ siteId: d.indexnow.siteId }) });
    await load();
  });

  const checkIndexing = () => run("inspect", async () => {
    if (!d) return;
    const todo = d.articles.filter((a) => !(checked[a.url] && !("error" in checked[a.url])) && !a.inGoogle?.indexed).slice(0, 10).map((a) => a.url);
    const urls = todo.length ? todo : d.articles.slice(0, 10).map((a) => a.url);
    const r = await api<{ state: string; results?: Record<string, Inspect> }>("/api/seo/gsc/inspect", { method: "POST", body: JSON.stringify({ host, urls }) });
    if (r.results) setChecked((p) => ({ ...p, ...r.results }));
    return "Google answered. The list below is up to date.";
  });

  if (!sites) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner size="sm" /> Loading…</div>;
  if (sites.length === 0) {
    return <Alert variant="info" title="No websites yet">Start <Link className="font-semibold underline" href="/dashboard/seo/autopilot">SEO Autopilot</Link> on a website first. Its pages can then be sent to search engines from here.</Alert>;
  }

  const g = d?.google;
  const statusOf = (a: Detail["articles"][number]): Inspect | null => checked[a.url] ?? a.inGoogle;
  const waiting = (d?.articles ?? []).filter((a) => { const s = statusOf(a); const days = daysSince(a.publishedAt); return s && !("error" in s) && !s.indexed && days !== null && days >= 7; });

  return (
    <div className="space-y-6">
      {msg && <Alert variant={msg.kind === "success" ? "success" : "error"}>{msg.text}</Alert>}

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="ix-site" className="text-xs text-muted-foreground">Website</label>
          <select id="ix-site" value={host} onChange={(e) => setHost(e.target.value)} className="mt-0.5 block h-10 rounded-lg border border-border bg-background px-3 text-sm">
            {sites.map((s) => <option key={s.host} value={s.host}>{s.name} — {s.host}</option>)}
          </select>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{loading ? <Spinner size="sm" /> : "Refresh"}</Button>
      </div>

      {loading && !d && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner size="sm" /> Checking your website…</div>}

      {d && (
        <>
          {/* 1. Google */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>1 · Google</CardTitle>
              {g?.state === "ok" && <Badge variant="success" className="normal-case">Connected · {g.email}</Badge>}
            </div>

            {g?.state === "not_connected" && (
              <>
                <p className="text-sm text-muted-foreground">Connect the Google account you use for Search Console. We can then send your sitemap to Google and tell you which pages Google has indexed. We only see websites you own in Search Console, and your login is stored encrypted.</p>
                <Button size="sm" disabled={busy === "connect" || !configured} onClick={() => connect("read")}>{busy === "connect" ? <Spinner size="sm" /> : "Connect Google Search Console"}</Button>
                {!configured && <Alert variant="warning">Search Console isn’t set up on this server yet.</Alert>}
              </>
            )}
            {g?.state === "reconnect" && (
              <>
                <Alert variant="warning" title="Reconnect Google">{g.message}</Alert>
                <Button size="sm" disabled={busy === "connect"} onClick={() => connect("read")}>Reconnect</Button>
              </>
            )}
            {g?.state === "no_property" && (
              <>
                <p className="text-sm text-muted-foreground"><strong>{d.site.host}</strong> is not in your Google Search Console yet. Google only shares data for websites its owner has verified. We can do the set-up for you; the only thing you do yourself is paste one line into your website.</p>
                {!g.canSetup ? (
                  <>
                    <Button size="sm" disabled={busy === "setup" || !configured} onClick={() => connect("setup", g.email)}>{busy === "setup" ? <Spinner size="sm" /> : "Set up Google for me"}</Button>
                    <p className="text-xs text-muted-foreground">Google will ask you to allow two things: proving that you own this website, and adding it to your Search Console. We use them only for that.</p>
                  </>
                ) : !tag ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner size="sm" /> Getting your code from Google…</div>
                ) : (
                  <div className="space-y-3 text-sm">
                    <div>
                      <p className="font-semibold">Step 1 · Copy this line</p>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted/40 p-3 text-xs">{tag}</pre>
                      <Button size="sm" variant="outline" className="mt-2" onClick={copyTag}>{copied ? "Copied" : "Copy"}</Button>
                    </div>
                    <div>
                      <p className="font-semibold">Step 2 · Paste it into your website</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                        <li><strong>Rank Math:</strong> WordPress → Rank Math SEO → General Settings → Webmaster Tools → <em>Google Search Console</em>. Paste the line and save.{d.indexnow.rankMath ? " (We see Rank Math on your site.)" : ""}</li>
                        <li><strong>Yoast SEO:</strong> Yoast SEO → Settings → Site connections → <em>Google verification code</em>. Paste only the code: <code>{/content=["']([^"']+)["']/.exec(tag)?.[1] ?? ""}</code></li>
                        <li><strong>Anything else:</strong> a header plugin such as WPCode (&ldquo;Insert Headers and Footers&rdquo;) → Header → paste the line.</li>
                      </ul>
                    </div>
                    <div>
                      <p className="font-semibold">Step 3 · Tell us it is there</p>
                      <Button size="sm" className="mt-1" disabled={busy === "verify"} onClick={verifyNow}>{busy === "verify" ? <><Spinner size="sm" /> Checking with Google…</> : "I pasted it, verify now"}</Button>
                      <p className="mt-1 text-xs text-muted-foreground">We check your home page, Google confirms you own the site, then we add it to your Search Console and send your sitemap. Using a caching plugin? Clear its cache first.</p>
                    </div>
                  </div>
                )}
                <details className="text-sm">
                  <summary className="cursor-pointer text-xs text-muted-foreground">Prefer to do it yourself in Search Console?</summary>
                  <ol className="mt-2 list-decimal space-y-1.5 pl-5">
                    <li>Open <a className="font-semibold text-brand-600 underline" href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Google Search Console</a> and click <strong>Add property</strong>.</li>
                    <li>Enter <code>{`https://${d.site.host}/`}</code> (or choose a <strong>Domain</strong> property) and verify ownership; Google walks you through it.</li>
                    <li>Come back and click <strong>Refresh</strong>.</li>
                  </ol>
                </details>
                <Button size="sm" variant="outline" disabled={busy === "connect"} onClick={() => connect("read")}>Use a different Google account</Button>
              </>
            )}

            {g?.state === "ok" && (
              <>
                <p className="text-xs text-muted-foreground">Search Console property: <code>{g.property}</code></p>
                {!g.canSubmit && (
                  <Alert variant="info" title="One more permission for sitemap submission">
                    <p>So far we can only <strong>read</strong> from Search Console. To send your sitemap for you, Google asks for one extra permission. We use it only to submit sitemaps, nothing else.</p>
                    <Button size="sm" className="mt-2" disabled={busy === "write"} onClick={() => connect("write", g.email)}>{busy === "write" ? <Spinner size="sm" /> : "Allow sitemap submission"}</Button>
                  </Alert>
                )}

                {g.sitemapsError && <Alert variant="warning">Could not read Google’s sitemap list: {g.sitemapsError}</Alert>}
                {g.sitemaps.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-xs text-muted-foreground"><tr><th className="py-2 pr-3">Sitemap Google knows</th><th className="pr-3">Sent</th><th className="pr-3">Google read it</th><th className="pr-3 text-right">Pages</th><th>Problems</th></tr></thead>
                      <tbody className="divide-y divide-border/60">
                        {g.sitemaps.map((s) => (
                          <tr key={s.path}>
                            <td className="max-w-xs break-all py-2 pr-3">{s.path}</td>
                            <td className="pr-3 whitespace-nowrap text-muted-foreground">{when(s.lastSubmitted)}</td>
                            <td className="pr-3 whitespace-nowrap text-muted-foreground">{s.pending ? "waiting" : when(s.lastDownloaded)}</td>
                            <td className="pr-3 text-right">{s.submitted || "–"}</td>
                            <td>{s.errors ? <Badge variant="danger">{s.errors} error{s.errors === 1 ? "" : "s"}</Badge> : s.warnings ? <Badge variant="warning">{s.warnings} warning{s.warnings === 1 ? "" : "s"}</Badge> : <Badge variant="success">None</Badge>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-sm text-muted-foreground">Google has no sitemap for this website yet.</p>}

                {d.sitemaps.length === 0
                  ? <Alert variant="warning">We couldn’t find a sitemap on {d.site.host}. WordPress sites normally have one at <code>/sitemap.xml</code> or <code>/wp-sitemap.xml</code>. Open those in a browser; if neither works, an SEO plugin (Rank Math, Yoast) can create one.</Alert>
                  : (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button size="sm" disabled={!g.canSubmit || busy === "sitemap"} onClick={() => submitSitemap()}>{busy === "sitemap" ? <><Spinner size="sm" /> Sending…</> : g.sitemaps.length ? "Send sitemap to Google again" : "Send sitemap to Google"}</Button>
                      <span className="text-xs text-muted-foreground">Found on your site: {d.sitemaps.map((s) => s.url).join(", ")}</span>
                    </div>
                  )}
              </>
            )}
          </Card>

          {/* 2. IndexNow */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>2 · Bing, Yandex and other search engines (IndexNow)</CardTitle>
              {d.indexnow.connected ? <Badge variant="success">Connected</Badge> : <Badge variant="warning">Not connected</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">IndexNow is free. It tells Bing, Yandex, Naver, Seznam and Yep about your pages the moment they exist (DuckDuckGo and Yahoo follow Bing). Google does not use IndexNow. Every new Autopilot article is already announced automatically once this is connected.</p>

            {d.indexnow.connected ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!!busy} onClick={() => sendIndexNow("recent")}>{busy === "ix-recent" ? <><Spinner size="sm" /> Sending…</> : "Send my latest articles"}</Button>
                  <Button size="sm" variant="outline" disabled={!!busy || d.sitemaps.length === 0} onClick={() => sendIndexNow("all")}>{busy === "ix-all" ? <><Spinner size="sm" /> Reading sitemap…</> : "Send every page in my sitemap"}</Button>
                </div>
                {d.last && <p className="text-xs text-muted-foreground">Last sent {when(d.last.at)}: {d.last.count} page{d.last.count === 1 ? "" : "s"} ({d.last.ok ? "accepted" : d.last.message}).</p>}
              </>
            ) : (
              <div className="space-y-2 text-sm">
                {d.indexnow.error && <Alert variant="warning">{d.indexnow.error}</Alert>}
                {!d.indexnow.siteId ? (
                  <p className="text-muted-foreground">Connect this website to SEO Autopilot first, then IndexNow can be set up here.</p>
                ) : !d.indexnow.key ? (
                  <Button size="sm" disabled={busy === "ix-setup"} onClick={setupIndexNow}>{busy === "ix-setup" ? <Spinner size="sm" /> : "Create my IndexNow key"}</Button>
                ) : (
                  <ol className="list-decimal space-y-1.5 pl-5">
                    <li><a className="font-semibold text-brand-600 underline" href={`/api/seo/indexnow/file?siteId=${d.indexnow.siteId}`}>Download the key file</a> ({d.indexnow.fileName}).</li>
                    <li>Upload it to the top folder of your website, so it opens at <code>{`https://${d.site.host}/${d.indexnow.fileName}`}</code>.</li>
                    <li><Button size="sm" disabled={busy === "ix-setup"} onClick={setupIndexNow}>{busy === "ix-setup" ? <Spinner size="sm" /> : "I uploaded it, check now"}</Button></li>
                  </ol>
                )}
                <p className="text-xs text-muted-foreground">Use Rank Math or an IndexNow plugin? Paste its key in <Link className="underline" href="/dashboard/seo/autopilot">SEO Autopilot</Link> instead of uploading a file.</p>
              </div>
            )}
          </Card>

          {/* 3. Follow-up */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><CardTitle>3 · Follow up: is each page in Google?</CardTitle><p className="mt-1 text-xs text-muted-foreground">Google adds new pages on its own schedule, usually days to a few weeks. Nobody can force it; this list shows you what Google says.</p></div>
              {g?.state === "ok" && d.articles.length > 0 && <Button size="sm" variant="outline" disabled={busy === "inspect"} onClick={checkIndexing}>{busy === "inspect" ? <><Spinner size="sm" /> Asking Google…</> : "Ask Google (10 pages)"}</Button>}
            </div>
            {g?.state !== "ok" && <p className="text-sm text-muted-foreground">Connect Google above to see which pages are indexed.</p>}
            {waiting.length > 0 && (
              <Alert variant="warning" title={`${waiting.length} page${waiting.length === 1 ? " has" : "s have"} waited a week or more`}>
                Make sure the sitemap above was sent and has no problems. Then open <a className="font-semibold underline" href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Search Console</a>, paste the page address in the top bar and press <strong>Request indexing</strong>. Google only lets site owners do that button by hand. Pages with very little content, or ones that look like copies of other pages, may stay out of Google until they are improved.
              </Alert>
            )}
            {d.articles.length === 0 ? <p className="text-sm text-muted-foreground">No published articles yet for this website.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted-foreground"><tr><th className="py-2 pr-3">Page</th><th className="pr-3">Live</th><th>Google says</th></tr></thead>
                  <tbody className="divide-y divide-border/60">
                    {d.articles.map((a) => {
                      const s = statusOf(a);
                      const days = daysSince(a.publishedAt);
                      return (
                        <tr key={a.url}>
                          <td className="max-w-sm py-2 pr-3"><a href={a.url} target="_blank" rel="noreferrer" className="font-medium underline">{a.title}</a></td>
                          <td className="pr-3 whitespace-nowrap text-muted-foreground">{days === null ? "–" : days === 0 ? "today" : `${days}d`}</td>
                          <td>{!s ? <span className="text-xs text-muted-foreground">not checked yet</span> : "error" in s ? <span className="text-xs text-red-600" title={s.error}>couldn’t check</span> : <span className="flex flex-wrap items-center gap-2"><Badge variant={s.indexed ? "success" : "warning"}>{s.indexed ? "Indexed" : "Not yet"}</Badge>{!s.indexed && <span className="text-xs text-muted-foreground">{s.state}</span>}</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
