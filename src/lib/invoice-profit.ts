import { moneyRound } from "./invoice-calculations";

export type ProfitValues = { sale: number; cost: number | null; profit: number | null };
type ProfitLine = { product_id: string | null; item_name: string; quantity: number; free_qty: number; unit_factor?: number; taxable: number };
type CostProduct = { id: string; cost_price?: number | string | null; purchase_tax_incl?: boolean | null; gst_rate?: number | string | null; cgst_rate?: number | string | null; sgst_rate?: number | string | null };

/** Read-only gross margin: use the invoice's discounted taxable sales and current master purchase cost, without GST. */
export function invoiceProfit(lines: ProfitLine[], products: CostProduct[], selected: number | null) {
  const masters = new Map(products.map(product => [product.id, product]));
  const rows: ProfitValues[] = lines.map(line => {
    if (!line.item_name.trim() || line.quantity + line.free_qty <= 0) return { sale: 0, cost: 0, profit: 0 };
    const sale = line.taxable;
    const product = line.product_id ? masters.get(line.product_id) : undefined;
    if (!product || product.cost_price == null || !Number.isFinite(Number(product.cost_price))) return { sale, cost: null, profit: null };
    const gst = Number(product.cgst_rate ?? Number(product.gst_rate ?? 0) / 2) + Number(product.sgst_rate ?? Number(product.gst_rate ?? 0) / 2);
    const unitCost = Number(product.cost_price) / (product.purchase_tax_incl ? 1 + gst / 100 : 1);
    const cost = unitCost * (line.quantity + line.free_qty) * (line.unit_factor ?? 1);
    return { sale, cost, profit: sale - cost };
  });
  const present = ({ sale, cost }: ProfitValues): ProfitValues => ({ sale: moneyRound(sale), cost: cost === null ? null : moneyRound(cost), profit: cost === null ? null : moneyRound(sale - cost) });
  const sale = rows.reduce((sum, row) => sum + row.sale, 0);
  const cost = rows.some(row => row.cost === null) ? null : rows.reduce((sum, row) => sum + (row.cost ?? 0), 0);
  return {
    product: present((selected === null ? undefined : rows[selected]) ?? { sale: 0, cost: 0, profit: 0 }),
    bill: present({ sale, cost, profit: null }),
  };
}