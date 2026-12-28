import { IndexingHub } from "@/components/seo/IndexingHub";

export const metadata = { title: "Indexing — CreatorsForge" };

export default function IndexingPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Indexing</h1>
        <p className="mt-1 text-muted-foreground">Help search engines find your pages faster, and follow up on any page that is still missing from Google.</p>
      </div>
      <IndexingHub />
    </div>
  );
}
