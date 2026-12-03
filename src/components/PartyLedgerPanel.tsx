import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { CalendarIcon, Check, ChevronsUpDown, Download, Printer, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { useSupabase } from "@/lib/supabase";
import { fetchSearchRecords } from "@/lib/search-data";
import { matchesSearch } from "@/lib/search";
import { partyLedger, drCr } from "@/lib/party-ledger";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type LedgerFilter = { party: string; from: string; to: string };
const localToday = () => format(new Date(), "yyyy-MM-dd");
const amount = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const displayDate = (s: string) => s ? format(parseISO(s), "dd-MMM-yyyy") : "All dates";

function LedgerDate({ label, value, onChange, clearable = false }: { label: string; value: string; onChange: (v: string) => void; clearable?: boolean }) {
  const [open, setOpen] = useState(false);
  return <div className="space-y-1">
    <span className="block text-xs text-muted-foreground">{label}</span>
    <div className="flex gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><Button aria-label={label} type="button" variant="outline" className="justify-start"><CalendarIcon className="size-4" />{displayDate(value)}</Button></PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0 pointer-events-auto">
          <Calendar mode="single" selected={value ? parseISO(value) : undefined} defaultMonth={value ? parseISO(value) : new Date()} captionLayout="dropdown" startMonth={new Date(1900, 0)} endMonth={new Date(2100, 11)} onSelect={d => { if (d) { onChange(format(d, "yyyy-MM-dd")); setOpen(false); } }} className="pointer-events-auto" />
        </PopoverContent>
      </Popover>
      {clearable && value && <Button aria-label="Clear from date" title="All earlier dates" type="button" variant="ghost" size="icon" onClick={() => onChange("")}><X className="size-4" /></Button>}
    </div>
  </div>;
}

/** Shared report UI; the applied filter belongs to its hosting route's URL. */
export function PartyLedgerView({ parties, invoices, payments, returns, filter, onApply, loading = false, error = false, onRefresh }: {
  parties: any[]; invoices: any[]; payments: any[]; returns: any[]; filter: LedgerFilter;
  onApply: (f: LedgerFilter) => void; loading?: boolean; error?: boolean; onRefresh: () => void;
}) {
  const [draft, setDraft] = useState<LedgerFilter>({ ...filter, to: filter.to || localToday() });
  const [side, setSide] = useState("all");
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const [validation, setValidation] = useState("");
  const reportRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setDraft({ ...filter, to: filter.to || localToday() }); setValidation(""); }, [filter.party, filter.from, filter.to]);
  const selected = parties.find(p => p.id === filter.party);
  const chosen = parties.find(p => p.id === draft.party);
  const statement = selected ? partyLedger(selected, { invoices, payments, returns }, filter.from, filter.to || localToday()) : null;
  const options = parties.filter(p => (side === "all" || (p.party_type ?? "customer") === side) && matchesSearch(query, p.name, p.code, p.phone));
  const ready = !!statement && !loading && !error;
  const csv = () => {
    if (!statement || !selected) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Ledger", selected.name], ["From", filter.from || "All dates", "To", filter.to || localToday()],
      ["No", "Date", "Particulars", "Invoice type", "Invoice no", "Narration", "Debit", "Credit", "Balance"],
      ["", filter.from, "Opening balance", "", "", "", "", "", drCr(statement.opening)],
      ...statement.rows.map(r => [r.no, r.date, r.particulars, r.type, r.ref, r.narration, r.debit.toFixed(2), r.credit.toFixed(2), drCr(r.balance)]),
      ["", "", "Total / Closing balance", "", "", "", statement.debit.toFixed(2), statement.credit.toFixed(2), drCr(statement.closing)],
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map(r => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `ledger-${String(selected.name).replace(/[^a-z0-9_-]/gi, "_")}-${filter.to || localToday()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const print = () => {
    if (!reportRef.current || !ready) return;
    const win = window.open("", "_blank");
    if (!win) { toast.error("Allow pop-ups to print this ledger."); return; }
    win.document.open();
    win.document.write('<!doctype html><html><head><title>Party Ledger — Bestonconnect</title></head><body class="party-ledger-print"></body></html>');
    win.document.close();
    document.querySelectorAll('style, link[rel="stylesheet"]').forEach(node => win.document.head.appendChild(node.cloneNode(true)));
    win.document.body.appendChild(reportRef.current.cloneNode(true));
    win.document.fonts.ready.then(() => { setTimeout(() => { win.focus(); win.print(); }, 300); });
  };
  return <section className="min-w-0 space-y-4">
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => {
      e.preventDefault();
      if (!draft.party) { setValidation("Select a customer or supplier."); return; }
      if (!draft.to || (draft.from && draft.from > draft.to)) { setValidation("From date must be on or before To date."); return; }
      setValidation(""); onApply(draft);
    }}>
      <div className="space-y-1"><span className="block text-xs text-muted-foreground">Type</span><Select value={side} onValueChange={setSide}><SelectTrigger aria-label="Party type" className="w-36"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All parties</SelectItem><SelectItem value="customer">Customers</SelectItem><SelectItem value="supplier">Suppliers</SelectItem></SelectContent></Select></div>
      <div className="min-w-0 w-full space-y-1 sm:w-72"><span className="block text-xs text-muted-foreground">Customer / Supplier</span>
        <Popover open={picker} onOpenChange={setPicker}><PopoverTrigger asChild><Button type="button" role="combobox" aria-label="Customer or supplier" aria-expanded={picker} variant="outline" className="w-full justify-between"><span className="truncate">{chosen?.name || "Select party"}</span><ChevronsUpDown className="size-4 shrink-0" /></Button></PopoverTrigger>
          <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] p-0 pointer-events-auto"><Command shouldFilter={false}><CommandInput placeholder="Search name, code or phone" value={query} onValueChange={setQuery} /><CommandList><CommandEmpty>No matching parties.</CommandEmpty>{options.map(p => <CommandItem key={p.id} value={p.id} onSelect={() => { setDraft(f => ({ ...f, party: p.id })); setPicker(false); setQuery(""); }}><Check className={`size-4 ${p.id === draft.party ? "opacity-100" : "opacity-0"}`} /><span className="min-w-0 flex-1 break-words">{p.name}</span><span className="text-xs text-muted-foreground">{p.party_type === "supplier" ? "Supplier" : "Customer"}</span></CommandItem>)}</CommandList></Command></PopoverContent>
        </Popover>
      </div>
      <LedgerDate label="From date" value={draft.from} clearable onChange={v => setDraft(f => ({ ...f, from: v }))} />
      <LedgerDate label="To date" value={draft.to} onChange={v => setDraft(f => ({ ...f, to: v }))} />
      <Button type="submit" disabled={loading}><Check className="size-4" />Apply</Button>
      <Button type="button" variant="outline" size="icon" aria-label="Refresh ledger" title="Refresh ledger" onClick={onRefresh} disabled={loading}><RefreshCw className="size-4" /></Button>
      <div className="ml-auto flex gap-2"><Button type="button" variant="outline" size="icon" aria-label="Export ledger" title="Export CSV" disabled={!ready} onClick={csv}><Download className="size-4" /></Button><Button type="button" variant="outline" size="icon" aria-label="Print ledger" title="Print ledger" disabled={!ready} onClick={print}><Printer className="size-4" /></Button></div>
    </form>
    {validation && <p role="alert" className="text-sm text-destructive">{validation}</p>}
    {error ? <p role="alert" className="text-sm text-destructive">Ledger could not be loaded. Refresh to try again; no records have been changed.</p> : loading ? <p className="text-sm text-muted-foreground">Loading ledger…</p> : !statement ? <p className="py-8 text-center text-sm text-muted-foreground">Select a customer or supplier.</p> : <div ref={reportRef} className="party-ledger-report min-w-0">
      <header className="space-y-1 border-b border-border pb-3"><h2 className="font-display text-lg font-semibold">Ledger Report</h2><p className="font-medium break-words">{selected?.name} <span className="text-xs text-muted-foreground">· {selected?.party_type === "supplier" ? "Supplier" : "Customer"}</span></p><p className="text-xs text-muted-foreground">{displayDate(filter.from)} to {displayDate(filter.to || localToday())} · INR</p></header>
      <div className="ledger-scroll max-h-[65vh] overflow-auto">
        <table className="w-full min-w-[1050px] border-collapse text-xs tabular-nums">
          <thead className="sticky top-0 bg-primary text-primary-foreground"><tr>{["No", "Invoice Date", "Particulars", "Invoice Type", "Invoice No", "Narration", "Debit Amount", "Credit Amount", "Balance Amount"].map((h, i) => <th key={h} className={`px-3 py-2 whitespace-nowrap font-medium ${i >= 6 ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>
            <tr className="bg-muted font-medium"><td colSpan={6} className="px-3 py-2">Opening balance</td><td /><td /><td className="px-3 text-right whitespace-nowrap">{drCr(statement.opening)}</td></tr>
            {statement.rows.map(r => <tr key={r.no} className="border-b border-border even:bg-muted/40"><td className="px-3 py-2">{r.no}</td><td className="px-3 whitespace-nowrap">{displayDate(r.date)}</td><td className="px-3">{r.particulars}</td><td className="px-3 whitespace-nowrap">{r.type}</td><td className="px-3">{r.ref || "—"}</td><td className="px-3 max-w-64 break-words">{r.narration || "—"}</td><td className="px-3 text-right">{amount(r.debit)}</td><td className="px-3 text-right">{amount(r.credit)}</td><td className="px-3 text-right whitespace-nowrap">{drCr(r.balance)}</td></tr>)}
            {!statement.rows.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">No transactions in this period.</td></tr>}
          </tbody>
          <tfoot className="sticky bottom-0 bg-secondary text-secondary-foreground font-semibold"><tr><td colSpan={6} className="px-3 py-3">Total / Closing balance</td><td className="px-3 text-right">{amount(statement.debit)}</td><td className="px-3 text-right">{amount(statement.credit)}</td><td className="px-3 text-right whitespace-nowrap">{drCr(statement.closing)}</td></tr></tfoot>
        </table>
      </div>
    </div>}
  </section>;
}

export function PartyLedgerPanel({ filter, onApply }: { filter: LedgerFilter; onApply: (f: LedgerFilter) => void }) {
  const sb = useSupabase();
  const query = useQuery({ queryKey: ["party-ledger-records"], enabled: !!sb, queryFn: async () => {
    if (!sb) throw new Error("Connection unavailable");
    const [parties, invoices, payments, returns] = await Promise.all([
      fetchSearchRecords(sb, "customers", "name"), fetchSearchRecords(sb, "invoices", "bill_date"),
      fetchSearchRecords(sb, "payments", "pay_date"), fetchSearchRecords(sb, "sales_returns", "return_date"),
    ]);
    return { parties, invoices, payments, returns };
  } });
  return <PartyLedgerView parties={query.data?.parties ?? []} invoices={query.data?.invoices ?? []} payments={query.data?.payments ?? []} returns={query.data?.returns ?? []} filter={filter} onApply={onApply} loading={query.isFetching || !sb} error={query.isError} onRefresh={() => { void query.refetch(); }} />;
}