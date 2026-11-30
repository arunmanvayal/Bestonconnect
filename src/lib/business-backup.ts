import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

export const BACKUP_TABLES = ['companies','master_records','customers','accounts','products','journal_entries','invoices','invoice_items','payments','sales_returns','sales_return_items','stock_movements','journal_lines','online_products','online_orders','online_order_items','financial_requests'] as const;
const MAX_BYTES = 100 * 1024 * 1024;
const MAGIC = new TextEncoder().encode('BESTON01');
const ITERATIONS = 310_000;
const snapshotSchema = z.object({
  format: z.literal('beston-business-backup'), version: z.literal(1),
  created_at: z.string().datetime({ offset: true }), owner_id: z.string().uuid(),
  tables: z.record(z.string()), columns: z.record(z.array(z.string())),
}).strict();
const assetSchema = z.object({ bucket: z.literal('online-products'), path: z.string(), base64: z.string(), contentType: z.string(), sha256: z.string() }).strict();
const archiveSchema = z.object({ snapshot: snapshotSchema, assets: z.array(assetSchema), setupSql: z.string(), recoveryNotes: z.string() }).strict();
export type BusinessSnapshot = z.infer<typeof snapshotSchema>;
export type BackupArchive = z.infer<typeof archiveSchema>;
export type BackupCompany = { id: string; name: string; owner_id: string };

function bytes(value: Uint8Array): Uint8Array<ArrayBuffer> { return new Uint8Array(value); }
function toBase64(data: Uint8Array) {
  let text = '';
  for (let i = 0; i < data.length; i += 32768) text += String.fromCharCode(...data.subarray(i, i + 32768));
  return btoa(text);
}
function fromBase64(text: string) { return Uint8Array.from(atob(text), c => c.charCodeAt(0)); }
export async function sha256(data: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(data)));
  return Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
}
async function encryptionKey(password: string, salt: Uint8Array) {
  if (password.length < 12) throw new Error('Use a backup password of at least 12 characters. Keep it somewhere safe.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes(salt), iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt']);
}

export function validateSnapshot(input: unknown): BusinessSnapshot {
  const snapshot = snapshotSchema.parse(input);
  if (Object.keys(snapshot.tables).length !== BACKUP_TABLES.length || Object.keys(snapshot.columns).length !== BACKUP_TABLES.length) throw new Error('Incomplete backup table list');
  for (const table of BACKUP_TABLES) {
    const text = snapshot.tables[table];
    if (!text || !snapshot.columns[table]?.length) throw new Error(`Missing backup table: ${table}`);
    const rows: unknown = JSON.parse(text);
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error(`Invalid backup rows: ${table}`);
  }
  return snapshot;
}
export function backupCompanies(snapshot: BusinessSnapshot): BackupCompany[] {
  return z.array(z.object({ id: z.string().uuid(), name: z.string(), owner_id: z.string().uuid() })).parse(JSON.parse(snapshot.tables['companies'] ?? '[]'));
}
export function backupCounts(snapshot: BusinessSnapshot, companyId: string): Array<{ table: string; count: number }> {
  const orders = JSON.parse(snapshot.tables['online_orders'] ?? '[]') as Record<string, unknown>[];
  const orderIds = new Set(orders.filter(r => r['company_id'] === companyId).map(r => r['id']));
  return BACKUP_TABLES.map(table => {
    const rows = JSON.parse(snapshot.tables[table] ?? '[]') as Record<string, unknown>[];
    return { table, count: rows.filter(r => table === 'companies' ? r['id'] === companyId : table === 'online_order_items' ? orderIds.has(r['order_id']) : r['company_id'] === companyId).length };
  });
}
export async function sealBackup(archive: BackupArchive, password: string): Promise<Blob> {
  validateSnapshot(archive.snapshot);
  const payload = new TextEncoder().encode(JSON.stringify(archive));
  if (payload.length > MAX_BYTES) throw new Error('Backup exceeds 100 MB. Use the full database backup guide in Setup.');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(password, salt);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: MAGIC }, key, payload));
  return new Blob([MAGIC, salt, iv, cipher], { type: 'application/octet-stream' });
}
export async function openBackup(data: Uint8Array, password: string): Promise<BackupArchive> {
  if (data.length > MAX_BYTES + 52 || data.length < 52 || MAGIC.some((v,i) => data[i] !== v)) throw new Error('Not a supported Bestonconnect backup');
  const key = await encryptionKey(password, data.subarray(8,24));
  let clear: ArrayBuffer;
  try { clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(data.subarray(24,36)), additionalData: MAGIC }, key, bytes(data.subarray(36))); }
  catch { throw new Error('Wrong password or damaged backup. No records were changed.'); }
  const archive = archiveSchema.parse(JSON.parse(new TextDecoder().decode(clear)));
  validateSnapshot(archive.snapshot);
  const paths = new Set<string>();
  const companies = new Set(backupCompanies(archive.snapshot).map(c => c.id));
  for (const asset of archive.assets) {
    if (paths.has(asset.path) || !companies.has(asset.path.split('/')[0] ?? '') || asset.path.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Unsafe or duplicate photo path');
    paths.add(asset.path);
    if (await sha256(fromBase64(asset.base64)) !== asset.sha256) throw new Error('Photo integrity check failed');
  }
  return archive;
}
function rpcError(error: { code?: string; message: string }): Error {
  return new Error(['PGRST202','42883','42P01'].includes(error.code ?? '') ? 'Run Setup 21 once before using Backup & Recovery.' : error.message);
}

