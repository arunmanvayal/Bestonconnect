export type StockRecord = { id: string; name: string; sku?: string | null; barcode?: string | null; quantity: number | string; unit?: string; created_at?: string };
const code = (value: unknown) => String(value ?? "").trim().toLowerCase();
export function duplicateStockIds(products: StockRecord[]): Set<string> {
  const groups = new Map<string, string[]>();
  for (const p of products) {
    for (const [kind, value] of [["sku", p.sku], ["barcode", p.barcode]]) {
      if (!code(value)) continue;
      const key = `${kind}:${code(value)}`;
      groups.set(key, [...(groups.get(key) ?? []), p.id]);
    }
  }
  return new Set([...groups.values()].filter(ids => ids.length > 1).flat());
}
export function barcodeSeries(products: StockRecord[]) {
  return [...products].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id))
    .map((p, index) => ({ id: p.id, name: p.name, old_barcode: p.barcode ?? "", barcode: String(index + 1) }));
}
export function filterStock<T extends StockRecord>(products: T[], filter: string, duplicates = duplicateStockIds(products)): T[] {
  return products.filter(p => filter === "zero" ? Number(p.quantity) === 0 : filter === "positive" ? Number(p.quantity) > 0 : filter === "negative" ? Number(p.quantity) < 0 : filter === "duplicates" ? duplicates.has(p.id) : true);
}/** Groups products sharing an item code, barcode or exact name, for the merge tool. */
export function duplicateGroups<T extends StockRecord>(products: T[]): { key: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const p of products) for (const [kind, value] of [["Item code", p.sku], ["Barcode", p.barcode], ["Name", p.name]] as const) {
    const v = code(value).replace(/\s+/g, " ");
    if (!v) continue;
    const key = `${kind}: ${v}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const seen = new Set<string>();
  return [...groups.entries()].filter(([, items]) => items.length > 1).flatMap(([key, items]) => {
    const sig = items.map(i => i.id).sort().join(",");
    if (seen.has(sig)) return [];
    seen.add(sig);
    return [{ key, items }];
  });
}
/** Rows whose counted value differs from live stock; blank or invalid counts are skipped. */
export function countChanges<T extends StockRecord>(products: T[], counts: Record<string, string>) {
  return products.flatMap(p => {
    const raw = counts[p.id];
    if (raw === undefined || raw.trim() === "") return [];
    const quantity = Number(raw);
    if (!Number.isFinite(quantity) || quantity === Number(p.quantity)) return [];
    return [{ id: p.id, name: p.name, expected_quantity: Number(p.quantity), quantity, diff: quantity - Number(p.quantity) }];
  });
}
