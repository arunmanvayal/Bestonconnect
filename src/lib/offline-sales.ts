import { openDB, type DBSchema } from 'idb';
import type { Company } from './company';
import { allocatedInvoiceLines, totals, type Header, type Line } from './books';

export type OfflineSnapshot = { key: string; owner: string; company: Company; products: any[]; parties: any[]; masters?: any[]; accounts?: any[]; savedAt: string };
export type OfflineReceipt = { id: string; kind?: 'sale' | 'purchase'; owner: string; companyId: string; tempNo: string; createdAt: string; header: Header; lines: Line[]; company: Company; party: any; status: 'pending' | 'blocked' | 'synced'; error: string; cloudId?: string; officialNo?: string };
export type MasterTable = 'products' | 'customers' | 'master_records' | 'accounts';
export type OfflineMasterChange = { id: string; recordId: string; owner: string; companyId: string; table: MasterTable; data: Record<string, any>; old: Record<string, any> | null; createdAt: string; status: 'pending' | 'blocked' | 'synced'; error: string };
interface OfflineSchema extends DBSchema {
  snapshots: { key: string; value: OfflineSnapshot };
  receipts: { key: string; value: OfflineReceipt };
  meta: { key: string; value: string | number };
  changes: { key: string; value: OfflineMasterChange };
}
export const offlineScope = (owner: string, company: string) => `${owner}:${company}`;
const database = () => openDB<OfflineSchema>('beston-offline-sales-v1', 2, { upgrade(db, oldVersion) { if (oldVersion < 1) { db.createObjectStore('snapshots', { keyPath: 'key' }); db.createObjectStore('receipts', { keyPath: 'id' }); db.createObjectStore('meta'); } if (oldVersion < 2) db.createObjectStore('changes', { keyPath: 'id' }); } });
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
  // Unconfirmed purchases must not supply sellable stock to another receipt.
  for (const receipt of receipts.filter(r => r.status !== 'synced' && r.kind !== 'purchase')) for (const l of receipt.lines) if (l.product_id) reserved.set(l.product_id, (reserved.get(l.product_id) ?? 0) + (l.quantity + l.free_qty) * (l.unit_factor || 1));
  return products.map(p => ({ ...p, quantity: Number(p.quantity) - (reserved.get(p.id) ?? 0) }));
}
export function validateOfflineSale(h: Header, raw: Line[], products: any[], parties: any[], kind: 'sale' | 'purchase' = 'sale') {
  const lines = raw.filter(l => l.item_name.trim() && l.quantity > 0);
  if (!lines.length) throw new Error('Add at least one item with quantity');
  const partyType = kind === 'sale' ? 'customer' : 'supplier';
  if (h.party_name.trim() && !parties.some(p => p.id === h.party_id && (p.party_type ?? 'customer') === partyType)) throw new Error(`Select an existing ${partyType} or save one in offline Masters first.`);
  if (h.payment_mode === 'credit' && !h.party_id) throw new Error(`Select an existing ${partyType} for a credit bill`);
  const used = new Map<string, number>();
  for (const l of lines) {
    if (![l.quantity, l.free_qty, l.rate, l.discount, l.gst_rate, l.unit_factor ?? 1].every(v => Number.isFinite(v) && v >= 0) || (l.unit_factor ?? 1) <= 0) throw new Error('Check item quantities and prices');
    const p = products.find(p => p.id === l.product_id && !p.deactivated);
    if (!p) throw new Error('Offline bills require existing active products. Save new products in Masters first.');
    const qty = (used.get(p.id) ?? 0) + (l.quantity + l.free_qty) * (l.unit_factor || 1);
    used.set(p.id, qty);
    if (kind === 'sale' && qty > Number(p.quantity) + 1e-9) throw new Error(`Only ${Math.max(0, Number(p.quantity))} ${p.unit} of ${p.name} available on this desktop`);
  }
  const total = totals(lines, h);
  if (![h.bill_discount, h.other_exp, h.freight, h.cash_disc, total.net_total].every(Number.isFinite)) throw new Error('Check bill amounts');
  return lines;
}
export async function queueOfflineSale(owner: string, companyId: string, h: Header, raw: Line[], kind: 'sale' | 'purchase' = 'sale') {
  const db = await database();
  // Count, reserve and save under one IndexedDB write transaction, including across tabs.
  const tx = db.transaction(['snapshots', 'receipts', 'meta', 'changes'], 'readwrite');
  try {
    const base = await tx.objectStore('snapshots').get(offlineScope(owner, companyId));
    const snapshot = base && projectOfflineMasters(base, await tx.objectStore('changes').getAll());
    if (!snapshot) throw new Error('Prepare offline sales while online first');
    const prior = (await tx.objectStore('receipts').getAll()).filter(r => r.owner === owner && r.companyId === companyId);
    const lines = validateOfflineSale(h, raw, availableProducts(snapshot.products, prior), snapshot.parties, kind).map(l => ({ ...l, hsn: snapshot.products.find(p => p.id === l.product_id)?.hsn ?? '' }));
    const device = String(await tx.objectStore('meta').get('device') ?? crypto.randomUUID().slice(0, 8).toUpperCase());
    const counterKey = `counter:${offlineScope(owner, companyId)}`;
    const counter = Number(await tx.objectStore('meta').get(counterKey) ?? 1000) + 1;
    const tempNo = `${kind === 'purchase' ? 'OFF-P' : 'OFF'}-${device}-${counter}`;
    const receipt: OfflineReceipt = { id: crypto.randomUUID(), kind, owner, companyId, tempNo, createdAt: new Date().toISOString(), header: { ...h, bill_no: tempNo, ...(kind === 'purchase' ? { ref_no: h.ref_no || h.bill_no } : {}) }, lines, company: snapshot.company, party: snapshot.parties.find(p => p.id === h.party_id) ?? null, status: 'pending', error: '' };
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
export async function confirmReceipt(receipt: OfflineReceipt, result: { id: string; number: string }, freshProducts: any[] = []) {
  const db = await database();
  const tx = db.transaction(['snapshots', 'receipts'], 'readwrite');
  const prior = await tx.objectStore('receipts').get(receipt.id);
  if (!prior || prior.owner !== receipt.owner || prior.companyId !== receipt.companyId) { tx.abort(); throw new Error('Receipt identity changed'); }
  if (prior.status !== 'synced') {
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(receipt.owner, receipt.companyId));
    if (snapshot) {
      const products = snapshot.products.map(p => freshProducts.find(f => f.id === p.id && f.company_id === receipt.companyId && receipt.lines.some(l => l.product_id === f.id)) ?? p);
      const localOnly = receipt.lines.filter(l => !freshProducts.some(p => p.id === l.product_id && p.company_id === receipt.companyId));
      await tx.objectStore('snapshots').put({ ...snapshot, products: receipt.kind === 'purchase' ? products.map(p => ({ ...p, quantity: Number(p.quantity) + localOnly.filter(l => l.product_id === p.id).reduce((q, l) => q + (l.quantity + l.free_qty) * (l.unit_factor || 1), 0) })) : availableProducts(products, [{ ...receipt, lines: localOnly }]) });
    }
    await tx.objectStore('receipts').put({ ...prior, status: 'synced', error: '', cloudId: result.id, officialNo: result.number });
  }
  await tx.done;
}
export function offlinePrintData(receipt: OfflineReceipt) {
  const t = totals(receipt.lines, receipt.header);
  const items = allocatedInvoiceLines(receipt.lines, receipt.header).map((l, i) => ({ ...l, id: `${receipt.id}:${i}`, entry_details: { ...l } }));
  return { inv: { ...receipt.header, id: receipt.id, kind: receipt.kind ?? 'sale', bill_no: receipt.officialNo ?? receipt.tempNo, gross: t.gross, discount: t.discount, taxable: t.taxable, total_tax: t.total_tax, cgst: t.cgst, sgst: t.sgst, igst: t.igst, net_total: t.net_total, round_off: t.round_off, entry_details: { ...receipt.header.entry_details, company: receipt.company, offline_temp_no: receipt.tempNo, offline_pending: receipt.status !== 'synced' } }, items, party: receipt.party };
}
export async function readMasterChanges(owner: string, companyId: string) {
  const db = await database();
  return (await db.getAll('changes')).filter(c => c.owner === owner && c.companyId === companyId).sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export function projectOfflineMasters(snapshot: OfflineSnapshot, changes: OfflineMasterChange[]) {
  const result = { ...snapshot, products: [...snapshot.products], parties: [...snapshot.parties], masters: [...(snapshot.masters ?? [])], accounts: [...(snapshot.accounts ?? [])] };
  for (const c of changes.filter(c => c.owner === snapshot.owner && c.companyId === snapshot.company.id && c.status !== 'synced')) {
    const key = c.table === 'customers' ? 'parties' : c.table === 'master_records' ? 'masters' : c.table;
    const rows = result[key]; const index = rows.findIndex(p => p.id === c.recordId);
    const row = { ...(index >= 0 ? rows[index] : {}), ...c.data, id: c.recordId, company_id: c.companyId };
    // New product opening stock is unavailable until confirmed by the server.
    if (c.table === 'products') row.quantity = index >= 0 ? rows[index].quantity : 0;
    if (index >= 0) rows[index] = row; else rows.push(row);
  }
  return result;
}
export async function queueMasterChange(owner: string, companyId: string, table: MasterTable, data: Record<string, any>, old: Record<string, any> | null) {
  if (!data['name']?.trim()) throw new Error('Name is required');
  const db = await database();
  const tx = db.transaction(['snapshots', 'changes'], 'readwrite');
  try {
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(owner, companyId));
    if (!snapshot?.masters || !snapshot.accounts) throw new Error('Prepare offline workspace online before saving Masters');
    const changes = await tx.objectStore('changes').getAll();
    const recordId = old?.['id'] ?? crypto.randomUUID();
    if (changes.some(c => c.owner === owner && c.companyId === companyId && c.recordId === recordId && c.status !== 'synced')) throw new Error('This record already has a queued change. Sync and review it before editing again.');
    const projected = projectOfflineMasters(snapshot, changes);
    const rows = table === 'customers' ? projected.parties : table === 'master_records' ? projected.masters : projected[table];
    if (old && !rows.some(p => p.id === recordId)) throw new Error('Record is not available in this company');
    if (rows.some(p => p.id !== recordId && (table === 'products' ? (data['sku'] && String(p.sku).toLowerCase() === String(data['sku']).toLowerCase()) || (data['barcode'] && String(p.barcode).toLowerCase() === String(data['barcode']).toLowerCase()) : String(p.name).trim().toLowerCase() === data['name'].trim().toLowerCase() && (table !== 'customers' || p.party_type === data['party_type']) && (table !== 'master_records' || p.kind === data['kind'])))) throw new Error('A matching record already exists. Select it instead.');
    const change: OfflineMasterChange = { id: crypto.randomUUID(), recordId, owner, companyId, table, data, old, createdAt: new Date().toISOString(), status: 'pending', error: '' };
    await tx.objectStore('changes').put(change); await tx.done; return change;
  } catch (e) { tx.abort(); await tx.done.catch(() => {}); throw e; }
}
export async function markMasterChange(change: OfflineMasterChange) { const db = await database(); await db.put('changes', change); }
export async function confirmMasterChange(change: OfflineMasterChange, record: Record<string, any>) {
  const db = await database(); const tx = db.transaction(['snapshots','changes'], 'readwrite');
  const prior = await tx.objectStore('changes').get(change.id);
  if (!prior || prior.owner !== change.owner || prior.companyId !== change.companyId || record['id'] !== change.recordId || record['company_id'] !== change.companyId) { tx.abort(); throw new Error('Master identity changed'); }
  if (prior.status !== 'synced') {
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(change.owner, change.companyId));
    if (snapshot) {
      const key = change.table === 'customers' ? 'parties' : change.table === 'master_records' ? 'masters' : change.table;
      await tx.objectStore('snapshots').put({ ...snapshot, [key]: [...(snapshot[key] ?? []).filter(p => p.id !== change.recordId), record] });
    }
    await tx.objectStore('changes').put({ ...prior, status: 'synced', error: '' });
  }
  await tx.done;
}
/** Called only after the original RPC has definitively rejected, and explicit owner review. */
export async function recoverMasterChange(change: OfflineMasterChange, current: Record<string, any> | null, discard: boolean) {
  const db = await database(); const tx = db.transaction(['snapshots','changes','receipts'], 'readwrite');
  try {
    const prior = await tx.objectStore('changes').get(change.id);
    if (!prior || prior.status !== 'blocked' || prior.owner !== change.owner || prior.companyId !== change.companyId) throw new Error('Change is no longer blocked. Refresh and review again.');
    if (current && (current['id'] !== change.recordId || current['company_id'] !== change.companyId)) throw new Error('Master identity changed');
    if (!current && !discard) throw new Error('The live record is missing. Resolve the duplicate or deleted record before retrying.');
    if (!current && (await tx.objectStore('receipts').getAll()).some(r => r.owner === change.owner && r.companyId === change.companyId && r.status !== 'synced' && receiptDependsOnChanges(r,[change]))) throw new Error('A pending bill needs this new record. Resolve the master conflict before discarding it.');
    const snapshot = await tx.objectStore('snapshots').get(offlineScope(change.owner,change.companyId));
    if (snapshot && current) {
      const key = change.table === 'customers' ? 'parties' : change.table === 'master_records' ? 'masters' : change.table;
      await tx.objectStore('snapshots').put({ ...snapshot, [key]: [...(snapshot[key] ?? []).filter(p => p.id !== change.recordId),current] });
    }
    await tx.objectStore('changes').delete(change.id);
    if (!discard) await tx.objectStore('changes').put({ ...change, id: crypto.randomUUID(), old: current, status:'pending', error:'', createdAt: new Date().toISOString() });
    await tx.done;
  } catch(e) { tx.abort(); await tx.done.catch(()=>{}); throw e; }
}
export function receiptDependsOnChanges(receipt: OfflineReceipt, changes: OfflineMasterChange[]) {
  return changes.some(c => c.status !== 'synced' && c.owner === receipt.owner && c.companyId === receipt.companyId && (receipt.header.party_id === c.recordId || receipt.lines.some(l => l.product_id === c.recordId)));
}
