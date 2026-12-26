import { openDB, type DBSchema } from 'idb';
import type { Company } from './company';
import { allocatedInvoiceLines, totals, type Header, type Line } from './books';

export type OfflineSnapshot = { key: string; owner: string; company: Company; products: any[]; parties: any[]; savedAt: string };
export type OfflineReceipt = { id: string; owner: string; companyId: string; tempNo: string; createdAt: string; header: Header; lines: Line[]; company: Company; party: any; status: 'pending' | 'blocked' | 'synced'; error: string; cloudId?: string; officialNo?: string };
interface OfflineSchema extends DBSchema {
  snapshots: { key: string; value: OfflineSnapshot };
  receipts: { key: string; value: OfflineReceipt };
  meta: { key: string; value: string | number };
}
export const offlineScope = (owner: string, company: string) => `${owner}:${company}`;
const database = () => openDB<OfflineSchema>('beston-offline-sales-v1', 1, { upgrade(db) { db.createObjectStore('snapshots', { keyPath: 'key' }); db.createObjectStore('receipts', { keyPath: 'id' }); db.createObjectStore('meta'); } });
export async function readSnapshot(owner: string, companyId?: string) {
  const db = await database();
  const id = companyId ?? await db.get('meta', `active:${owner}`);
  return typeof id === 'string' ? db.get('snapshots', offlineScope(owner, id)) : undefined;
}
export async function storeSnapshot(snapshot: OfflineSnapshot) {
  const db = await database();
  const tx = db.transaction(['snapshots', 'meta'], 'readwrite');
  await tx.objectStore('snapshots').put(snapshot);
  await tx.objectStore('meta').put(snapshot.company.id, `active:${snapshot.owner}`);
  await tx.done;
}
export async function readReceipts(owner: string, companyId: string) {
  const db = await database();
  return (await db.getAll('receipts')).filter(r => r.owner === owner && r.companyId === companyId).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.tempNo.localeCompare(b.tempNo, undefined, { numeric: true }));
}
export function availableProducts(products: any[], receipts: OfflineReceipt[]) {
  const reserved = new Map<string, number>();
  for (const receipt of receipts.filter(r => r.status !== 'synced')) for (const l of receipt.lines) if (l.product_id) reserved.set(l.product_id, (reserved.get(l.product_id) ?? 0) + (l.quantity + l.free_qty) * (l.unit_factor || 1));
  return products.map(p => ({ ...p, quantity: Number(p.quantity) - (reserved.get(p.id) ?? 0) }));
}
export function validateOfflineSale(h: Header, raw: Line[], products: any[], parties: any[]) {
  const lines = raw.filter(l => l.item_name.trim() && l.quantity > 0);
  if (!lines.length) throw new Error('Add at least one item with quantity');
  if (h.party_name.trim() && !parties.some(p => p.id === h.party_id && (p.party_type ?? 'customer') === 'customer')) throw new Error('Select an existing customer. Customer creation is online-only.');
  if (h.payment_mode === 'credit' && !h.party_id) throw new Error('Select an existing customer for a credit bill');
  const used = new Map<string, number>();
  for (const l of lines) {
    if (![l.quantity, l.free_qty, l.rate, l.discount, l.gst_rate, l.unit_factor ?? 1].every(v => Number.isFinite(v) && v >= 0) || (l.unit_factor ?? 1) <= 0) throw new Error('Check item quantities and prices');
    const p = products.find(p => p.id === l.product_id && !p.deactivated);
    if (!p) throw new Error('Offline sales require existing active products');
    const qty = (used.get(p.id) ?? 0) + (l.quantity + l.free_qty) * (l.unit_factor || 1);
    used.set(p.id, qty);
    if (qty > Number(p.quantity) + 1e-9) throw new Error(`Only ${Math.max(0, Number(p.quantity))} ${p.unit} of ${p.name} available on this desktop`);
  }
  const total = totals(lines, h);
  if (![h.bill_discount, h.other_exp, h.freight, h.cash_disc, total.net_total].every(Number.isFinite)) throw new Error('Check bill amounts');
  return lines;
}
export async function queueOfflineSale(owner: string, companyId: string, h: Header, raw: Line[]) {
  const db = await database();
  // Count, reserve and save under one IndexedDB write transaction, including across tabs.
  const tx = db.transaction(['snapshots', 'receipts', 'meta'], 'readwrite');
  try {
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(owner, companyId));
    if (!snapshot) throw new Error('Prepare offline sales while online first');
    const prior = (await tx.objectStore('receipts').getAll()).filter(r => r.owner === owner && r.companyId === companyId);
    const lines = validateOfflineSale(h, raw, availableProducts(snapshot.products, prior), snapshot.parties).map(l => ({ ...l, hsn: snapshot.products.find(p => p.id === l.product_id)?.hsn ?? '' }));
    const device = String(await tx.objectStore('meta').get('device') ?? crypto.randomUUID().slice(0, 8).toUpperCase());
    const counterKey = `counter:${offlineScope(owner, companyId)}`;
    const counter = Number(await tx.objectStore('meta').get(counterKey) ?? 1000) + 1;
    const tempNo = `OFF-${device}-${counter}`;
    const receipt: OfflineReceipt = { id: crypto.randomUUID(), owner, companyId, tempNo, createdAt: new Date().toISOString(), header: { ...h, bill_no: tempNo }, lines, company: snapshot.company, party: snapshot.parties.find(p => p.id === h.party_id) ?? null, status: 'pending', error: '' };
    await tx.objectStore('meta').put(device, 'device');
    await tx.objectStore('meta').put(counter, counterKey);
    await tx.objectStore('receipts').put(receipt);
    await tx.done;
    return receipt;
  } catch (e) { tx.abort(); await tx.done.catch(() => {}); throw e; }
}
export async function markReceipt(receipt: OfflineReceipt) {
  const db = await database();
  await db.put('receipts', receipt);
}
export async function confirmReceipt(receipt: OfflineReceipt, result: { id: string; number: string }) {
  const db = await database();
  const tx = db.transaction(['snapshots', 'receipts'], 'readwrite');
  const prior = await tx.objectStore('receipts').get(receipt.id);
  if (!prior || prior.owner !== receipt.owner || prior.companyId !== receipt.companyId) { tx.abort(); throw new Error('Receipt identity changed'); }
  if (prior.status !== 'synced') {
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(receipt.owner, receipt.companyId));
    if (snapshot) await tx.objectStore('snapshots').put({ ...snapshot, products: availableProducts(snapshot.products, [receipt]) });
    await tx.objectStore('receipts').put({ ...prior, status: 'synced', error: '', cloudId: result.id, officialNo: result.number });
  }
  await tx.done;
}
export function offlinePrintData(receipt: OfflineReceipt) {
  const t = totals(receipt.lines, receipt.header);
  const items = allocatedInvoiceLines(receipt.lines, receipt.header).map((l, i) => ({ ...l, id: `${receipt.id}:${i}`, entry_details: { ...l } }));
  return { inv: { ...receipt.header, id: receipt.id, kind: 'sale', bill_no: receipt.officialNo ?? receipt.tempNo, gross: t.gross, discount: t.discount, taxable: t.taxable, total_tax: t.total_tax, cgst: t.cgst, sgst: t.sgst, igst: t.igst, net_total: t.net_total, round_off: t.round_off, entry_details: { ...receipt.header.entry_details, company: receipt.company, offline_temp_no: receipt.tempNo, offline_pending: receipt.status !== 'synced' } }, items, party: receipt.party };
}
