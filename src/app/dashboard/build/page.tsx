import Link from "next/link";
import { Globe, ArrowRight, Check } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { BuildStudioDashboard } from "@/components/build/BuildPanels";
import { BuildJourney } from "@/components/build/BuildJourney";
import { QUICK_COSTS } from "@/lib/build/quickstart";

export const metadata = { title: "Build Studio" };

const WEBSITE_STEPS = [
  { n: "1", title: "Tell us about your business", text: "Its name, what you do and what you want your website to do." },
  { n: "2", title: "We build it", text: "Your pages are written and put online for you in about a minute." },
  { n: "3", title: "Share your link", text: "Your website is live and hosted by CreatorsForge. Edit it any time." },
];

export default function Page() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Build Studio</h1>
        <p className="mt-1 text-sm text-muted-foreground">Create a professional website for your business and put it online, with no technical skills.</p>
      </div>

      <Card className="space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-900 text-brand-300"><Globe className="h-6 w-6" /></span>
            <div>
              <h2 className="text-lg font-semibold">Create my website</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">Ready in about a minute · {QUICK_COSTS.total} credits · hosted by CreatorsForge</p>
            </div>
          </div>
          <Button asChild size="lg"><Link href="/dashboard/build/website">Start <ArrowRight className="h-4 w-4" /></Link></Button>
        </div>
        <ol className="grid gap-3 sm:grid-cols-3">
          {WEBSITE_STEPS.map((s) => (
            <li key={s.n} className="rounded-lg border border-border p-3">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-900 dark:bg-brand-950/50 dark:text-brand-300">{s.n}</span>
              <p className="mt-2 text-sm font-medium">{s.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          {["Looks good on phones and computers", "Your own web address on paid plans", "Take it offline any time"].map((t) => (
            <li key={t} className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-emerald-600" /> {t}</li>
          ))}
        </ul>
      </Card>

      <details className="group rounded-xl border border-border p-4">
        <summary className="cursor-pointer text-sm font-semibold">More tools: plans for apps, online stores and sales funnels</summary>
        <p className="mt-2 text-xs text-muted-foreground">These create a detailed plan and a brief for a developer. They do not put anything online by themselves.</p>
        <div className="mt-4 space-y-6">
          <BuildJourney />
          <BuildStudioDashboard />
        </div>
      </details>
    </div>
  );
}
