import { fetchAll } from "@/lib/data-transfer";
import { ProductEditor } from "@/components/ProductEditor";
import { matchesSearch } from "@/lib/search";
import { barcodeSeries, countChanges, duplicateGroups, duplicateStockIds, filterStock } from "@/lib/stock-maintenance";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, ArrowDownToLine, ArrowUpFromLine, SlidersHorizontal, Pencil, ListOrdered, ClipboardCheck, Archive, ArchiveRestore, Combine, Minus } from "lucide-react";
import { toast } from "sonner";
import { adjustStock, postStockMovement, stockBulk } from "@/lib/books";
import { AppLayout } from "@/components/AppLayout";
import { SupabaseGate, money } from "@/components/SupabaseGate";
import { useSupabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useWorkspaceCommands, useWorkspacePreferences } from "@/lib/workspace-preferences";

export const Route = createFileRoute("/admin/stock")({
  head: () => ({
    meta: [
      { title: "Stock Management — BusinessDesk" },
      { name: "description", content: "Inventory and stock management: products, quantities and stock movements." },
      { property: "og:title", content: "Stock Management — BusinessDesk" },
      { property: "og:description", content: "Inventory and stock management: products, quantities and stock movements." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: StockPage,
});

const EMPTY_PRODUCT = { sku: "", name: "", unit: "pcs", quantity: "0", reorder_level: "0", unit_price: "0" };

function StockPage() {
  return (
    <AppLayout>
      <SupabaseGate>
        <StockInner />
      </SupabaseGate>
    </AppLayout>
  );
}

function StockInner() {
  const supabase = useSupabase();
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [maintenance, setMaintenance] = useState<"delete" | "barcodes" | null>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveProduct, setMoveProduct] = useState<any | null>(null);
  const [moveType, setMoveType] = useState<"in" | "out">("in");
  const [moveQty, setMoveQty] = useState("1");
  const [moveNote, setMoveNote] = useState("");
  const [adj, setAdj] = useState<any | null>(null);
  const [adjForm, setAdjForm] = useState({ quantity: "", cost_price: "", unit_price: "", reason: "" });
  const [audit, setAudit] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [countReason, setCountReason] = useState("Physical stock count");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [keep, setKeep] = useState<Record<string, string>>({});
  const activeFormRef = useRef<HTMLFormElement>(null);
  const { shortcuts } = useWorkspacePreferences();
  const openAdjust = (p: any) => { setAdj(p); setAdjForm({ quantity: String(Number(p.quantity)), cost_price: String(Number(p.cost_price ?? 0)), unit_price: String(Number(p.unit_price)), reason: "" }); };

  const { data: products = [], isLoading } = useQuery({
    queryKey: ["products"],
    queryFn: async () => {
      if (!supabase) throw new Error("Connection unavailable");
      const data = await fetchAll(supabase, "products"); const error = null;
      if (error) throw error;
      return data;
    },
  });

  const recordMovement = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error("Connection unavailable");
      const qty = Number(moveQty) || 0;
      if (qty <= 0) throw new Error("Quantity must be greater than zero");
      if (!moveProduct) throw new Error("Select a product");
      await postStockMovement(supabase, moveProduct.id, moveType, qty, moveNote);
    },
    onSuccess: () => {
      qc.invalidateQueries();
      setMoveProduct(null);
      setMoveQty("1");
      setMoveNote("");
    },
  });

  useWorkspaceCommands({ save: () => activeFormRef.current?.requestSubmit(), addRow: () => setAddOpen(true), refresh: () => qc.invalidateQueries({ queryKey: ["products"] }) });
  const duplicates = duplicateStockIds(products);
  const visible = products.filter((p: any) => filter === "archived" ? p.deactivated : !p.deactivated);
  const shown = filterStock<any>(visible, filter === "archived" ? "all" : filter, duplicates).filter(p => matchesSearch(search, p.name, p.sku, p.barcode, p.category, p.hsn));
  const chosen = products.filter(p => selectedIds.has(p.id));
  const series = barcodeSeries(products);
  const snapshot = (p: any) => ({ id: p.id, quantity: p.quantity, old_barcode: p.barcode ?? "", old_sku: p.sku ?? "", old_name: p.name });
  const maintain = async (action: "delete" | "barcodes") => {
    if (!supabase) return;
    const byId = new Map(products.map((p: any) => [p.id, p]));
    const rows = action === "delete" ? chosen.map(snapshot) : series.map(row => ({ ...snapshot(byId.get(row.id)), barcode: row.barcode }));
    if (!rows.length) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("maintain_stock", { _action: action, _rows: rows });
      if (error) throw new Error(error.code === "PGRST202" ? "Run the latest Setup script once to enable safe stock cleanup." : error.code === "57014" ? "The update took too long. Run Setup 13 once, then try again." : error.message);
      toast.success(`${data} product${data === 1 ? "" : "s"} updated`);
      setMaintenance(null); setEdit(null); setSelectedIds(new Set()); await qc.invalidateQueries();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Stock was not changed"); } finally { setBusy(false); }
  };

  const changes = countChanges<any>(products, counts);
  const groups = duplicateGroups<any>(products.filter((p: any) => !p.deactivated));
  const bump = (p: any, by: number) => setCounts(c => { const base = c[p.id]?.trim() ? Number(c[p.id]) : Number(p.quantity); return { ...c, [p.id]: String(Math.max(0, (Number.isFinite(base) ? base : 0) + by)) }; });
  const bulk = async (action: "count" | "archive" | "restore" | "merge", rows: Record<string, unknown>[], done: string) => {
    if (!supabase || !rows.length) return;
    setBusy(true);
    try { const n = await stockBulk(supabase, action, rows, countReason); toast.success(`${n} ${done}`); setSelectedIds(new Set()); if (action === "count") { setCounts({}); setAudit(false); } await qc.invalidateQueries(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Stock was not changed"); } finally { setBusy(false); }
  };

  return (
    <div className="entry-workspace space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-foreground">Stock</h1>
          <p className="text-sm text-muted-foreground">Inventory and stock movements</p>
        </div>
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogTrigger asChild>
            <Button><Plus className="h-4 w-4" /><span className="hidden sm:inline">Add Product</span><span className="sm:hidden">Add</span></Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader><DialogTitle>Product</DialogTitle></DialogHeader>
            <ProductEditor onClose={() => setAddOpen(false)}/>
          </DialogContent>
        </Dialog>
      </div>

      <Input aria-label="Search stock" placeholder="Search product, item code, barcode or HSN" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Stock filter" className="h-10 rounded-md border border-input bg-card px-3 text-sm" value={filter} onChange={e => { setFilter(e.target.value); setSelectedIds(new Set()); }}><option value="all">All stock</option><option value="zero">Zero stock</option><option value="positive">In stock</option><option value="negative">Negative stock</option><option value="duplicates">Duplicate item code / barcode</option><option value="archived">Archived products</option></select>
        <span className="text-sm text-muted-foreground">{shown.length} products · {selectedIds.size} selected</span>
        <Button variant="outline" disabled={!shown.length} onClick={() => setSelectedIds(new Set(shown.map(p => p.id)))}>Select filtered</Button>
        <Button variant="ghost" disabled={!selectedIds.size} onClick={() => setSelectedIds(new Set())}>Clear selection</Button>
        <Button variant="destructive" disabled={!chosen.length || chosen.some(p => Number(p.quantity) !== 0)} onClick={() => setMaintenance("delete")}><Trash2 className="h-4 w-4"/>Delete selected</Button>
        <Button variant="outline" disabled={!products.length} onClick={() => setMaintenance("barcodes")}><ListOrdered className="h-4 w-4"/>Barcode series</Button>
        <Button variant={audit ? "default" : "outline"} onClick={() => { setAudit(a => !a); setCounts({}); }}><ClipboardCheck className="h-4 w-4"/>{audit ? "Close count" : "Count stock"}</Button>
        {filter === "archived"
          ? <Button variant="outline" disabled={busy || !chosen.length} onClick={() => void bulk("restore", chosen.map((p: any) => ({ id: p.id })), "products restored")}><ArchiveRestore className="h-4 w-4"/>Restore selected</Button>
          : <Button variant="outline" disabled={busy || !chosen.length || chosen.some((p: any) => Number(p.quantity) !== 0)} title="Hide zero-stock products from billing and stock lists; old bills stay unchanged" onClick={() => { if (confirm(`Archive ${chosen.length} zero-stock products? They will be hidden from billing and can be restored later.`)) void bulk("archive", chosen.map((p: any) => ({ id: p.id, expected_quantity: Number(p.quantity) })), "products archived"); }}><Archive className="h-4 w-4"/>Archive selected</Button>}
        <Button variant="outline" disabled={!groups.length} onClick={() => setMergeOpen(true)}><Combine className="h-4 w-4"/>Duplicates ({groups.length})</Button>
      </div>
      {audit && <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-md border border-primary/40 bg-card p-3 shadow-sm">
        <span className="text-sm font-medium">{changes.length} changed · +{changes.filter(c => c.diff > 0).reduce((a, c) => a + c.diff, 0)} / −{changes.filter(c => c.diff < 0).reduce((a, c) => a - c.diff, 0)}</span>
        <Input aria-label="Count reason" className="w-64" value={countReason} onChange={e => setCountReason(e.target.value)} placeholder="Reason" />
        <Button disabled={busy || !changes.length} onClick={() => void bulk("count", changes.map(c => ({ id: c.id, expected_quantity: c.expected_quantity, quantity: c.quantity })), "stock counts saved")}>{busy ? "Saving…" : "Save counts"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setCounts({})}>Reset</Button>
        <span className="text-xs text-muted-foreground">Type the counted quantity or use − / +. Blank rows stay unchanged. Bills are not touched.</span>
      </div>}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">Select</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Barcode</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">In Stock</TableHead>
                <TableHead className="text-right">Unit Price</TableHead>
                <TableHead className="text-right">Stock Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">Loading…</TableCell></TableRow>
              ) : shown.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">{search.trim() || filter !== "all" ? "No matching products." : "No products yet — add your first item."}</TableCell></TableRow>
              ) : (
                shown.map((p) => {
                  const low = Number(p.quantity) <= Number(p.reorder_level);
                  return (
                    <TableRow key={p.id}>
                      <TableCell><input type="checkbox" aria-label={`Select ${p.name}`} checked={selectedIds.has(p.id)} onChange={e => setSelectedIds(previous => { const next = new Set(previous); if (e.target.checked) next.add(p.id); else next.delete(p.id); return next; })}/></TableCell>
                      <TableCell className="font-mono text-xs">{p.sku}</TableCell>
                      <TableCell className="font-mono text-xs">{p.barcode || "—"}</TableCell>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell className="text-right">{audit ? <div className="flex items-center justify-end gap-1">
                        <span className="mr-1 text-xs text-muted-foreground">{Number(p.quantity)}→</span>
                        <Button type="button" variant="outline" size="icon" className="h-7 w-7" aria-label={`Reduce ${p.name}`} onClick={() => bump(p, -1)}><Minus className="h-3 w-3"/></Button>
                        <Input aria-label={`Counted ${p.name}`} inputMode="decimal" className={`h-7 w-20 text-right ${counts[p.id]?.trim() && Number(counts[p.id]) !== Number(p.quantity) ? (Number(counts[p.id]) > Number(p.quantity) ? "border-emerald-500" : "border-amber-500") : ""}`} placeholder={String(Number(p.quantity))} value={counts[p.id] ?? ""} onChange={e => { const v = e.target.value; if (/^\d*(?:\.\d*)?$/.test(v)) setCounts(c => ({ ...c, [p.id]: v })); }} />
                        <Button type="button" variant="outline" size="icon" className="h-7 w-7" aria-label={`Increase ${p.name}`} onClick={() => bump(p, 1)}><Plus className="h-3 w-3"/></Button>
                      </div> : <>{Number(p.quantity)} {p.unit}</>}</TableCell>
                      <TableCell className="text-right">{money(p.unit_price)}</TableCell>
                      <TableCell className="text-right font-medium">{money(Number(p.quantity) * Number(p.unit_price))}</TableCell>
                      <TableCell>
                        {low ? (
                          <Badge variant="secondary" className="bg-destructive/10 text-destructive">Low stock</Badge>
                        ) : (
                          <Badge variant="secondary" className="bg-emerald-100 text-emerald-800">In stock</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" title="Edit product details" onClick={() => setEdit(p)}><Pencil className="h-4 w-4"/></Button>
                          <Button variant="ghost" size="icon" title="Stock in" onClick={() => { setMoveProduct(p); setMoveType("in"); }}>
                            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
                          </Button>
                          <Button variant="ghost" size="icon" title="Stock out" onClick={() => { setMoveProduct(p); setMoveType("out"); }}>
                            <ArrowUpFromLine className="h-4 w-4 text-amber-600" />
                          </Button>
                          <Button variant="ghost" size="icon" title="Adjust stock / price" onClick={() => openAdjust(p)}>
                            <SlidersHorizontal className="h-4 w-4 text-primary" />
                          </Button>
                          <Button variant="ghost" size="icon" title="Delete zero-stock product" disabled={Number(p.quantity) !== 0} onClick={() => { setSelectedIds(new Set([p.id])); setMaintenance("delete"); }}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!maintenance} onOpenChange={o => { if (!o && !busy) setMaintenance(null); }}><DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{maintenance === "barcodes" ? "Replace all stock barcodes" : "Delete selected stock"}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{maintenance === "barcodes" ? "Every product receives a new barcode from 1 in product-name order. Existing printed barcode labels will need replacing. Item codes and bill numbers stay unchanged." : "Only zero-stock products with no business history and no active online listing can be deleted. If any selected product is protected, nothing is deleted."}</p>
        <div className="max-h-72 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th className="p-2">Product</th><th className="p-2">Current barcode</th>{maintenance === "barcodes" && <th className="p-2">New barcode</th>}</tr></thead><tbody>{(maintenance === "barcodes" ? series : chosen.map(p => ({ id: p.id, name: p.name, old_barcode: p.barcode ?? "", barcode: "" }))).map(p => <tr key={p.id} className="border-t border-border"><td className="p-2">{p.name}</td><td className="p-2">{p.old_barcode || "—"}</td>{maintenance === "barcodes" && <td className="p-2 font-semibold">{p.barcode}</td>}</tr>)}</tbody></table></div>
        <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setMaintenance(null)}>Cancel</Button><Button variant={maintenance === "delete" ? "destructive" : "default"} disabled={busy} onClick={() => { if (maintenance) void maintain(maintenance); }}>{busy ? "Please wait…" : maintenance === "barcodes" ? `Replace ${series.length} barcodes` : `Delete ${chosen.length} products`}</Button></div>
      </DialogContent></Dialog>
      <Dialog open={mergeOpen} onOpenChange={o => { if (!busy) setMergeOpen(o); }}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>Duplicate products</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">Pick the product to keep in each group. Merging moves the duplicate's stock into it and archives the duplicate. Old bills keep their original lines.</p>
        {groups.map(g => { const kept = keep[g.key] ?? [...g.items].sort((a: any, b: any) => Number(b.quantity) - Number(a.quantity))[0].id; const k: any = g.items.find((i: any) => i.id === kept);
          return <section key={g.key} className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">{g.key}</h3>
            {g.items.map((i: any) => <div key={i.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-sm">
              <input type="radio" name={g.key} aria-label={`Keep ${i.name}`} checked={i.id === kept} onChange={() => setKeep(m => ({ ...m, [g.key]: i.id }))}/>
              <span className="min-w-0 truncate">{i.name} · <span className="font-mono text-xs">{i.sku || "—"} / {i.barcode || "—"}</span> · Stock {Number(i.quantity)}</span>
              {i.id === kept ? <Badge variant="secondary">Keep</Badge> : <Button size="sm" variant="outline" disabled={busy || Number(i.quantity) < 0} onClick={() => { if (confirm(`Merge ${i.name} (stock ${Number(i.quantity)}) into ${k.name}?`)) void bulk("merge", [{ keep_id: k.id, remove_id: i.id, expected_keep: Number(k.quantity), expected_remove: Number(i.quantity) }], "duplicate merged"); }}>Merge into kept</Button>}
            </div>)}</section>; })}
      </DialogContent></Dialog>
      <Dialog open={!!edit} onOpenChange={o => { if (!o) setEdit(null); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"><DialogHeader><DialogTitle>Edit Product</DialogTitle></DialogHeader><ProductEditor product={edit} onClose={()=>setEdit(null)}/></DialogContent></Dialog>

      <Dialog open={!!adj} onOpenChange={(o) => !o && setAdj(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Adjust — {adj?.name}</DialogTitle></DialogHeader>
          <form ref={activeFormRef} className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            try {
              if (!supabase) throw new Error("Connection unavailable");
              await adjustStock(supabase, adj, { quantity: Number(adjForm.quantity) || 0, cost_price: Number(adjForm.cost_price) || 0, unit_price: Number(adjForm.unit_price) || 0, reason: adjForm.reason });
              toast.success("Stock adjusted"); qc.invalidateQueries(); setAdj(null);
            } catch (err: any) { toast.error(err.message ?? "Could not adjust"); }
          }}>
            <p className="text-sm text-muted-foreground">Current stock: {Number(adj?.quantity ?? 0)} {adj?.unit}. Enter the correct counted quantity and prices.</p>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2"><Label>New qty</Label><Input type="number" step="0.01" required value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} /></div>
              <div className="space-y-2"><Label>Cost price</Label><Input type="number" step="0.01" value={adjForm.cost_price} onChange={(e) => setAdjForm({ ...adjForm, cost_price: e.target.value })} /></div>
              <div className="space-y-2"><Label>Sale price</Label><Input type="number" step="0.01" value={adjForm.unit_price} onChange={(e) => setAdjForm({ ...adjForm, unit_price: e.target.value })} /></div>
            </div>
            {adj && Number(adjForm.quantity) !== Number(adj.quantity) && (
              <p className="text-sm font-medium">Change: {Number(adjForm.quantity) - Number(adj.quantity) > 0 ? "+" : ""}{(Number(adjForm.quantity) - Number(adj.quantity)).toFixed(2)} {adj.unit}</p>
            )}
            <div className="space-y-2"><Label>Reason</Label><Input placeholder="Stock count, damage, expiry, restock…" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} /></div>
            <Button type="submit" title={`Save · ${shortcuts.save}`} className="w-full">Save Adjustment</Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!moveProduct} onOpenChange={(o) => !o && setMoveProduct(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{moveType === "in" ? "Stock In" : "Stock Out"} — {moveProduct?.name}</DialogTitle>
          </DialogHeader>
          <form ref={activeFormRef} className="space-y-4" onSubmit={(e) => { e.preventDefault(); recordMovement.mutate(); }}>
            <div className="space-y-2">
              <Label>Quantity</Label>
              <Input type="number" step="0.01" min="0.01" required value={moveQty} onChange={(e) => setMoveQty(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Note</Label>
              <Input placeholder="Purchase, sale, damage…" value={moveNote} onChange={(e) => setMoveNote(e.target.value)} />
            </div>
            <Button type="submit" className="w-full" disabled={recordMovement.isPending}>
              {recordMovement.isPending ? "Saving…" : "Record Movement"}
            </Button>
            {recordMovement.isError && <p className="text-sm text-destructive">{String(recordMovement.error)}</p>}
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
