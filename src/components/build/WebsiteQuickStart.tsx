"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Circle, Copy, ExternalLink, Globe, PenLine, Rocket, Sparkles, Trash2, Coins } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { Spinner } from "@/components/ui/Spinner";
import { Badge } from "@/components/ui/Badge";
import { SitePreviewPanel } from "@/components/build/SitePreviewPanel";
import { CustomDomainPanel } from "@/components/build/CustomDomainPanel";
import {
  QUICK_COSTS, QUICK_GOALS, QUICK_LOOKS, QUICK_LIMITS, composeIdea, validateQuick, withBusinessName,
  type QuickGoalId,
} from "@/lib/build/quickstart";
import type { SiteTemplateId } from "@/lib/build/site";

type Site = {
  id: string; slug: string; title: string; template: string; status: string; live_url: string | null;
  page_count: number; published_at: string | null;
  custom_domain: string | null; domain_status: string; domain_error: string | null; project_id: string;
};

type Phase = "form" | "working" | "done";
type Stage = "create" | "write" | "publish";

const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: "create", label: "Saving your details", hint: "A few seconds" },
  { id: "write", label: "Writing your pages", hint: "About 30–60 seconds" },
  { id: "publish", label: "Putting your website online", hint: "A few seconds" },
];

const input = "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

async function readJson(res: Response): Promise<Record<string, any>> {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: res.status === 504 || res.status === 502 ? "timeout" : "Something went wrong. Please try again." }; }
}

/**
 * The whole website journey on ONE page: tell us about your business → we write it and put it online → you see it
 * live with its link. No hopping between pages; the advanced tools stay available but out of the way.
 */
