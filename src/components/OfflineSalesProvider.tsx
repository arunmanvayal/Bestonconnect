import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSupabase } from '@/lib/supabase';
import { useActiveCompany, useSession } from '@/lib/company';
import { readSnapshot, storeSnapshot, readReceipts, markReceipt, confirmReceipt, queueOfflineSale, offlineScope, type OfflineSnapshot, type OfflineReceipt, readMasterChanges, projectOfflineMasters, queueMasterChange, markMasterChange, confirmMasterChange, type OfflineMasterChange, type MasterTable, recoverMasterChange, receiptDependsOnChanges } from '@/lib/offline-sales';
import type { Header, Line } from '@/lib/books';
import { prepareOfflineAppShell } from '@/lib/offline-pwa';

const Context = createContext<{
  online: boolean; snapshot: OfflineSnapshot | undefined; receipts: OfflineReceipt[]; changes: OfflineMasterChange[]; busy: boolean; error: string;
  prepare: () => Promise<void>; sync: () => Promise<void>; reload: () => Promise<void>;
  reviewMaster: (change: OfflineMasterChange, discard: boolean) => Promise<void>;
  queueMaster: (table: MasterTable, data: Record<string, any>, old: Record<string, any> | null) => Promise<OfflineMasterChange>;
  queue: (h: Header, lines: Line[], kind?: 'sale' | 'purchase') => Promise<OfflineReceipt>;
} | null>(null);
export const useOfflineSales = () => useContext(Context);

