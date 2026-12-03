/** Customer/supplier ledger statement with opening balance and running balance. */
export type LedgerRow = { no: number; date: string; particulars: string; type: string; ref: string; narration: string; debit: number; credit: number; balance: number };
export type PartyLedger = { opening: number; rows: LedgerRow[]; debit: number; credit: number; closing: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Balance is debit-positive: customers owe you when positive (Dr), you owe suppliers when negative (Cr). */
export const drCr = (n: number) => `${Math.abs(n).toFixed(2)} ${n < 0 ? "Cr" : "Dr"}`;
export const ledgerSearch = (party = "") => ({ view: "party", party, from: "", to: "" });

export function partyLedger(party: any, data: { invoices: any[]; payments: any[]; returns: any[] }, from: string, to: string): PartyLedger {
  const supplier = party.party_type === "supplier";
  const name = String(party.name ?? "").trim().toLowerCase();
  const mine = (x: any) => (!party.company_id || x.company_id === party.company_id) &&
    (x.party_id === party.id || (!x.party_id && !!name && String(x.party_name ?? "").trim().toLowerCase() === name));
  type E = Omit<LedgerRow, "no" | "balance"> & { order: string };
  const entries: E[] = [];
  for (const i of data.invoices) {
    if (!mine(i) || i.kind !== (supplier ? "purchase" : "sale")) continue;
    const amt = Number(i.net_total) || 0;
    const credit = i.payment_mode === "credit";
    const type = supplier ? "Purchase" : "Sale";
    const base = { date: String(i.bill_date), type, ref: i.bill_no ?? "", narration: i.notes ?? "", order: `${i.created_at ?? ""}:invoice:${i.id ?? i.bill_no ?? ""}` };
    if (supplier) entries.push({ ...base, particulars: "By Purchase", debit: 0, credit: amt });
    else entries.push({ ...base, particulars: "To Sales", debit: amt, credit: 0 });
    if (!credit) entries.push({ ...base, particulars: supplier ? `To ${i.payment_mode || "Cash"} paid` : `By ${i.payment_mode || "Cash"} received`, debit: supplier ? amt : 0, credit: supplier ? 0 : amt });
  }
  for (const p of data.payments) {
    if (!mine(p) || p.kind !== (supplier ? "payment" : "receipt")) continue;
    const amt = Number(p.amount) || 0;
    const base = { date: String(p.pay_date), type: supplier ? "Payment" : "Receipt", ref: p.voucher_no ?? "", narration: [p.reference, p.notes].filter(Boolean).join(" — "), order: `${p.created_at ?? ""}:payment:${p.id ?? p.voucher_no ?? ""}` };
    entries.push(supplier ? { ...base, particulars: `To ${p.mode || "Cash"}`, debit: amt, credit: 0 } : { ...base, particulars: `By ${p.mode || "Cash"}`, debit: 0, credit: amt });
  }
  if (!supplier) for (const rt of data.returns) {
    if (!mine(rt)) continue;
    const amt = Number(rt.amount) || 0;
    const base = { date: String(rt.return_date), type: "Sales Return", ref: rt.return_no ?? "", narration: rt.reason ?? "", order: `${rt.created_at ?? ""}:return:${rt.id ?? rt.return_no ?? ""}` };
    entries.push({ ...base, particulars: "By Sales Return", debit: 0, credit: amt });
    if (rt.refund_mode !== "credit") entries.push({ ...base, particulars: `To ${rt.refund_mode || "Cash"} refund`, debit: amt, credit: 0 });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date) || a.order.localeCompare(b.order));
  const ob = Number(party.opening_balance) || 0;
  let opening = supplier ? -ob : ob;
  for (const e of entries) if (e.date < from) opening += e.debit - e.credit;
  let bal = opening, debit = 0, credit = 0;
  const rows: LedgerRow[] = [];
  for (const e of entries) {
    if (e.date < from || e.date > to) continue;
    bal += e.debit - e.credit; debit += e.debit; credit += e.credit;
    rows.push({ ...e, no: rows.length + 1, balance: r2(bal) });
  }
  return { opening: r2(opening), rows, debit: r2(debit), credit: r2(credit), closing: r2(bal) };
}
