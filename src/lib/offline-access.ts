import type { SupabaseClient, Session } from '@supabase/supabase-js';
import { readSnapshot } from './offline-sales';
export type LocalSession = { user: { id: string; email?: string }; localOnly: true; companyId: string };
export type WorkspaceSession = Session | LocalSession;
type Credential = { owner: string; companyId: string; companyName: string; email: string; salt: string; hash: string; failures: number; retryAt: number };
const KEY = 'beston.offline-unlock';
export const ACCESS_EVENT = 'beston-offline-access';
let local: LocalSession | null = null;
export function offlineCredential(): Credential | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Credential | null; } catch { return null; }
}
export function localSession() { return local; }
export function accessLocked() { return sessionStorage.getItem('beston.offline-locked') === 'yes'; }
function emit() { window.dispatchEvent(new Event(ACCESS_EVENT)); }
export function lockOfflineAccess() { local = null; sessionStorage.setItem('beston.offline-locked', 'yes'); emit(); }
export function onlineAccessRestored() { local = null; sessionStorage.removeItem('beston.offline-locked'); emit(); }
export function localRouteAllowed(path: string) { return ['/admin/sales', '/admin/purchase', '/admin/products', '/admin/masters'].includes(path); }
export function validateOfflinePassword(password: string) {
  if (!/^\d{6,}$/.test(password) && password.length < 8) throw new Error('Use at least 6 digits for a PIN or 8 characters for a password.');
  if (password.length > 128) throw new Error('Use no more than 128 characters.');
}
async function digest(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 600000, hash: 'SHA-256' }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}
export async function enrollOfflineAccess(sb: SupabaseClient, owner: string, companyId: string, password: string) {
  validateOfflinePassword(password);
  const verified = await sb.auth.getUser();
  if (verified.error || verified.data.user?.id !== owner) throw new Error('Connect and sign in online before setting an offline password.');
  const snapshot = await readSnapshot(owner, companyId);
  if (!snapshot || snapshot.company.owner_id !== owner) throw new Error('Prepare offline workspace for this company first.');
  const salt = crypto.randomUUID();
  const credential: Credential = { owner, companyId, companyName: snapshot.company.name, email: verified.data.user.email ?? '', salt, hash: await digest(password, salt), failures: 0, retryAt: 0 };
  localStorage.setItem(KEY, JSON.stringify(credential)); emit();
}
export async function unlockOfflineAccess(password: string) {
  const credential = offlineCredential();
  if (!credential) throw new Error('Set up offline unlocking online on this desktop first.');
  if (credential.retryAt > Date.now()) throw new Error('Too many attempts. Wait one minute before retrying.');
  if (await digest(password, credential.salt) !== credential.hash) {
    credential.failures += 1;
    if (credential.failures >= 5) { credential.retryAt = Date.now() + 60000; credential.failures = 0; }
    localStorage.setItem(KEY, JSON.stringify(credential));
    throw new Error('Wrong offline PIN or password.');
  }
  const snapshot = await readSnapshot(credential.owner, credential.companyId);
  if (!snapshot || snapshot.company.owner_id !== credential.owner) throw new Error('Local company data is missing. Connect and prepare this desktop again.');
  localStorage.setItem(KEY, JSON.stringify({ ...credential, failures: 0, retryAt: 0 }));
  local = { user: { id: credential.owner }, companyId: credential.companyId, localOnly: true };
  sessionStorage.removeItem('beston.offline-locked'); emit();
}
/** No bearer is created: this identity is accepted only by local workspace screens. */
export async function savedOfflineFallback(saved: Session | null) {
  if (accessLocked() || offlineCredential() || !saved?.user?.id) return null;
  const snapshot = await readSnapshot(saved.user.id);
  return snapshot ? { user: { id: saved.user.id }, companyId: snapshot.company.id, localOnly: true as const } : null;
}
