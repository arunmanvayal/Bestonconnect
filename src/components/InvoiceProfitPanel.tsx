import type { ProfitValues } from "@/lib/invoice-profit";

export function InvoiceProfitPanel({ product, bill }: { product: ProfitValues; bill: ProfitValues }) {
  return <div className="space-y-3">
    {([["Product Profit", product], ["Bill Profit", bill]] as const).map(([title, values]) => (
      <section key={title} aria-label={title}>
        <h3 className="mb-1 bg-muted px-2 py-1 text-xs font-semibold uppercase text-foreground">{title}</h3>
        <dl className="space-y-1">
          {([["Sale Value", values.sale], ["Cost Value", values.cost], ["Profit", values.profit]] as const).map(([label, value]) => (
            <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
              <dt className="pl-2 text-xs uppercase">{label}</dt>
              <dd aria-label={`${title} ${label}`} title={value === null ? "Purchase cost unavailable" : undefined} className={`min-w-0 overflow-x-auto bg-accent px-2 py-1 text-right text-xs tabular-nums ${value !== null && value < 0 ? "font-semibold text-destructive" : "text-accent-foreground"}`}>
                {value === null ? "—" : value.toFixed(2)}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    ))}
  </div>;
}