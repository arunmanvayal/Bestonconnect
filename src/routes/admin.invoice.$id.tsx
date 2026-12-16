import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { SupabaseGate, money } from "@/components/SupabaseGate";
import { useSupabase } from "@/lib/supabase";
import { useActiveCompany } from "@/lib/company";
import { InvoiceSheet } from "@/components/InvoiceSheet";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/admin/invoice/$id")({
  validateSearch: (s: Record<string, unknown>) => ({ print: s["print"] === 1 || s["print"] === "1" ? 1 : undefined }),
  head: () => ({
    meta: [
      { title: "Print Invoice — BusinessDesk" },
      { name: "description", content: "A4 printable tax invoice with company logo, GST, bank details and terms." },
      { property: "og:title", content: "Print Invoice — BusinessDesk" },
      { property: "og:description", content: "A4 printable tax invoice with company logo, GST, bank details and terms." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <div className="min-h-screen bg-muted/50 px-3 py-6 print:bg-transparent print:p-0">
      <SupabaseGate><PrintInvoice /></SupabaseGate>
    </div>
  ),
});

const fmt = (n: number) => Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function PrintInvoice() {
  const { id } = Route.useParams();
  const { print } = Route.useSearch();
  const sb = useSupabase();
  const { data: activeCompany } = useActiveCompany();
  const { data, isLoading } = useQuery({
    queryKey: ["invoice-print", id],
    enabled: !!sb,
    queryFn: async () => {
      if (!sb) throw new Error("Database is not connected");
      const { data: inv, error } = await sb.from("invoices").select("*").eq("id", id).single();
      if (error) throw error;
      const [{ data: items, error: itemsError }, party] = await Promise.all([
        sb.from("invoice_items").select("*").eq("invoice_id", id),
        inv.party_id ? sb.from("customers").select("gstin, email, address").eq("id", inv.party_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (itemsError) throw itemsError;
      if ("error" in party && party.error) throw party.error;
      const pids = (items ?? []).map((i: any) => i.product_id).filter(Boolean);
      const { data: prods } = pids.length ? await sb.from("products").select("id, hsn").in("id", pids) : { data: [] as any[] };
      const hsn: Record<string, string> = {};
      (prods ?? []).forEach((p: any) => { hsn[p.id] = p.hsn ?? ""; });
      return { inv, items: (items ?? []).map((i: any) => ({ ...i, hsn: i.entry_details?.hsn ?? hsn[i.product_id] ?? "" })), party: party.data as any };
    },
  });

  const company = data?.inv.entry_details?.company ?? activeCompany;
  useEffect(() => {
    if (print && data && company) { const t = setTimeout(() => window.print(), 400); return () => clearTimeout(t); }
    return undefined;
  }, [print, data, company]);

  if (isLoading || !company) return <p className="text-center text-sm text-muted-foreground">Loading invoice…</p>;
  if (!data) return <p className="text-center text-sm text-muted-foreground">Invoice not found in this company.</p>;
  return <>
    <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 print:hidden">
      <Button asChild variant="outline"><Link to={data.inv.kind === "sale" ? "/admin/sales" : "/admin/purchase"}><ArrowLeft className="mr-2 h-4 w-4" />Back</Link></Button>
      <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print A4</Button>
    </div>
    <InvoiceSheet data={data} company={company} />
  </>;
}