export function WebsiteQuickStart() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("form");
  const [stage, setStage] = useState<Stage>("create");
  const [error, setError] = useState<{ text: string; topUp?: boolean } | null>(null);

  const [name, setName] = useState("");
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [customers, setCustomers] = useState("");
  const [goalId, setGoalId] = useState<QuickGoalId>("enquiries");
  const [look, setLook] = useState<SiteTemplateId>("modern");
  const [contactEmail, setContactEmail] = useState("");

  const [credits, setCredits] = useState<number | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [site, setSite] = useState<Site | null>(null);
  const [domain, setDomain] = useState({ allowed: false, limit: null as number | null, used: 0 });
  const [copied, setCopied] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);

  // Remember how far a build got, so "Try again" never starts over (and never charges twice for the same step).
  const progress = useRef<{ projectId: string | null; written: boolean }>({ projectId: null, written: false });

  const loadSites = useCallback(() => {
    fetch("/api/build/sites", { cache: "no-store" }).then((r) => r.json()).then((j) => {
      setSites((j.sites ?? []).filter((s: Site) => s.status === "published"));
      setDomain({ allowed: !!j.customDomainAllowed, limit: j.customDomainLimit ?? null, used: j.customDomainUsed ?? 0 });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadSites();
    fetch("/api/wallet").then((r) => r.json()).then((j) => { if (typeof j.creditsRemaining === "number") setCredits(j.creditsRemaining); }).catch(() => {});
  }, [loadSites]);

  const goal = QUICK_GOALS.find((g) => g.id === goalId)!;
  const lookInfo = QUICK_LOOKS.find((l) => l.id === look)!;
  const formError = validateQuick({ name, what, where, customers, contactEmail });
  const notEnough = credits !== null && credits < QUICK_COSTS.total && !progress.current.written;

  async function build() {
    setError(null);
    const problem = validateQuick({ name, what, where, customers, contactEmail });
    if (problem) { setError({ text: problem }); return; }
    setPhase("working");
    const p = progress.current;
    try {
      // 1. Save the details as a project (once).
      if (!p.projectId) {
        setStage("create");
        const r = await fetch("/api/build/projects", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: name.trim(), category: "website", projectType: "business-website",
            idea: composeIdea({ name, what, where }), targetAudience: customers.trim() || undefined,
            goal: goal.goal, style: lookInfo.style,
          }),
        });
        const j = await readJson(r);
        if (!r.ok) throw new Error(j.error ?? "We could not save your details.");
        p.projectId = j.project.id as string;
      }

      // 2. Write the pages (once).
      if (!p.written) {
        setStage("write");
        const r = await fetch("/api/build/generate", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: p.projectId }),
        });
        const j = await readJson(r);
        if (r.status === 402) { setError({ text: "You do not have enough credits yet.", topUp: true }); setPhase("form"); return; }
        if (j.error === "timeout") throw new Error("Writing took longer than expected. Nothing was charged. Press the button to try again.");
        if (!r.ok) throw new Error(j.error ?? "We could not write your pages.");
        // Make sure the site shows the owner's real business name, not a name the writer made up.
        const pkg = j.package;
        if (pkg) {
          await fetch("/api/build/projects", {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: p.projectId, packageJson: { ...pkg, projectNameIdeas: withBusinessName(pkg.projectNameIdeas, name) } }),
          });
        }
        p.written = true;
      }

      // 3. Put it online.
      setStage("publish");
      const r = await fetch("/api/build/sites/publish", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: p.projectId, template: look, contactEmail: contactEmail.trim() || undefined }),
      });
      const j = await readJson(r);
      if (r.status === 402) { setError({ text: "Your pages are written and saved. You need a few more credits to put them online.", topUp: true }); setPhase("form"); return; }
      if (!r.ok) throw new Error(j.error ?? "We could not put your website online.");
      setSite(j.site as Site);
      setPhase("done");
      loadSites();
      fetch("/api/wallet").then((x) => x.json()).then((w) => { if (typeof w.creditsRemaining === "number") setCredits(w.creditsRemaining); }).catch(() => {});
    } catch (e) {
      setError({ text: e instanceof Error ? e.message : "Something went wrong. Please try again." });
      setPhase("form");
    }
  }

  function copyLink() {
    if (!site?.live_url) return;
    navigator.clipboard.writeText(site.live_url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function takeOffline() {
    if (!site) return;
    if (!window.confirm("Take your website offline? Visitors will no longer see it. You can put it online again later.")) return;
    setOfflineBusy(true);
    try {
      const r = await fetch("/api/build/sites", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId: site.id, action: "unpublish" }),
      });
      if (r.ok) { setSite(null); setPhase("form"); progress.current = { projectId: null, written: false }; loadSites(); }
    } finally { setOfflineBusy(false); }
  }

  function startAnother() {
    progress.current = { projectId: null, written: false };
    setSite(null); setName(""); setWhat(""); setWhere(""); setCustomers(""); setContactEmail(""); setError(null); setPhase("form");
  }

  // ------------------------------------------------------------------ working
  if (phase === "working") {
    const at = STAGES.findIndex((s) => s.id === stage);
    return (
      <Card className="mx-auto max-w-xl space-y-5 p-6">
        <div>
          <h2 className="text-lg font-semibold">Building {name.trim() || "your website"}…</h2>
          <p className="mt-1 text-sm text-muted-foreground">Please keep this page open. It takes about a minute.</p>
        </div>
        <ol className="space-y-3">
          {STAGES.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3">
              <span className={`flex h-7 w-7 items-center justify-center rounded-full ${i < at ? "bg-emerald-600 text-white" : i === at ? "bg-brand-900 text-brand-300" : "bg-muted text-muted-foreground"}`}>
                {i < at ? <Check className="h-4 w-4" /> : i === at ? <Spinner className="h-4 w-4" /> : <Circle className="h-3 w-3" />}
              </span>
              <span className="text-sm">
                <span className={i === at ? "font-semibold" : ""}>{s.label}</span>
                <span className="ml-2 text-xs text-muted-foreground">{s.hint}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>
    );
  }

  // --------------------------------------------------------------------- done
  if (phase === "done" && site?.live_url) {
    return (
      <div className="space-y-5">
        <Card className="space-y-3 border-emerald-600/40 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" /></span>
            <h2 className="text-lg font-semibold">Your website is live!</h2>
            <Badge variant="success">online</Badge>
          </div>
          <p className="text-sm text-muted-foreground">Anyone can open it with this link. Share it with your customers.</p>
          <p className="break-all rounded-lg border border-border bg-muted/30 px-3 py-2 font-mono text-sm">{site.live_url}</p>
          <div className="flex flex-wrap gap-2">
            <a href={site.live_url} target="_blank" rel="noreferrer"><Button><ExternalLink className="h-4 w-4" /> Open my website</Button></a>
            <Button variant="outline" onClick={copyLink}><Copy className="h-4 w-4" /> {copied ? "Copied" : "Copy link"}</Button>
          </div>
        </Card>

        <SitePreviewPanel projectId={site.project_id} onEditPages={() => router.push(`/dashboard/build/editor?project=${site.project_id}`)} />

        <Card className="space-y-3 p-5">
          <h3 className="font-semibold">What would you like to do next?</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link href={`/dashboard/build/editor?project=${site.project_id}`} className="flex items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted">
              <PenLine className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
              <span className="text-sm"><span className="block font-medium">Change the words</span><span className="text-xs text-muted-foreground">Edit any page, then press Republish.</span></span>
            </Link>
            <Link href="/dashboard/build/website" onClick={(e) => { e.preventDefault(); startAnother(); }} className="flex items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted">
              <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
              <span className="text-sm"><span className="block font-medium">Create another website</span><span className="text-xs text-muted-foreground">For a second business or project.</span></span>
            </Link>
          </div>
        </Card>

        <details className="rounded-xl border border-border p-4">
          <summary className="cursor-pointer text-sm font-semibold">Use my own web address (like www.mybusiness.com)</summary>
          <div className="mt-3">
            <CustomDomainPanel site={site} allowed={domain.allowed} limit={domain.limit} used={domain.used} onChanged={(s) => setSite({ ...site, ...s })} />
          </div>
        </details>

        <div className="text-right">
          <button onClick={takeOffline} disabled={offlineBusy} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-2 hover:underline">
            <Trash2 className="h-3.5 w-3.5" /> Take this website offline
          </button>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------- form
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {sites.length > 0 && (
        <Card className="space-y-2 p-4">
          <p className="text-sm font-semibold">Your websites</p>
          <ul className="divide-y divide-border">
            {sites.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{s.title}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{s.custom_domain && s.domain_status === "verified" ? `https://${s.custom_domain}` : s.live_url}</span>
                </span>
                <span className="flex gap-2">
                  {s.live_url && <a href={s.live_url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline"><ExternalLink className="h-3.5 w-3.5" /> Open</Button></a>}
                  <Button size="sm" variant="secondary" onClick={() => { setSite(s); setPhase("done"); }}>Manage</Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-6 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Globe className="h-5 w-5 text-brand-600" /> Create your website</h2>
          <p className="mt-1 text-sm text-muted-foreground">Answer a few questions. We write your pages and put your website online, hosted by CreatorsForge. No technical skills needed.</p>
        </div>

        {error && (
          <Alert variant="error">
            {error.text}{" "}
            {error.topUp && <Link href="/dashboard/credits" className="font-semibold underline">Add credits</Link>}
          </Alert>
        )}

        <div>
          <label htmlFor="qs-name" className="text-sm font-medium">1. What is your business called?</label>
          <input id="qs-name" className={input} value={name} maxLength={QUICK_LIMITS.name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Green Leaf Cafe" />
        </div>

        <div>
          <label htmlFor="qs-what" className="text-sm font-medium">2. What do you do or sell?</label>
          <textarea id="qs-what" rows={4} className={input} value={what} maxLength={QUICK_LIMITS.what} onChange={(e) => setWhat(e.target.value)}
            placeholder="e.g. We sell fresh coffee, cakes and light lunches in the centre of Douala. We also take orders for birthday cakes." />
          <p className="mt-1 text-xs text-muted-foreground">Write it the way you would tell a new customer. The more real details you give, the better your pages.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="qs-where" className="text-sm font-medium">Where are you? <span className="font-normal text-muted-foreground">(optional)</span></label>
            <input id="qs-where" className={input} value={where} maxLength={QUICK_LIMITS.where} onChange={(e) => setWhere(e.target.value)} placeholder="City or country" />
          </div>
          <div>
            <label htmlFor="qs-customers" className="text-sm font-medium">Who are your customers? <span className="font-normal text-muted-foreground">(optional)</span></label>
            <input id="qs-customers" className={input} value={customers} maxLength={QUICK_LIMITS.customers} onChange={(e) => setCustomers(e.target.value)} placeholder="e.g. Office workers and families" />
          </div>
        </div>

        <div>
          <p className="text-sm font-medium">3. What should your website do for you?</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {QUICK_GOALS.map((g) => (
              <button key={g.id} type="button" onClick={() => setGoalId(g.id)} aria-pressed={goalId === g.id}
                className={`rounded-lg border p-3 text-left text-sm transition-colors ${goalId === g.id ? "border-brand-600 bg-brand-50 text-brand-900 dark:bg-brand-950/40 dark:text-brand-100" : "border-border hover:bg-muted"}`}>
                <span className="block font-medium">{g.label}</span>
                <span className={`mt-0.5 block text-xs ${goalId === g.id ? "opacity-80" : "text-muted-foreground"}`}>{g.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-sm font-medium">4. Pick a look</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {QUICK_LOOKS.map((l) => (
              <button key={l.id} type="button" onClick={() => setLook(l.id)} aria-pressed={look === l.id}
                className={`rounded-lg border p-3 text-left text-sm transition-colors ${look === l.id ? "border-brand-600 bg-brand-50 text-brand-900 dark:bg-brand-950/40 dark:text-brand-100" : "border-border hover:bg-muted"}`}>
                <span className="block font-medium">{l.name}</span>
                <span className={`mt-0.5 block text-xs ${look === l.id ? "opacity-80" : "text-muted-foreground"}`}>{l.hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">You can change the look later.</p>
        </div>

        <div>
          <label htmlFor="qs-email" className="text-sm font-medium">5. Contact email for your website <span className="font-normal text-muted-foreground">(optional)</span></label>
          <input id="qs-email" type="email" className={input} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="hello@yourbusiness.com" />
          <p className="mt-1 text-xs text-muted-foreground">Shown on your Contact button. If you leave it empty, the button goes to your Contact page. We never show a made-up address.</p>
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Coins className="h-4 w-4 text-brand-600" />
            <span><strong>{progress.current.written ? QUICK_COSTS.publish : QUICK_COSTS.total} credits</strong> in total: {progress.current.written ? "putting it online" : `${QUICK_COSTS.write} to write your pages + ${QUICK_COSTS.publish} to put it online`}.</span>
            {credits !== null && <span className="text-xs text-muted-foreground">You have {credits.toLocaleString()}.</span>}
          </p>
          {notEnough && (
            <Alert variant="warning">You need {QUICK_COSTS.total} credits for a website. <Link href="/dashboard/credits" className="font-semibold underline">Add credits</Link></Alert>
          )}
          <Button className="w-full" size="lg" onClick={build} disabled={!!formError || notEnough}>
            <Rocket className="h-4 w-4" /> {progress.current.projectId ? "Try again" : "Create my website"}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            You are the publisher of your website and are responsible for what it says. See our{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="underline">Terms</a>. You can take it offline at any time.
          </p>
        </div>
      </Card>
    </div>
  );
}