export async function collectBackup(sb: SupabaseClient, setupSql: string, onProgress: (text: string) => void): Promise<BackupArchive> {
  onProgress('Taking a consistent snapshot of all your companies…');
  const { data, error } = await sb.rpc('business_backup_export');
  if (error) throw rpcError(error);
  const snapshot = validateSnapshot(data);
  const listings = JSON.parse(snapshot.tables['online_products'] ?? '[]') as Record<string, unknown>[];
  const companies = backupCompanies(snapshot);
  const assets: BackupArchive['assets'] = [];
  let size = new TextEncoder().encode(JSON.stringify(snapshot)).length;
  for (const company of companies) {
    const walk = async (prefix: string) => {
      for (let offset = 0; ; offset += 100) {
        const { data: entries, error: listError } = await sb.storage.from('online-products').list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
        if (listError) {
          if (!listings.some(r => r['company_id'] === company.id && r['image_url']) && /bucket.*not found/i.test(listError.message)) return;
          throw new Error(`Photo backup failed for ${company.name}: ${listError.message}. No complete backup was produced.`);
        }
        for (const entry of entries ?? []) {
          const path = `${prefix}/${entry.name}`;
          if (!entry.id) { await walk(path); continue; }
          onProgress(`Backing up photo ${assets.length + 1}…`);
          const { data: blob, error: downloadError } = await sb.storage.from('online-products').download(path);
          if (downloadError || !blob) throw new Error(`Could not back up ${path}. Retry before relying on this backup.`);
          const raw = new Uint8Array(await blob.arrayBuffer()); size += Math.ceil(raw.length * 4 / 3);
          if (size > MAX_BYTES) throw new Error('Backup exceeds 100 MB. Use the full database backup guide in Setup.');
          assets.push({ bucket: 'online-products', path, base64: toBase64(raw), contentType: blob.type || 'application/octet-stream', sha256: await sha256(raw) });
        }
        if (!entries || entries.length < 100) break;
      }
    };
    await walk(company.id);
  }
  // Ensure a linked photo was actually included, not silently omitted by Storage permissions.
  const publicBase = sb.storage.from('online-products').getPublicUrl('').data.publicUrl;
  for (const listing of listings) {
    const url = listing['image_url'];
    if (typeof url !== 'string' || !url) continue;
    if (!url.startsWith(publicBase)) throw new Error('A product photo is outside managed storage. Move it to product photo storage before a complete backup.');
    const path = decodeURIComponent(url.slice(publicBase.length));
    if (!assets.some(a => a.path === path)) throw new Error('A linked product photo is missing from Storage. Repair it before making a complete backup.');
  }
  return { snapshot, assets, setupSql, recoveryNotes: 'Business data and online-products files only. Auth passwords, API keys, infrastructure, other buckets and device-local preferences are excluded. Use the full database guide for disaster recovery. Recovery creates a separate company, disables online listings, preserves invoice numbers and snapshots, and never replays stock or accounting entries. Original owner login required.' };
}

export async function recoverBackup(sb: SupabaseClient, archive: BackupArchive, source: string, name: string, requestKey: string): Promise<string> {
  const { data, error } = await sb.rpc('business_backup_recover', { _backup: archive.snapshot, _source: source, _name: name, _request_key: requestKey });
  if (error) throw rpcError(error);
  if (typeof data !== 'string') throw new Error('Recovery did not return a company. Retry with the same reviewed backup.');
  return data;
}
export async function recoverPhotos(sb: SupabaseClient, archive: BackupArchive, source: string, company: string, key: string, onProgress: (text: string) => void) {
  const mappings: Array<{ old_path: string; new_path: string; url: string }> = [];
  const assets = archive.assets.filter(a => a.path.startsWith(`${source}/`));
  for (const [index, asset] of assets.entries()) {
    onProgress(`Restoring photo ${index + 1} of ${assets.length}…`);
    const path = `${company}/${key}/${asset.path.slice(source.length + 1)}`;
    const { error } = await sb.storage.from('online-products').upload(path, bytes(fromBase64(asset.base64)), { contentType: asset.contentType, upsert: false });
    if (error && !/already exists|duplicate/i.test(error.message)) throw new Error('Records recovered safely, but photo upload failed. Retry photos before using the recovered company.');
    mappings.push({ old_path: asset.path, new_path: path, url: sb.storage.from('online-products').getPublicUrl(path).data.publicUrl });
  }
  if (mappings.length) {
    const { error } = await sb.rpc('business_backup_recover_photos', { _company: company, _request_key: key, _images: mappings });
    if (error) throw rpcError(error);
  }
}
export function downloadBackup(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}