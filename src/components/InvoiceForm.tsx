import { Link } from "@tanstack/react-router";
import { InvoiceEntryCells, invoiceColumns, invoiceWidths } from "@/components/InvoiceEntryGrid";
import { InvoiceEntryHeader, InvoiceEntryFooter } from "@/components/InvoiceEntryDetails";
import { InvoicePartyDialog } from "@/components/InvoicePartyDialog";
import { InvoiceProfitPanel } from "@/components/InvoiceProfitPanel";
import { invoiceProfit } from "@/lib/invoice-profit";
import { ProductEditor } from "@/components/ProductEditor";
import { SupplierInvoiceScan } from "@/components/SupplierInvoiceScan";
import { saveInvoiceParty, type InvoiceParty } from "@/lib/invoice-party";
import { emptyEntryDetails } from "@/lib/invoice-entry";
import { exportInvoiceLines, importInvoiceLines } from "@/lib/invoice-transfer";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { fetchAll } from "@/lib/data-transfer";
import { fetchNextInvoiceNumber } from "@/lib/invoice-number";
import { activeOption, moveSelectionIndex, rankedSearch } from "@/lib/search";
import { productInvoiceDefaults } from "@/lib/masters";
import { nextNumericBarcode, purchaseCodeMatches } from "@/lib/invoice-entry";
import { suggestionPosition } from "@/lib/invoice-suggestions";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, RefreshCw, Save, Printer, Plus, FileText, Columns3, Search, Eye, X, Upload, Download, History } from "lucide-react";
import { toast } from "sonner";
import { useSupabase } from "@/lib/supabase";
import { money } from "@/components/SupabaseGate";
import { type Header, type Kind, type Line, postInvoice, updateInvoice, cancelInvoice, totals, allocatedInvoiceLines } from "@/lib/books";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceCommands, useWorkspacePreferences } from "@/lib/workspace-preferences";
import { useOfflineSales } from "@/components/OfflineSalesProvider";
import { OfflineSalesStatus, printLocalReceipt } from "@/components/OfflineSalesStatus";
import { availableProducts, type OfflineReceipt } from "@/lib/offline-sales";

const today = () => new Date().toISOString().slice(0, 10);
const emptyLine = (): Line => ({
  product_id: null, item_name: "", barcode: "", unit: "pcs", quantity: 0, free_qty: 0, rate: 0, discount: 0, gst_rate: 18, profit_pct: 0, sku: "", serial_no: "", mrp: 0, sale_price: 0,
});
const emptyHeader = (kind: Kind): Header => ({
  bill_no: "", bill_date: today(), party_name: "", contact: "", payment_mode: "cash", tax_type: "gst",
  bill_type: kind === "sale" ? "B2CS" : "Cash", salesman: "", ref_no: "", bill_discount: 0, other_exp: 0,
  freight: 0, cash_disc: 0, remarks: "", shipping_address: "", billing_address: "", entry_details: emptyEntryDetails(today()),
});

const cellInput = "h-8 w-full rounded-none border-0 bg-transparent px-2 text-sm focus-visible:ring-1 focus-visible:ring-primary";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </label>
  );
}

