import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { setupScripts, numberedSetupSql } from "@/lib/setup-scripts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/admin/setup")({
  head: () => ({
    meta: [
      { title: "Database Setup & Backup Guide — Bestonconnect" },
      { name: "description", content: "Numbered Bestonconnect setup updates and full database backup and recovery instructions." },
      { property: "og:title", content: "Database Setup & Backup Guide — Bestonconnect" },
      { property: "og:description", content: "Install numbered business updates and configure independent database backup protection." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SetupPage,
});

function SetupPage() {
  const [copied, setCopied] = useState<number | null>(null);
  const copy = async (script: typeof setupScripts[number]) => {
    try {
      await navigator.clipboard.writeText(numberedSetupSql(script));
      setCopied(script.number);
      setTimeout(() => setCopied(current => current === script.number ? null : current), 2000);
    } catch { toast.error("Could not copy. Download the SQL file instead."); }
  };
  const download = (script: typeof setupScripts[number]) => {
    const url = URL.createObjectURL(new Blob([numberedSetupSql(script)], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `setup-${String(script.number).padStart(2,"0")}-${script.title.toLowerCase().replace(/[^a-z0-9]+/g,"-")}.sql`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <AppLayout>
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-2">
        <h1 className="font-display text-2xl font-bold">Database Setup</h1>
        <p className="text-sm text-muted-foreground">New database: run 01–23 in order before using the app (17 is optional). Existing database: run only missing steps after their prerequisites. Run 22 for offline sales and 23 for offline Purchases and Masters.</p>
        <p className="text-sm text-muted-foreground">Logo and favicon update: run 15 once (after 14). It shares only the logo of the earliest company that has one.</p>
        <p className="text-sm text-muted-foreground">Purchase updates products: run 16 once. Step 17 is optional and one-time: it sets every product to 18% (9+9) inclusive. Stock count, archive and duplicate merge: run 19 once.</p>
        <p className="text-sm text-muted-foreground">Open your connected database’s SQL Editor, paste one complete script, and run it. Stop if a step reports an error.</p>
      </header>
      <section className="space-y-3 border-y border-border py-5">
        <h2 className="font-display text-lg font-semibold">Backup &amp; disaster recovery</h2>
        <p className="text-sm text-muted-foreground">Run 21 once for encrypted business archives and safe recovery in Tools. Check native daily backups in your connected database dashboard; availability depends on your plan. Stored photos need a separate file backup. Keep dated copies outside the same project.</p>
        <p className="text-sm text-muted-foreground">Automatic backup status: not verified. The downloadable script must run on a trusted scheduled machine with protected credentials; it is not activated by installing Setup 21.</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><a href="/downloads/beston-backup-guide.md" download><Download/>Full backup &amp; recovery guide</a></Button>
          <Button asChild variant="outline"><a href="/downloads/beston-daily-backup.sh" download><Download/>Nightly backup script</a></Button>
        </div>
      </section>
      <div className="divide-y divide-border border-y border-border">
        {setupScripts.map(script => <section key={script.number} className="space-y-3 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">{String(script.number).padStart(2,"0")} — {script.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{script.change}</p>
              <p className="mt-1 text-xs text-muted-foreground">{script.number === 1 ? "New database only; continue through all steps." : `Requires steps 01–${String(script.number-1).padStart(2,"0")} already installed.`}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="outline" onClick={() => void copy(script)}>{copied === script.number ? <Check/> : <Copy/>}{copied === script.number ? "Copied" : "Copy SQL"}</Button>
              <Button size="icon" variant="outline" title={`Download setup ${script.number}`} aria-label={`Download setup ${script.number}`} onClick={() => download(script)}><Download/></Button>
            </div>
          </div>
          <details><summary className="cursor-pointer text-sm text-primary">View SQL</summary><pre className="mt-3 max-h-80 overflow-auto rounded-md bg-muted p-4 text-xs text-foreground">{numberedSetupSql(script)}</pre></details>
        </section>)}
      </div>
    </div>
  </AppLayout>;
}
