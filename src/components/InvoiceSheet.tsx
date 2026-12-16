import { amountInWords } from "@/lib/company";
import { savedItemPresentation } from "@/lib/invoice-calculations";
const fmt = (n: number) => Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function InvoiceSheet({ data, company }: { data: { inv: any; items: any[]; party: any }; company: any }) {
  const { inv, items, party } = data;
  const isSale = inv.kind === "sale";
  const fillRows = Math.max(0, 28 - items.length);
  const totalQty = items.reduce((a: number, i: any) => a + Number(i.quantity || 0), 0);
  const itemTotal = items.reduce((a: number, i: any) => a + Number(i.amount || 0), 0);
  const stateCode = (company.gstin || "").slice(0, 2);
  const date = new Date(inv.bill_date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-");
  const B = "border-foreground";
  const td = `border-x ${B} px-1 py-[3px] align-top`;
  const interState = inv.tax_type === "igst";
  const cols = ["No", "Name of Product / Service", "HSN Code", "Qty", "Rate", "Gross Amt.", "Disc %", "Taxable Value", interState ? "IGST %" : "CGST %", interState ? "IGST Amt" : "CGST Amt", "SGST %", "SGST Amt", "Total"];
  const widths = ["4%", "22%", "10%", "5%", "7%", "7.5%", "5%", "7.5%", "5%", "6.5%", "5%", "6.5%", "9%"];

  return (
      <article className="a4-sheet invoice-monochrome mx-auto bg-background p-[8mm] font-sans text-[10.5px] leading-tight text-foreground shadow-xl print:shadow-none">
        <div className={`flex h-full flex-col border ${B}`}>
          {/* Header */}
          <header className="px-2 pb-1 pt-2 text-center">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 text-left">
            <p className="break-words text-[10px] font-bold">GSTIN : {company.gstin}</p>
            <div className="shrink-0 text-left text-[9px]">
              {["Original for Recipient", "Duplicate for Transporter", "Triplicate for Supplier"].map((t) => (
                <p key={t} className="flex items-center gap-1"><span className={`inline-block h-3 w-3 border ${B}`} />{t}</p>
              ))}
            </div>
            </div>
            <div className="mt-2 flex items-center justify-center gap-2">
            {company.logo && <img src={company.logo} alt="" className="h-10 w-10 shrink-0 object-contain grayscale" />}
            <h1 className="min-w-0 break-words text-[24px] font-semibold uppercase">{company.name}</h1>
            </div>
            {company.address && <p className="uppercase">{company.address}{company.state ? `, ${company.state}` : ""}</p>}
            <p>{company.phone}{company.email ? ` E MAIL : ${company.email}` : ""}</p>
            <p className="mt-2 text-[13px] font-bold">{inv.entry_details?.offline_pending ? "OFFLINE RECEIPT — AWAITING SYNC" : isSale ? "INVOICE" : "PURCHASE INVOICE"}</p>
          </header>

          {/* Meta */}
          <div className={`grid grid-cols-2 border-t ${B}`}>
            <div className={`space-y-1 border-r ${B} p-1.5 font-semibold`}>
              <p><span className="inline-block w-24">Invoice No.</span>: {inv.bill_no}</p>
              {inv.entry_details?.offline_temp_no && <p>Offline receipt: {inv.entry_details.offline_temp_no}{inv.entry_details.offline_pending ? " — official number assigned after sync" : ""}</p>}
              <p><span className="inline-block w-24">Invoice Date</span>: {date}</p>
              <p className="flex justify-between"><span>State : {company.state || "—"} &nbsp; State Code : {stateCode}</span><span>Pay Mode : {String(inv.payment_mode).replace(/^./, (c: string) => c.toUpperCase())}</span></p>
            </div>
            <div className="p-1.5">{inv.ref_no && <p>Ref No : {inv.ref_no}</p>}</div>
          </div>

          {/* Parties */}
          <div className={`grid grid-cols-2 border-t-2 ${B}`}>
            <p className={`border-b border-r ${B} py-1 text-center text-[11px]`}>Details of Receiver | Billed to:</p>
            <p className={`border-b ${B} py-1 text-center text-[11px]`}>Details of Consignee | Shipped to:</p>
            <div className={`min-h-[22mm] space-y-1 border-r ${B} p-1.5 font-semibold`}>
              <p className="text-[11px]">{isSale ? "Customer" : "Supplier"}: {String(inv.party_name || "Cash").toUpperCase()}</p>
              {(inv.billing_address || inv.entry_details?.party_address || party?.address) && <p className="whitespace-pre-line font-normal">{inv.billing_address || inv.entry_details?.party_address || party?.address}</p>}
              <p>Ph: {inv.contact}</p>
              <p>GSTIN : {inv.entry_details?.party_gstin ?? party?.gstin}</p>
            </div>
            <div className="p-1.5 whitespace-pre-line">{inv.shipping_address}</div>
          </div>

          {/* Items */}
          <table className={`w-full flex-1 table-fixed border-collapse border-t ${B}`}>
            <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead>
              <tr>{cols.map((h) => <th key={h} className={`border ${B} px-1 py-1 text-left align-middle text-[10px] font-semibold`}>{h}</th>)}</tr>
            </thead>
            <tbody className="font-semibold">
              {items.map((it: any, i: number) => {
                const calc = savedItemPresentation(it, inv);
                const half = calc.cgst;
                const rate = calc.rate / 2;
                const gross = calc.gross;
                const discPct = calc.discountPercent;
                return (
                  <tr key={it.id}>
                    <td className={`${td} text-center`}>{i + 1}</td>
                    <td className={`${td} uppercase`}>{it.item_name}</td>
                    <td className={td}>{it.hsn}</td>
                    <td className={`${td} text-center`}>{Number(it.quantity)}</td>
                    <td className={`${td} text-right`}>{fmt(it.rate)}</td>
                    <td className={`${td} text-right`}>{fmt(gross)}</td>
                    <td className={`${td} text-center`}>{discPct}</td>
                    <td className={`${td} text-right`}>{fmt(it.taxable)}</td>
                    <td className={td}>{(interState ? calc.rate : rate).toFixed(1)}</td>
                    <td className={`${td} text-right`}>{fmt(interState ? calc.igst : half)}</td>
                    <td className={td}>{(interState ? 0 : rate).toFixed(1)}</td>
                    <td className={`${td} text-right`}>{fmt(calc.sgst)}</td>
                    <td className={`${td} text-right`}>{fmt(it.amount)}</td>
                  </tr>
                );
              })}
              {Array.from({ length: fillRows }).map((_, i) => (
                <tr key={`f${i}`}>{cols.map((_c, j) => <td key={j} className={`${td} h-[15px]`} />)}</tr>
              ))}
              <tr className={`border-y ${B}`}>
                <td colSpan={3} className="py-1" />
                <td className="py-1 text-center">{Math.round(totalQty * 1000) / 1000}</td>
                <td colSpan={8} />
                <td className="py-1 pr-1 text-right">{fmt(itemTotal)}</td>
              </tr>
            </tbody>
          </table>

          {/* Footer */}
          <div className="flex flex-wrap justify-end gap-x-3 px-2 pt-1 text-[9px]">
            <span>Taxable: {fmt(inv.taxable)}</span><span>CGST: {fmt(inv.cgst)}</span><span>SGST: {fmt(inv.sgst)}</span><span>IGST: {fmt(inv.igst)}</span>
            {Number(inv.other_exp)>0 && <span>Other expenses: {fmt(inv.other_exp)}</span>}{Number(inv.freight)>0 && <span>Freight: {fmt(inv.freight)}</span>}{Number(inv.cash_disc)>0 && <span>Cash discount: −{fmt(inv.cash_disc)}</span>}{Number(inv.entry_details?.kfc_amount)>0 && <span>KFC: {fmt(Number(inv.entry_details.kfc_amount))}</span>}
          </div>
          {company.terms && <p className="whitespace-pre-line px-2 pt-1 text-[9px]">{company.terms}</p>}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4 px-2 pt-2">
            <p className="text-[12px]">{amountInWords(inv.net_total)}</p>
            <p className="flex items-baseline gap-10"><span className="text-[12px]">Round Off :{fmt(inv.round_off)}</span><span className="text-[17px] font-semibold">Bill Amount : {fmt(inv.net_total)}</span></p>
          </div>
          <div className={`grid ${isSale && company.qr_code ? "grid-cols-[minmax(0,1fr)_auto_200px]" : "grid-cols-[minmax(0,1fr)_200px]"} gap-4 px-2 pb-2 pt-4`}>
            <dl className="grid grid-cols-[85px_minmax(0,1fr)] font-bold">
              <dt>A/C No</dt><dd>: {company.account_no}</dd>
              <dt>Bank Name</dt><dd className="uppercase">: {company.bank_name}</dd>
              <dt>Name</dt><dd className="uppercase">: {company.account_name}</dd>
              <dt>IFS CODE</dt><dd className="uppercase">: {company.ifsc}</dd>
            </dl>
            {isSale && company.qr_code && (
              <div className="flex flex-col items-center text-[9px] font-semibold">
                <img src={company.qr_code} alt="Payment QR code" className="h-24 w-24 object-contain" />
                <p>Scan to pay {fmt(inv.net_total)}</p>
                {company.upi && <p className="font-normal">{company.upi}</p>}
              </div>
            )}
            <div className="flex flex-col items-end justify-between text-[11px] font-semibold">
              <p>For {company.name},</p>
              <p className="mt-10">{company.signature_label || "Authorised Signature"}</p>
            </div>
          </div>
        </div>
      </article>
  );
}