export function InvoiceForm({ kind }: { kind: Kind }) {
  const sb = useSupabase();
  const qc = useQueryClient();
  const [h, setH] = useState<Header>(emptyHeader(kind));
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [selected, setSelected] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [lookup, setLookup] = useState("");
  const [loadingBill, setLoadingBill] = useState(false);
  const [matchingBills, setMatchingBills] = useState<any[]>([]);
  const [matchingBillIndex, setMatchingBillIndex] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [partyOpen, setPartyOpen] = useState(false);
  const [productEdit, setProductEdit] = useState<{ row: number; product: any } | null>(null);
  const [productMenu, setProductMenu] = useState<{ row: number; x: number; y: number } | null>(null);
  const isSale = kind === "sale";
  const offline = useOfflineSales();
  const offlineMode = !!offline && !offline.online;
  const lastLocalReceipt = useRef<OfflineReceipt | null>(null);
  const { shortcuts, columnWidths, setColumnWidths, resetColumnWidths } = useWorkspacePreferences();
  const partyRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const widthKey = `invoice-reference-v2-${kind}`;
  const defaultWidths = invoiceWidths(kind);
  const widths = columnWidths[widthKey] ?? defaultWidths;

  const { data: liveProducts = [], error: productError, isPending: productsPending } = useQuery({
    queryKey: ["products"],
    enabled: !offlineMode,
    queryFn: async () => {
      if (!sb) throw new Error("Database connection unavailable");
      const data = await fetchAll(sb, "products"); const error = null;
      if (error) throw error;
      return data as any[];
    },
  });
  const { data: liveParties = [] } = useQuery({
    queryKey: ["customers"],
    enabled: !offlineMode,
    queryFn: async () => sb ? fetchAll(sb, "customers") : [],
  });
  const { data: invoices = [], error: invError } = useQuery({
    queryKey: ["invoices", kind],
    enabled: !offlineMode,
    queryFn: async () => {
      if (!sb) throw new Error("Database connection unavailable");
      const { data, error } = await sb.from("invoices").select("*").eq("kind", kind).order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      return data as any[];
    },
  });

  const { data: nextNo } = useQuery({
    queryKey: ["invoice-next-number", kind],
    enabled: !!sb && !offlineMode,
    queryFn: () => {
      if (!sb) throw new Error("Database connection unavailable");
      return fetchNextInvoiceNumber(sb, kind);
    },
  });
  const products = isSale ? availableProducts(offlineMode ? offline?.snapshot?.products ?? [] : liveProducts, offline?.receipts ?? []) : offlineMode ? offline?.snapshot?.products ?? [] : liveProducts;
  const parties = offlineMode ? offline?.snapshot?.parties ?? [] : liveParties;
  const billNo = h.bill_no || (offlineMode ? "OFF — assigned on save" : nextNo) || "";
  const allocated = useMemo(() => allocatedInvoiceLines(lines, h), [lines, h]);
  const t = useMemo(() => totals(lines, h), [lines, h]);
  const profit = useMemo(() => invoiceProfit(allocated, products, selected), [allocated, products, selected]);
  const set = <K extends keyof Header>(k: K, v: Header[K]) => {
    if (k === "tax_type" && typeof v === "string") {
      setLines(previous => previous.map(l => {
        const product = products.find(p => p.id === l.product_id);
        if (!product) return l;
        const oldDefaults = productInvoiceDefaults(product, kind, h.tax_type);
        const nextDefaults = productInvoiceDefaults(product, kind, v);
        return { ...l, gst_rate: nextDefaults.gst_rate, rate: Math.abs(l.rate - oldDefaults.rate) < 0.000001 ? nextDefaults.rate : l.tax_incl ? l.rate * (1 + l.gst_rate / 100) / (1 + nextDefaults.gst_rate / 100) : l.rate };
      }));
    }
    setH(p => ({ ...p, [k]: v }));
  };
  const num = (v: string) => Number(v) || 0;

  const updateLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => {
      const next = ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l));
      if (i === next.length - 1 && next[i]?.item_name) next.push(emptyLine());
      return next;
    });

  const genBarcode = () => nextNumericBarcode([...products.map((p: any) => p.barcode), ...lines.map(l => l.barcode)]);
  const fillFromProduct = (i: number, p: any, code?: string) =>
    updateLine(i, {
      product_id: p.id, item_name: p.name, barcode: code ?? (isSale ? p.barcode || p.sku || "" : genBarcode()),
      ...productInvoiceDefaults(p, kind, h.tax_type), tax_incl: !!(isSale ? p.sale_tax_incl : p.purchase_tax_incl), unit_factor: 1, main_unit: p.unit, alt_unit: p.alt_unit || "", conv_factor: Number(p.conv_factor || 1), quantity: lines[i]?.quantity || 1,
    });

  const openProductEdit = (row: number) => {
    if (offlineMode) { toast.info("Open Product Masters to edit offline without changing this bill"); return; }
    setProductMenu(null);
    const product = products.find((p: any) => p.id === lines[row]?.product_id);
    if (!product) { toast.info("Select a product in this row first"); return; }
    setSuggest(null); setProductEdit({ row, product });
  };
  const closeProductEdit = async () => {
    const current = productEdit; setProductEdit(null);
    if (!current || !sb) return;
    const { data: fresh } = await sb.from("products").select("*").eq("id", current.product.id).maybeSingle();
    if (!fresh) return;
    const line = lines[current.row];
    if (!line || line.product_id !== fresh.id) return;
    updateLine(current.row, { item_name: fresh.name, ...(isSale ? { barcode: fresh.barcode || fresh.sku || line.barcode } : {}), ...productInvoiceDefaults(fresh, kind, h.tax_type), tax_incl: !!(isSale ? fresh.sale_tax_incl : fresh.purchase_tax_incl), main_unit: fresh.unit, alt_unit: fresh.alt_unit || "", conv_factor: Number(fresh.conv_factor || 1) });
  };

  const findByCode = (code: string) => {
    const c = code.trim().toLowerCase();
    if (!c) return undefined;
    return products.find((x) => !x.deactivated && ((x.barcode && String(x.barcode).toLowerCase() === c) || (x.sku && String(x.sku).toLowerCase() === c)));
  };

  const onBarcode = (i: number, code: string) => {
    const p = findByCode(code);
    if (p) fillFromProduct(i, p, code);
    else updateLine(i, { barcode: code });
  };

  const pickItem = (i: number, name: string) => {
    const byCode = findByCode(name);
    if (byCode) return fillFromProduct(i, byCode, name);
    updateLine(i, { product_id: null, item_name: name });
  };

  type SearchCol = "item" | "sku" | "barcode";
  const [suggest, setSuggest] = useState<({ row: number; col: SearchCol } & ReturnType<typeof suggestionPosition>) | null>(null);
  const suggestionAnchor = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const billMatchesRef = useRef<HTMLDivElement>(null);
  const [hi, setHi] = useState(0);
  const openSuggest = (i: number, el: HTMLElement, col: SearchCol = "item") => {
    suggestionAnchor.current = el;
    setSuggest({ row: i, col, ...suggestionPosition(el.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }) });
    setHi(0);
  };
  const suggestionRow = suggest?.row;
  useEffect(() => {
    if (suggestionRow === undefined) return;
    const reposition = () => {
      const anchor = suggestionAnchor.current;
      if (!anchor) return;
      const position = suggestionPosition(anchor.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
      setSuggest(current => current ? { ...current, ...position } : null);
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => { window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true); };
  }, [suggestionRow]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, suggest?.row, suggest?.col]);
  useEffect(() => {
    billMatchesRef.current?.querySelector<HTMLElement>(`[data-index="${matchingBillIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [matchingBillIndex, matchingBills.length]);
  const activeLine = suggest ? lines[suggest.row] : undefined;
  const query = suggest && activeLine ? String((suggest.col === "item" ? activeLine.item_name : activeLine[suggest.col]) ?? "").toLowerCase().trim() : "";
  const matches = suggest && (suggest.col === "item" || query)
    ? kind === "purchase"
      ? suggest.col === "sku"
        ? purchaseCodeMatches(products.filter((p) => !p.deactivated), query)
        : rankedSearch(products.filter((p) => !p.deactivated), query, (p) => [p.name, p.sku, p.category, p.manufacturer, p.hsn])
      : rankedSearch(products.filter((p) => !p.deactivated), query, (p) => [p.name, p.barcode, p.sku, p.category, p.manufacturer, p.hsn])
    : [];
  const choose = (i: number, p: any) => {
    fillFromProduct(i, p);
    setSuggest(null);
    setTimeout(() => {
      const el = tbodyRef.current?.querySelector<HTMLInputElement>(`input[data-row="${i}"][data-col="qty"]`);
      el?.focus(); el?.select();
    }, 0);
  };
  const onSearchKeyDown = (i: number, col: SearchCol, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggest?.row === i && e.key === "Escape") { e.preventDefault(); setSuggest(null); return; }
    if (suggest?.row === i && matches.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setHi(current => moveSelectionIndex(current, matches.length, e.key));
        return;
      }
      if (e.key === "Enter" && query) {
        const selectedProduct = activeOption(matches, hi) ?? matches[0];
        if (selectedProduct) {
          e.preventDefault(); e.stopPropagation(); choose(i, selectedProduct);
          return;
        }
      }
    }
    if (col !== "item" && e.key === "Enter") {
      const exact = findByCode(e.currentTarget.value);
      if (exact) { e.preventDefault(); e.stopPropagation(); choose(i, exact); }
    }
  };
  const onItemKeyDown = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => onSearchKeyDown(i, "item", e);

  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const onGridKeyDown = (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
    if (e.key !== "Enter") return;
    const target = e.target as HTMLInputElement;
    if (target.tagName !== "INPUT") return;
    e.preventDefault();
    const row = Number(target.dataset['row']);
    if (target.dataset['col'] === "barcode") onBarcode(row, target.value);
    // wait for re-render (new row may be appended) then focus next field
    setTimeout(() => {
      const inputs = Array.from(tbodyRef.current?.querySelectorAll<HTMLInputElement>("input") ?? []);
      const idx = inputs.findIndex((el) => el.dataset['row'] === String(row) && el.dataset['col'] === target.dataset['col']);
      const next = inputs[idx + 1];
      if (next) { next.focus(); next.select(); }
    }, 0);
  };

  const pickParty = (name: string) => {
    const p: any = parties.find((x: any) => (x.party_type ?? "customer") === (isSale ? "customer" : "supplier") && x.name.toLowerCase() === name.toLowerCase());
    setH((prev) => ({ ...prev, party_id: p?.id ?? null, party_name: name, contact: p?.phone || p?.contact_no || "", billing_address: p?.address ?? "" }));
  };

  const selectParty = (party: InvoiceParty) => {
    setH(previous => ({ ...previous, party_id: party.id, party_name: party.name, contact: party.phone || party.contact_no || "", billing_address: party.address || "" }));
    setPartyOpen(false);
  };
  const openParty = () => { setSuggest(null); setPartyOpen(true); };

  const reset = () => { setH(emptyHeader(kind)); setLines([emptyLine()]); setSelected(null); setEditingId(null); setMatchingBills([]); setMatchingBillIndex(0); };

  const loadBill = async (no?: string, invoiceId?: string) => {
    if (offlineMode) { toast.info("Use Local receipts to view and print offline bills. Saved bill editing is online-only."); return; }
    if (!sb) return;
    const q = (no ?? lookup).trim();
    if (!q) { toast.info("Type a bill number"); return; }
    if (loadingBill || save.isPending) return;
    if ((editingId || lines.some((l) => l.item_name.trim())) && !window.confirm("Replace the bill currently on screen? Unsaved changes will be lost.")) return;
    setLoadingBill(true);
    try {
    const search = sb.from("invoices").select("*").eq("kind", kind);
    const found = await (invoiceId ? search.eq("id", invoiceId) : search.ilike("bill_no", q.replace(/[\\%_]/g, "\\$&"))).order("created_at", { ascending: false });
    const { data: inv, error } = !invoiceId && isSale && !found.error && !found.data?.length
      ? await sb.from("invoices").select("*").eq("kind", kind).eq("entry_details->>offline_temp_no", q).order("created_at", { ascending: false })
      : found;
    if (error) throw error;
    if (inv && inv.length > 1) { setMatchingBills(inv); setMatchingBillIndex(0); return; }
    setMatchingBills([]);
    setMatchingBillIndex(0);
    const bill = inv?.[0];
    if (!bill) { toast.error(`Bill ${q} not found`); return; }
    const { data: items, error: itemError } = await sb.from("invoice_items").select("*").eq("invoice_id", bill.id);
    if (itemError) throw itemError;
    const invData = bill;
    const extraDisc = Math.max(0, Number(bill.discount) - (items ?? []).reduce((a: number, i: any) => a + Number(i.discount || 0), 0));
    setH({
      party_id: invData.party_id, bill_no: invData.bill_no, bill_date: invData.bill_date, party_name: invData.party_name ?? "", contact: invData.contact ?? "",
      payment_mode: invData.payment_mode ?? "cash", tax_type: invData.tax_type ?? "gst", bill_type: invData.bill_type ?? "", salesman: invData.salesman ?? "",
      ref_no: invData.ref_no ?? "", bill_discount: Math.round(extraDisc * 100) / 100, other_exp: Number(invData.other_exp) || 0, freight: Number(invData.freight) || 0,
      entry_details: { ...emptyEntryDetails(invData.bill_date), ...(invData.entry_details ?? {}) },
      cash_disc: Number(invData.cash_disc) || 0, remarks: invData.remarks ?? "", shipping_address: invData.shipping_address ?? "", billing_address: invData.billing_address ?? "",
    });
    setLines((items ?? []).map((i: any): Line => {
      const p = products.find((x: any) => x.id === i.product_id);
      return { unit_factor: Number(i.entry_details?.unit_factor || 1), main_unit: i.entry_details?.main_unit ?? p?.unit, alt_unit: i.entry_details?.alt_unit ?? p?.alt_unit, conv_factor: Number(i.entry_details?.conv_factor ?? p?.conv_factor ?? 1), product_id: i.product_id, item_name: i.item_name, barcode: i.entry_details?.barcode ?? p?.barcode ?? "", sku: i.entry_details?.sku ?? p?.sku ?? "", serial_no: i.entry_details?.serial_no ?? "", mrp: Number(i.entry_details?.mrp ?? p?.mrp) || 0, sale_price: Number(i.entry_details?.sale_price ?? p?.unit_price) || 0, unit: i.unit || "pcs", quantity: Number(i.quantity), free_qty: Number(i.free_qty) || 0,
        rate: Number(i.rate), discount: Number(i.discount) || 0, gst_rate: Number(i.gst_rate), profit_pct: Number(i.entry_details?.profit_pct) || 0, tax_incl: !!(i.entry_details?.tax_incl ?? (p ? (isSale ? p.sale_tax_incl : p.purchase_tax_incl) : false)) };
    }).concat([emptyLine()]));
    setEditingId(bill.id); lastSavedId.current = bill.id; lastLocalReceipt.current = null; setLookup(""); setSelected(null); setSuggest(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not load bill"); }
    finally { setLoadingBill(false); }
  };

  const save = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      if (offlineMode || !navigator.onLine) {
        if (editingId) throw new Error("Saved bill editing is online-only");
        if (!offline?.snapshot) throw new Error("Prepare offline workspace while online first");
        const receipt = await offline.queue(h, lines, kind);
        lastLocalReceipt.current = receipt;
        return { id: receipt.id, number: receipt.tempNo, local: true };
      }
      if (!navigator.onLine) throw new Error("Official bill updates are online-only");
      if (!sb) throw new Error("Database connection unavailable");
      if (editingId) {
        if (!confirm(`Update bill ${billNo}? Stock and ledger will be recalculated.`)) throw new Error("Update cancelled");
        const id = await updateInvoice(sb, kind, editingId, { ...h, bill_no: billNo }, lines);
        return { id, number: billNo };
      }
      if (isSale && !editingId) {
        for (const l of lines) {
          const p = products.find((x) => x.id === l.product_id);
          if (p && (l.quantity + l.free_qty) * Number(l.unit_factor || 1) > Number(p.quantity)) throw new Error(`Only ${Number(p.quantity)} ${p.unit} of ${p.name} in stock`);
        }
      }
      const number = h.bill_no.trim() || await fetchNextInvoiceNumber(sb, kind);
      // Freeze the number before requesting a save: an uncertain retry must use identical data.
      setH(previous => ({ ...previous, bill_no: number }));
      const id = await postInvoice(sb, kind, { ...h, bill_no: number }, lines);
      return { id, number };
    },
    onSuccess: ({ id, number, local }: { id: string; number: string; local?: boolean }) => {
      if (local) {
        lastSavedId.current = null;
        toast.success(`Receipt ${number} saved on this desktop — awaiting sync`, { action: { label: "Print A4", onClick: () => { if (lastLocalReceipt.current) void printLocalReceipt(lastLocalReceipt.current); } } });
        reset(); return;
      }
      lastLocalReceipt.current = null;
      lastSavedId.current = id;
      toast.success(`${isSale ? "Sales" : "Purchase"} invoice ${number} ${editingId ? "updated" : "saved"} — stock and ledger updated`, {
        action: { label: "Print A4", onClick: () => window.open(`/admin/invoice/${id}?print=1`, "_blank") },
      });
      void qc.invalidateQueries();
      if (!editingId) reset();
    },
    onError: (e: any) => toast.error(e.message ?? "Could not save"),
  });

  const lastSavedId = useRef<string | null>(null);
  const cancelBill = useMutation({
    mutationFn: async () => {
      if (offlineMode) throw new Error("Cancellation of saved bills is online-only");
      if (!sb || !editingId) throw new Error("Open a saved bill first");
      if (!confirm(`Cancel bill ${billNo}? It will be removed and stock and ledger reversed. This cannot be undone.`)) return false;
      await cancelInvoice(sb, editingId); return true;
    },
    onSuccess: (done) => { if (!done) return; toast.success(`Bill ${billNo} cancelled — stock and ledger reversed`); lastSavedId.current = null; void qc.invalidateQueries(); reset(); },
    onError: (e: any) => toast.error(e.message ?? "Could not cancel bill"),
  });
  const printInvoice = () => {
    if (lastLocalReceipt.current) { const current = offline?.receipts.find(r => r.id === lastLocalReceipt.current?.id) ?? lastLocalReceipt.current; void printLocalReceipt(current); return; }
    if (!lastSavedId.current) { toast.info("Save the bill first, then print it on A4"); return; }
    window.open(`/admin/invoice/${lastSavedId.current}?print=1`, "_blank");
  };
  const addRow = () => setLines((ls) => [...ls, emptyLine()]);
  const removeSelected = () => {
    if (selected === null) return;
    setLines((ls) => ls.length > 1 ? ls.filter((_, i) => i !== selected) : [emptyLine()]);
    setSelected(null);
  };
  const focusProduct = () => {
    const row = selected ?? 0;
    const input = tbodyRef.current?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="item"]`);
    input?.focus(); input?.select();
  };
  useWorkspaceCommands({ save: () => { if (!partyOpen && !productEdit) save.mutate(); }, addRow: () => { if (!partyOpen && !productEdit) addRow(); }, removeRow: () => { if (!partyOpen && !productEdit) removeSelected(); }, print: () => { if (!partyOpen && !productEdit) printInvoice(); }, refresh: () => { if (!partyOpen && !productEdit) reset(); }, focusProduct: () => { if (!partyOpen && !productEdit) focusProduct(); }, focusParty: openParty });

  const startResize = (index: number, event: React.PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widths[index] ?? defaultWidths[index] ?? 80;
    const onMove = (move: PointerEvent) => {
      const next = [...widths];
      next[index] = Math.max(index === 2 ? 150 : 54, startWidth + move.clientX - startX);
      setColumnWidths(widthKey, next);
    };
    const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (invError && !offlineMode) {
    return (
      <div className="max-w-lg rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm">
        <p className="font-semibold text-foreground">Invoice tables not found</p>
        <p className="mt-2 text-muted-foreground">Open the Setup page, copy the script and run it again in your Supabase SQL editor. It's safe to re-run.</p>
      </div>
    );
  }

  const cols = invoiceColumns(kind);
  const mrpValue = lines.reduce((sum, l) => sum + (l.mrp ?? 0) * l.quantity, 0);
  return (
    <div className="entry-workspace invoice-entry-window">
      <OfflineSalesStatus />
      <div className="invoice-entry-title grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-primary"/><h1 className="truncate text-sm font-semibold">{isSale ? "Retail Invoice" : "Purchase Invoice"}</h1></div>
        <div className="flex shrink-0 items-center gap-1">
          {<><Input aria-label="Open bill number" aria-expanded={matchingBills.length > 0} className="invoice-lookup" placeholder="Bill number" value={lookup} onChange={e => { setLookup(e.target.value); setMatchingBills([]); setMatchingBillIndex(0); }} onKeyDown={e => {
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && matchingBills.length > 0) {
              e.preventDefault();
              setMatchingBillIndex(current => moveSelectionIndex(current, matchingBills.length, e.key));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const selectedBill = activeOption(matchingBills, matchingBillIndex);
              void loadBill(selectedBill?.bill_no, selectedBill?.id);
            }
          }}/><Button size="sm" variant="secondary" disabled={loadingBill || save.isPending} onClick={() => void loadBill()}><Search className="h-3 w-3"/>Open</Button></>}
          {editingId && <><Button size="sm" variant="outline" onClick={() => window.open(`/admin/invoice/${editingId}`, "_blank")}><Eye className="h-3 w-3"/>Preview</Button><Button size="sm" variant="ghost" onClick={reset}>New bill</Button></>}
          <Button size="sm" variant="ghost" title="Recent invoices" aria-label="Recent invoices" onClick={() => setHistoryOpen(true)}><History className="h-4 w-4"/></Button>
        </div>
      </div>

      {matchingBills.length > 0 && <div ref={billMatchesRef} className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm"><thead><tr className="border-b border-border text-left"><th className="p-3">Bill No</th><th>Date</th><th>Customer</th><th>Total</th><th /></tr></thead>
          <tbody>{matchingBills.map((bill, index) => <tr key={bill.id} data-index={index} className={`border-b border-border ${index === matchingBillIndex ? "bg-accent/60" : ""}`}><td className="p-3">{bill.bill_no}</td><td>{bill.bill_date}</td><td>{bill.party_name || "Walk-in"}</td><td>{money(bill.net_total)}</td><td className="p-2"><Button variant="outline" size="sm" disabled={loadingBill} onMouseEnter={() => setMatchingBillIndex(index)} onClick={() => void loadBill(bill.bill_no, bill.id)}>Open</Button></td></tr>)}</tbody>
        </table>
      </div>}

      <div className="invoice-entry-frame overflow-hidden border border-border bg-card">
        <InvoiceEntryHeader kind={kind} header={h} set={set} pickParty={pickParty} partyRef={partyRef} openParty={openParty} parties={parties.filter(p => (p.party_type ?? "customer") === (isSale ? "customer" : "supplier"))} billNo={billNo} />

        <div className="invoice-entry-body grid">
          {/* Items grid */}
          <div className="invoice-entry-left min-w-0 border-r border-border">
            <div className="invoice-items-scroll overflow-auto">
              <table className="invoice-grid w-full table-fixed text-sm" style={{ minWidth: columnWidths[widthKey] ? widths.reduce((sum, width) => sum + width, 0) : 1000 }}>
                <colgroup>{widths.map((width, index) => <col key={index} style={{ width: columnWidths[widthKey] ? width : `${width / widths.reduce((sum, value) => sum + value, 0) * 100}%` }} />)}</colgroup>
                <thead className="bg-primary text-primary-foreground">
                  <tr>{cols.map((c, index) => <th key={c} className="relative px-2 py-2 text-left font-medium"><span className="block truncate">{c}</span><span role="separator" aria-orientation="vertical" aria-label={`Resize ${c} column`} onPointerDown={(event) => startResize(index, event)} className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none border-r border-primary-foreground/25 hover:bg-primary-foreground/15" /></th>)}</tr>
                </thead>
                <tbody ref={tbodyRef} onKeyDown={onGridKeyDown}>
                  {lines.map((l, i) => {
                    return (
                      <tr key={i} onFocus={() => setSelected(i)} onClick={() => setSelected(i)} onDoubleClick={() => { if (l.product_id) openProductEdit(i); }} onContextMenu={e => { if (!l.product_id) return; e.preventDefault(); setSelected(i); setProductMenu({ row: i, x: e.clientX, y: e.clientY }); }} className={`border-b border-border ${selected === i ? "bg-primary/10" : ""}`}>
                        <InvoiceEntryCells kind={kind} line={l} row={i} taxType={h.tax_type} calculated={allocated[i]} update={patch => updateLine(i, patch)} barcode={value => onBarcode(i, value)} search={{ open: (col, el) => openSuggest(i, el, col), keyDown: (col, e) => onSearchKeyDown(i, col, e), close: () => setSuggest(s => s?.row === i && s.col !== "item" ? null : s) }} item={
                          <Input aria-label={`Item Name row ${i + 1}`} className={cellInput} data-row={i} data-col="item" autoComplete="off" placeholder="Search item…" value={l.item_name}
                            onFocus={e => openSuggest(i, e.currentTarget)}
                            onChange={e => { pickItem(i, e.target.value); openSuggest(i, e.currentTarget); }}
                            onBlur={() => setTimeout(() => setSuggest(s => s?.row === i && s.col === "item" ? null : s), 150)}
                            onKeyDown={e => onItemKeyDown(i, e)} />
                        } />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="product-list-unused">{products.map((p) => <option key={p.id} value={p.name}>{`Stock ${Number(p.quantity)} · ₹${p.unit_price}`}</option>)}</datalist>
            </div>
            <div className="invoice-grid-toolbar grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-t border-border px-2">
              <Button size="sm" variant="ghost" title={`Add row · ${shortcuts.addRow}`} onClick={addRow}><Plus className="mr-1 h-4 w-4" />Add row</Button>
              
              <span className="ml-auto text-sm text-muted-foreground">Total Qty</span>
              <span className="rounded bg-primary px-3 py-0.5 text-sm font-semibold text-primary-foreground">{t.total_qty}</span>
            </div>

            <InvoiceEntryFooter kind={kind} header={h} set={set} />
          </div>

          {/* Bill details */}
          <div className="invoice-bill-panel flex min-h-0 flex-col">
            <Tabs defaultValue="details" className="flex h-full flex-col gap-0">
              <TabsList className={`grid h-10 w-full rounded-none ${isSale ? "grid-cols-3" : "grid-cols-2"}`}><TabsTrigger value="details">Bill Details</TabsTrigger>{isSale && <TabsTrigger value="misc">Misc</TabsTrigger>}<TabsTrigger value="settings">Settings</TabsTrigger></TabsList>
              <TabsContent value="details" className="invoice-bill-fields space-y-2 p-3 text-xs">
                {([["Gross Total", t.gross], ["Taxable", t.taxable], ["Total Tax", t.total_tax], ...(isSale ? [["MRP Value", mrpValue]] : []), ["CGST Amt", t.cgst], ["SGST Amt", t.sgst], ["IGST Amt", t.igst]] as Array<[string, number]>).map(([label,value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2"><span>{label}</span><Input aria-label={label} readOnly className="h-8 text-right text-xs" value={value.toFixed(2)}/></div>)}
                {([["Discount", "bill_discount"], ["Oth.Exp", "other_exp"], ["Freight", "freight"], ["Cash Disc", "cash_disc"]] as const).map(([label,key]) => <label key={key} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2"><span>{label}</span><Input aria-label={label} className="h-8 text-right text-xs" type="number" min={0} value={h[key] || ""} onChange={e => set(key, num(e.target.value))}/></label>)}
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2"><span>Round Off</span><Input aria-label="Round Off" readOnly className="h-8 text-right text-xs" value={t.round_off.toFixed(2)}/></div>
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2"><span>Total Value</span><Input aria-label="Total Value" readOnly className="h-8 text-right text-xs" value={t.total_value.toFixed(2)}/></div>
              </TabsContent>
              {isSale && <TabsContent value="misc" className="min-h-0 overflow-y-auto space-y-3 p-3 text-xs"><InvoiceProfitPanel product={profit.product} bill={profit.bill}/><Field label="Ref No"><Input value={h.ref_no} onChange={e => set("ref_no", e.target.value)}/></Field><Field label="Total Value"><Input readOnly value={t.total_value.toFixed(2)}/></Field><Field label="Total Discount"><Input readOnly value={t.discount.toFixed(2)}/></Field></TabsContent>}
              <TabsContent value="settings" className="space-y-3 p-3"><Button variant="outline" onClick={() => resetColumnWidths(widthKey)}><Columns3 className="h-4 w-4"/>Reset columns</Button><p className="text-xs text-muted-foreground">Round Off: AUTO</p></TabsContent>
              <div className="invoice-bill-amount mt-auto bg-primary px-4 py-4 text-right font-display text-3xl font-bold tabular-nums text-primary-foreground">{money(t.net_total)}</div>
            </Tabs>
          </div>
        </div>

        {/* Actions */}
        <div className="invoice-entry-actions grid grid-cols-2 gap-2 border-t border-border bg-muted/40 p-3 sm:flex sm:justify-end">
          <input ref={importRef} type="file" className="hidden" accept=".xlsx,.xls,.csv" onChange={async e => {
            const file = e.target.files?.[0]; if (!file) return;
            try { const imported = await importInvoiceLines(file); const resolved = imported.map(l => { const product = products.find(p => (l.sku && p.sku === l.sku) || (l.barcode && p.barcode === l.barcode)); return { ...l, product_id: product?.id ?? null }; });
              if (lines.some(l => l.item_name.trim()) && !confirm("Replace current invoice items with this sheet?")) return;
              setLines([...resolved, emptyLine()]); toast.success(`${resolved.length} items imported`);
            } catch (error) { toast.error(error instanceof Error ? error.message : "Import failed"); } finally { e.target.value = ""; }
          }}/>
          {!isSale && <SupplierInvoiceScan products={products as any} onApply={(rows, meta) => {
            const taken = [...products.map((p: any) => p.barcode), ...lines.map(l => l.barcode)];
            const built: Line[] = rows.map(r => {
              const p: any = r.product_id ? products.find((x: any) => x.id === r.product_id) : null;
              const barcode = p ? nextNumericBarcode(taken) : ""; if (barcode) taken.push(barcode);
              const base: Line = p ? { ...emptyLine(), product_id: p.id, item_name: p.name, barcode, ...productInvoiceDefaults(p, kind, h.tax_type), tax_incl: !!p.purchase_tax_incl, unit_factor: 1, main_unit: p.unit, alt_unit: p.alt_unit || "", conv_factor: Number(p.conv_factor || 1) } : { ...emptyLine(), item_name: r.name };
              return { ...base, quantity: Number(r.quantity) || 0, rate: Number(r.rate) || 0, ...(r.gst_rate != null && h.tax_type !== "none" ? { gst_rate: Number(r.gst_rate) } : {}), ...(r.mrp != null ? { mrp: Number(r.mrp) } : {}) };
            });
            const keep = lines.filter(l => l.item_name.trim());
            setLines([...keep, ...built, emptyLine()]);
            if (meta.bill_no && !h.ref_no) set("ref_no", meta.bill_no);
            if (meta.supplier && !h.party_name) set("party_name", meta.supplier);
            toast.success(`${built.length} items added to the draft — review and Save`);
          }} />}
          <Button variant="outline" className="sm:mr-auto" onClick={() => isSale ? exportInvoiceLines(lines, billNo) : importRef.current?.click()}>{isSale ? <Download className="h-4 w-4"/> : <Upload className="h-4 w-4"/>}{isSale ? "Export" : "Import"}</Button>
          <Button variant="outline" title={`Remove row · ${shortcuts.removeRow}`} disabled={selected === null} onClick={removeSelected}><Trash2 className="h-4 w-4"/>Remove</Button>
          <Button variant="outline" title={`Refresh · ${shortcuts.refresh}`} onClick={() => { if (!lines.some(l => l.item_name.trim()) || confirm("Clear the invoice? Unsaved changes will be lost.")) reset(); }}><RefreshCw className="h-4 w-4"/>Refresh</Button>
          <Button title={`Save · ${shortcuts.save}`} onClick={() => save.mutate()} disabled={save.isPending}><Save className="h-4 w-4"/>{save.isPending ? "Saving…" : editingId ? "Update" : "Save"}</Button>
          {editingId && <Button variant="destructive" disabled={cancelBill.isPending} onClick={() => cancelBill.mutate()}><X className="h-4 w-4"/>{cancelBill.isPending ? "Cancelling…" : "Cancel Bill"}</Button>}
          <Button variant="outline" title={`Print · ${shortcuts.print}`} onClick={printInvoice}><Printer className="h-4 w-4"/>{isSale ? "Print" : "Print Bill"}</Button>
          {!isSale && <Button variant="outline" onClick={() => {
            const labels = lines.filter(l => l.barcode.trim() && l.item_name.trim() && (l.quantity + l.free_qty) > 0)
              .map(l => ({ barcode: l.barcode.trim(), name: l.item_name, mrp: Number(l.mrp) || 0, price: Number(l.sale_price) || 0, copies: Number(l.quantity) + Number(l.free_qty) }));
            if (!labels.length) { toast.info("Add items with a barcode and quantity first"); return; }
            localStorage.setItem("barcode-print-labels", JSON.stringify(labels));
            window.open("/admin/barcodes", "_blank");
          }}><Printer className="h-4 w-4"/>Print Barcode</Button>}
          <Button variant="outline" asChild><Link to="/admin" onClick={e => { if (lines.some(l => l.item_name.trim()) && !confirm("Close the invoice? Unsaved changes will be lost.")) e.preventDefault(); }}><X className="h-4 w-4"/>Close</Link></Button>
        </div>
      </div>

      {suggest && createPortal(
        <div className="fixed z-50 flex flex-col overflow-hidden rounded-md border border-primary bg-popover text-popover-foreground shadow-xl"
          style={{ top: suggest.top, left: suggest.left, width: suggest.width, maxHeight: suggest.maxHeight }}>
          <div className="grid grid-cols-[90px_110px_1fr_80px_64px] bg-primary text-xs font-semibold text-primary-foreground">
            <span className="px-2 py-1.5">Barcode</span><span className="px-2 py-1.5">Item code</span><span className="px-2 py-1.5">Product name</span><span className="px-2 py-1.5 text-right">{isSale ? "Rate" : "Unit Price"}</span><span className="px-2 py-1.5 text-right">MRP</span>
          </div>
          <div ref={listRef} role="listbox" aria-label="Product search results" className="min-h-0 flex-1 overflow-y-auto">
            {matches.length === 0 && <p role="status" className="px-3 py-2 text-sm text-muted-foreground">{productError ? "Products could not load. Check the connection and retry." : productsPending && !offlineMode ? "Loading products…" : "No matching active products"}</p>}
            {matches.map((p, idx) => (
              <button key={p.id} data-index={idx} role="option" aria-selected={idx === hi} type="button" onPointerDown={e => e.preventDefault()} onMouseEnter={() => setHi(idx)} onClick={() => choose(suggest.row, p)}
                className={`grid w-full grid-cols-[90px_110px_1fr_80px_64px] border-b border-border text-left text-xs ${idx === hi ? "bg-accent font-semibold text-accent-foreground" : "hover:bg-muted"}`}>
                <span className="truncate px-2 py-1.5">{p.barcode || "—"}</span>
                <span className="truncate px-2 py-1.5">{p.sku || "—"}</span>
                <span className="truncate px-2 py-1.5">{p.name}</span>
                <span className="px-2 py-1.5 text-right tabular-nums">{Number(isSale ? p.unit_price : p.cost_price || p.unit_price) || 0}</span>
                <span className="px-2 py-1.5 text-right tabular-nums">{Number(p.mrp) || 0}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between bg-primary px-3 py-1.5 text-xs text-primary-foreground">
            <span>↑ ↓ select · Enter add · Esc close</span>
            <span className="font-bold tracking-wide">STOCK : {matches[hi] ? `${Number(matches[hi].quantity || 0).toFixed(2)} ${matches[hi].unit ?? ""}` : "—"}</span>
          </div>
        </div>, document.body
      )}

      {productMenu && createPortal(<div className="fixed inset-0 z-50" onClick={() => setProductMenu(null)} onContextMenu={e => { e.preventDefault(); setProductMenu(null); }}>
        <div role="menu" className="absolute min-w-40 rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md" style={{ left: productMenu.x, top: productMenu.y }} onClick={e => e.stopPropagation()}>
          <button type="button" role="menuitem" autoFocus className="w-full rounded-sm px-3 py-1.5 text-left hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:outline-none" onClick={() => openProductEdit(productMenu.row)}>Edit product</button>
        </div>
      </div>, document.body)}
      <Dialog open={!!productEdit} onOpenChange={open => { if (!open) void closeProductEdit(); }}><DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-4xl"><DialogTitle>Edit product</DialogTitle>
        {productEdit && <ProductEditor product={productEdit.product} onClose={() => void closeProductEdit()} />}
      </DialogContent></Dialog>
      <InvoicePartyDialog open={partyOpen} onOpenChange={setPartyOpen} kind={kind} parties={parties} initialName={h.party_name} onSelect={selectParty} onSave={async draft => {
        if (offlineMode) {
          if (!offline?.snapshot) throw new Error("Prepare offline workspace online first");
          const { partyPayload } = await import("@/lib/invoice-party");
          const data = { ...partyPayload(kind, draft, offline.snapshot.company.id), opening_balance: 0 };
          const { company_id: _company, ...fields } = data;
          const change = await offline.queueMaster("customers", fields, null);
          selectParty({ ...data, id: change.recordId });
          toast.success(`${isSale ? "Customer" : "Supplier"} saved on this desktop — awaiting sync`);
          return;
        }
        if (!sb) throw new Error("Database connection unavailable");
        const party = await saveInvoiceParty(sb, kind, draft);
        qc.setQueryData<any[]>(["customers"], previous => [...(previous ?? []).filter(p => p.id !== party.id), party]);
        selectParty(party);
        void qc.invalidateQueries({ queryKey: ["customers"] });
        void qc.invalidateQueries({ queryKey: ["masters"] });
        toast.success(`${isSale ? "Customer" : "Supplier"} saved`);
      }}/>
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}><DialogContent className="max-h-[80dvh] overflow-auto sm:max-w-4xl"><DialogTitle>Recent {isSale ? "sales" : "purchase"} invoices</DialogTitle>
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card/90 shadow-sm">
        <div className="border-b border-border px-4 py-3 font-semibold text-foreground">Recent {isSale ? "sales" : "purchase"} invoices</div>
        {invoices.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No invoices yet.</p>
        ) : (
          <table className="w-full min-w-[680px] text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="px-4 py-2">Bill No</th><th>Date</th><th>{isSale ? "Party" : "Supplier"}</th><th>Mode</th><th className="text-right">Tax</th><th className="px-4 text-right">Net Total</th></tr></thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id} className="border-t border-border">
                  <td className="px-4 py-2 font-mono">{<Button variant="link" className="h-auto p-0" disabled={loadingBill || save.isPending} onClick={() => { setHistoryOpen(false); void loadBill(inv.bill_no, inv.id); }}>{inv.bill_no}</Button>}</td><td>{inv.bill_date}</td><td>{inv.party_name || "Walk-in"}</td>
                  <td className="capitalize">{inv.payment_mode}</td><td className="text-right">{money(inv.total_tax)}</td>
                  <td className="px-4 text-right font-semibold">{money(inv.net_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      </DialogContent></Dialog>
    </div>
  );
}
