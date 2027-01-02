import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import { enrollOfflineAccess, unlockOfflineAccess, offlineCredential, localSession, lockOfflineAccess, onlineAccessRestored, savedOfflineFallback, localRouteAllowed, validateOfflinePassword } from './offline-access';
import { storeSnapshot, offlineScope } from './offline-sales';
import type { Company } from './company';
function storage() { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k,v), removeItem: (k: string) => map.delete(k), clear: () => map.clear() }; }
Object.assign(globalThis, { localStorage: storage(), sessionStorage: storage(), window: new EventTarget() });
const company = { id:'unlock-company', owner_id:'unlock-owner', name:'Offline test' } as Company;
const client = (id: string, error: unknown = null) => ({ auth: { getUser: async () => ({ data: { user: { id, email:'test@example.invalid' } }, error }) } }) as unknown as SupabaseClient;
describe('local offline unlocking', () => {
 it('requires prepared data and an online verified owner to enroll', async () => {
  await assert.rejects(enrollOfflineAccess(client('unlock-owner'), 'unlock-owner','unlock-company','123456'), /Prepare offline workspace/);
  await storeSnapshot({ key:offlineScope('unlock-owner','unlock-company'), owner:'unlock-owner', company, products:[],parties:[],savedAt:'2026-12-26' });
  await assert.rejects(enrollOfflineAccess(client('other'), 'unlock-owner','unlock-company','123456'), /sign in online/);
  await assert.rejects(enrollOfflineAccess(client('unlock-owner','offline'), 'unlock-owner','unlock-company','123456'), /sign in online/);
  await enrollOfflineAccess(client('unlock-owner'), 'unlock-owner','unlock-company','123456');
  assert.equal(offlineCredential()?.owner,'unlock-owner');
  assert.equal(JSON.stringify(offlineCredential()).includes('123456'),false);
 });
 it('rejects wrong passwords, unlocks only the prepared company and creates no bearer', async () => {
  await assert.rejects(unlockOfflineAccess('654321'), /Wrong offline/);
  assert.equal(localSession(),null);
  await unlockOfflineAccess('123456');
  assert.deepEqual(localSession(), {user:{id:'unlock-owner'},companyId:'unlock-company',localOnly:true});
  assert.equal('access_token' in localSession()!, false);
  lockOfflineAccess(); assert.equal(localSession(),null);
  assert.equal(await savedOfflineFallback({user:{id:'unlock-owner'}} as Session),null);
  onlineAccessRestored(); assert.equal(localSession(),null);
 });
 it('throttles repeated failures and refuses missing cached company data', async () => {
  for(let i=0;i<5;i++) await assert.rejects(unlockOfflineAccess('000000'), /Wrong offline/);
  await assert.rejects(unlockOfflineAccess('123456'), /Wait one minute/);
  const credential = offlineCredential()!;
  localStorage.setItem('beston.offline-unlock',JSON.stringify({...credential,retryAt:0,companyId:'missing'}));
  await assert.rejects(unlockOfflineAccess('123456'), /Local company data is missing/);
 });
 it('allows only offline entry pages and enforces PIN/password length', () => {
  for(const path of ['/admin/sales','/admin/purchase','/admin/products','/admin/masters']) assert.equal(localRouteAllowed(path),true);
  for(const path of ['/admin','/admin/profile','/admin/reports','/admin/setup','/admin/sales/other']) assert.equal(localRouteAllowed(path),false);
  assert.throws(()=>validateOfflinePassword('12345'),/at least 6/);
  assert.throws(()=>validateOfflinePassword('abcdefg'),/8 characters/);
  validateOfflinePassword('123456'); validateOfflinePassword('strong-password');
 });
 it('legacy fallback requires a matching prepared snapshot and is never a server session', async () => {
  localStorage.clear(); sessionStorage.clear();
  assert.equal(await savedOfflineFallback({user:{id:'unknown'}} as Session),null);
  assert.deepEqual(await savedOfflineFallback({user:{id:'unlock-owner'}} as Session),{user:{id:'unlock-owner'},companyId:'unlock-company',localOnly:true});
 });
});
