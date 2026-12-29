import { WebsiteQuickStart } from "@/components/build/WebsiteQuickStart";

export const metadata = { title: "Create Your Website" };

export default function Page() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Create your website</h1>
        <p className="mt-1 text-sm text-muted-foreground">Tell us about your business. We write the pages and put your website online in about a minute.</p>
      </div>
      <WebsiteQuickStart />
    </div>
  );
}
