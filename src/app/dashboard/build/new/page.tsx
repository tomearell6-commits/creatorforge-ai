import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BuildProjectWizard } from "@/components/build/BuildProjectWizard";

export const metadata = { title: "New Build Project" };

export default async function Page({ searchParams }: { searchParams: Promise<{ builder?: string }> }) {
  // Old "Website Builder" links used ?builder=website; the one-page flow replaces the planning wizard for websites.
  const { builder } = await searchParams;
  if (builder === "website") redirect("/dashboard/build/website");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New Build Project</h1>
        <p className="mt-1 text-sm text-muted-foreground">Describe your idea and generate the full project package.</p>
      </div>
      <Suspense fallback={<div className="py-10 text-sm text-muted-foreground">Loading…</div>}>
        <BuildProjectWizard />
      </Suspense>
    </div>
  );
}