export function OfflineSalesProvider({ children }: { children: ReactNode }) {
  const sb = useSupabase();
  const session = useSession();
  const { data: company } = useActiveCompany();
  const qc = useQueryClient();
  const localOnly = !!session && "localOnly" in session;
  const owner = session?.user.id;
  const companyId = company?.id;
  const [online, setOnline] = useState(true);
  const [snapshot, setSnapshot] = useState<OfflineSnapshot>();
  const [receipts, setReceipts] = useState<OfflineReceipt[]>([]);
  const [changes, setChanges] = useState<OfflineMasterChange[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const identity = useRef('');
  const scope = owner && companyId ? offlineScope(owner, companyId) : '';
  identity.current = scope;
  const reload = async () => {
    if (!owner || !companyId) return;
    const [s, r, c] = await Promise.all([readSnapshot(owner, companyId), readReceipts(owner, companyId), readMasterChanges(owner, companyId)]);
    if (identity.current === scope) { setSnapshot(s && projectOfflineMasters(s, c)); setReceipts(r); setChanges(c); }
  };
  useEffect(() => { setSnapshot(undefined); setReceipts([]); setChanges([]); setError(''); void reload().catch(e => setError(e.message)); }, [scope]);
  useEffect(() => {
    const refresh = () => { void reload().catch(() => {}); };
    const channel = new BroadcastChannel('beston-offline-sales');
    channel.onmessage = refresh;
    window.addEventListener('focus', refresh);
    return () => { channel.close(); window.removeEventListener('focus', refresh); };
  }, [scope]);
  const notify = () => { const channel = new BroadcastChannel('beston-offline-sales'); channel.postMessage('changed'); channel.close(); };
  const locked = async (work: () => Promise<void>) => {
    if (!navigator.locks) throw new Error('Offline sales require an up-to-date Chrome or Edge desktop browser');
    await navigator.locks.request('beston-offline-sales-sync', work);
  };
  const prepare = async () => {
    if (!sb || !owner || !company || !navigator.onLine) throw new Error('Connect and sign in before preparing offline sales');
    setBusy(true); setError('');
    try { await locked(async () => {
      const { data: verified, error: authError } = await sb.auth.getUser();
      if (authError || verified.user?.id !== owner) throw new Error('Sign in again before preparing offline sales');
      const all = async (table: string) => {
        const rows: any[] = [];
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await sb.from(table).select('*').eq('company_id', company.id).order('id').range(offset, offset + 999).abortSignal(AbortSignal.timeout(15000));
          if (error) throw new Error(error.message);
          rows.push(...(data ?? [])); if ((data?.length ?? 0) < 1000) return rows;
        }
      };
      const [products, parties, masters, accounts, fresh] = await Promise.all([all('products'), all('customers'), all('master_records'), all('accounts'), sb.from('companies').select('*').eq('id', company.id).abortSignal(AbortSignal.timeout(15000)).single()]);
      if (fresh.error || !fresh.data || fresh.data.owner_id !== owner) throw new Error('Could not verify company ownership');
      if (identity.current !== scope) throw new Error('Company changed. Prepare offline sales again.');
      await storeSnapshot({ key: scope, owner, company: fresh.data, products, parties, masters, accounts, savedAt: new Date().toISOString() });
      // Preload the local print route's browser chunks while there is a connection.
      const { preloadOfflinePrint } = await import('@/lib/offline-print');
      await preloadOfflinePrint();
      await prepareOfflineAppShell();
      await reload(); setOnline(true); notify();
      void navigator.storage?.persist?.();
    }); } catch (e) { setError(e instanceof Error ? e.message : 'Offline preparation failed'); throw e; }
    finally { setBusy(false); }
  };
  const sync = async () => {
    if (localOnly || !sb || !owner || !companyId || !navigator.onLine) return;
    if (!(await readReceipts(owner, companyId)).some(r => r.status !== 'synced') && !(await readMasterChanges(owner, companyId)).some(c => c.status !== 'synced')) return;
    setBusy(true); setError('');
    try { await locked(async () => {
      const { data: verified, error: authError } = await sb.auth.getUser();
      if (authError || verified.user?.id !== owner) throw new Error('Sign in again to sync. Local receipts remain saved.');
      const failures: string[] = [];
      // Resolve local product and party identities before any dependent receipt is posted.
      for (const change of (await readMasterChanges(owner, companyId)).sort((a,b) => Number(b.table === 'master_records') - Number(a.table === 'master_records'))) {
        if (change.status === 'synced') continue;
        if (identity.current !== scope) return;
        const { data, error } = await sb.rpc('sync_offline_master', { _company_id: companyId, _table: change.table, _record_id: change.recordId, _data: change.data, _old: change.old, _request_key: change.id }).abortSignal(AbortSignal.timeout(20000));
        if (error || !data?.id) {
          const message = error?.code === 'PGRST202' || error?.code === '42883' ? 'Run Setup 23 before synchronizing Purchases and Masters.' : error?.message ?? 'Master save not confirmed. Retry sync; do not recreate the record.';
          await markMasterChange({ ...change, status: 'blocked', error: message });
          failures.push(message); continue;
        }
        await confirmMasterChange(change, data);
      }
      for (const receipt of await readReceipts(owner, companyId)) {
        if (receipt.status === 'synced') continue;
        if (identity.current !== scope) break;
        if (receiptDependsOnChanges(receipt, await readMasterChanges(owner,companyId))) {
          await markReceipt({ ...receipt, status:'blocked', error:'A product or party used by this bill has an unsynchronized master change. Review it in Local receipts.' });
          continue;
        }
        const { data, error } = await sb.rpc(receipt.kind === 'purchase' ? 'sync_offline_purchase' : 'sync_offline_sale', { _company_id: companyId, _header: { ...receipt.header, entry_details: { ...receipt.header.entry_details, offline_temp_no: receipt.tempNo, offline_created_at: receipt.createdAt } }, _lines: receipt.lines, _request_key: receipt.id }).abortSignal(AbortSignal.timeout(20000));
        if (error || !data?.id || !data?.number) {
          const message = error?.code === 'PGRST202' || error?.code === '42883' ? (receipt.kind === 'purchase' ? 'Run Setup 23 before synchronizing offline purchases.' : 'Run Setup 22 before synchronizing offline sales.') : error?.message ?? 'Save not confirmed. Retry sync; do not recreate the bill.';
          await markReceipt({ ...receipt, status: 'blocked', error: message });
          failures.push(message); continue;
        }
        let freshProducts: any[] = [];
        if (receipt.kind === 'purchase') {
          const fresh = await sb.from('products').select('*').eq('company_id',companyId).in('id',[...new Set(receipt.lines.map(l => l.product_id).filter((id): id is string => !!id))]).abortSignal(AbortSignal.timeout(15000));
          if (fresh.error) {
            const message = 'Purchase saved; reconnect and retry sync to refresh its product details. Do not recreate this bill.';
            await markReceipt({ ...receipt,status:'blocked',error:message }); failures.push(message); continue;
          }
          freshProducts = fresh.data ?? [];
        }
        await confirmReceipt(receipt, data, freshProducts);
      }
      await reload(); notify();
      setError(failures.join("; "));
      void qc.invalidateQueries();
    }); } catch (e) { setError(e instanceof Error ? e.message : 'Sync failed. Local receipts remain saved.'); await reload(); notify(); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (localOnly) { setOnline(false); return; }
    if (!sb || !owner || !companyId) return;
    let alive = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      if (!navigator.onLine) { setOnline(false); return; }
      checking = true;
      try {
        const { error } = await sb.from('companies').select('id').eq('id', companyId).abortSignal(AbortSignal.timeout(6000)).single();
        if (!alive) return;
        setOnline(!error);
        if (!error) await sync();
      } catch { if (alive) setOnline(false); }
      finally { checking = false; }
    };
    setOnline(navigator.onLine);
    void check();
    const off = () => setOnline(false);
    window.addEventListener('online', check); window.addEventListener('offline', off);
    const timer = window.setInterval(check, 20000);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', check); window.removeEventListener('offline', off); };
  }, [scope, sb, localOnly]);
  const queue = async (h: Header, lines: Line[], kind: 'sale' | 'purchase' = 'sale') => {
    if (!owner || !companyId) throw new Error('Sign in and select a company first');
    const receipt = await queueOfflineSale(owner, companyId, h, lines, kind);
    await reload(); notify(); return receipt;
  };
  const reviewMaster = async (change: OfflineMasterChange, discard: boolean) => {
    if (!sb || !owner || !companyId || !navigator.onLine || change.owner !== owner || change.companyId !== companyId) throw new Error('Connect and select the original company to review');
    setBusy(true);
    try { await locked(async () => {
      const verified = await sb.auth.getUser();
      if (verified.error || verified.data.user?.id !== owner) throw new Error('Sign in again before reviewing');
      const original = await sb.rpc('sync_offline_master',{ _company_id:companyId,_table:change.table,_record_id:change.recordId,_data:change.data,_old:change.old,_request_key:change.id }).abortSignal(AbortSignal.timeout(20000));
      if (!original.error && original.data?.id) { await confirmMasterChange(change,original.data); await reload(); notify(); return; }
      if (!original.error || !['P0001','23505','23514','23502','22P02'].includes(original.error.code)) throw new Error('The original save is not confirmed. Retry sync before changing its identity.');
      const fresh = await sb.from(change.table).select('*').eq('id',change.recordId).eq('company_id',companyId).abortSignal(AbortSignal.timeout(15000)).maybeSingle();
      if (fresh.error) throw new Error(fresh.error.message);
      if (identity.current !== scope) throw new Error('Company changed. Review again.');
      const fields = Object.keys(change.data).filter(k => k !== 'quantity');
      const live = Object.fromEntries(fields.map(k=>[k,fresh.data?.[k]??'(missing)']));
      if (!confirm(`${discard ? 'Discard' : 'Retry'} queued change for ${change.data['name']}?\nLive values: ${JSON.stringify(live)}\nQueued values: ${JSON.stringify(change.data)}\n${discard ? 'The live record will be kept.' : 'These queued values will replace the reviewed live values if they have not changed again.'}`)) return;
      await recoverMasterChange(change,fresh.data,discard); await reload(); notify();
    }); } finally { setBusy(false); }
  };
  const queueMaster = async (table: MasterTable, data: Record<string, any>, old: Record<string, any> | null) => {
    if (!owner || !companyId) throw new Error('Sign in and select a company first');
    const change = await queueMasterChange(owner, companyId, table, data, old);
    await reload(); notify(); return change;
  };
  return <Context.Provider value={{ online: online && !localOnly, snapshot: snapshot?.key === scope ? snapshot : undefined, receipts: receipts.filter(r => offlineScope(r.owner, r.companyId) === scope), changes: changes.filter(c => offlineScope(c.owner, c.companyId) === scope), busy, error, prepare, sync, reload, queue, queueMaster, reviewMaster }}>{children}</Context.Provider>;
}
