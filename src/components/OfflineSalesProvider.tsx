import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSupabase } from '@/lib/supabase';
import { useActiveCompany, useSession } from '@/lib/company';
import { readSnapshot, storeSnapshot, readReceipts, markReceipt, confirmReceipt, queueOfflineSale, offlineScope, type OfflineSnapshot, type OfflineReceipt } from '@/lib/offline-sales';
import type { Header, Line } from '@/lib/books';
import { prepareOfflineAppShell } from '@/lib/offline-pwa';

const Context = createContext<{
  online: boolean; snapshot: OfflineSnapshot | undefined; receipts: OfflineReceipt[]; busy: boolean; error: string;
  prepare: () => Promise<void>; sync: () => Promise<void>; reload: () => Promise<void>;
  queue: (h: Header, lines: Line[]) => Promise<OfflineReceipt>;
} | null>(null);
export const useOfflineSales = () => useContext(Context);

export function OfflineSalesProvider({ children }: { children: ReactNode }) {
  const sb = useSupabase();
  const session = useSession();
  const { data: company } = useActiveCompany();
  const qc = useQueryClient();
  const owner = session?.user.id;
  const companyId = company?.id;
  const [online, setOnline] = useState(true);
  const [snapshot, setSnapshot] = useState<OfflineSnapshot>();
  const [receipts, setReceipts] = useState<OfflineReceipt[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const identity = useRef('');
  const scope = owner && companyId ? offlineScope(owner, companyId) : '';
  identity.current = scope;
  const reload = async () => {
    if (!owner || !companyId) return;
    const [s, r] = await Promise.all([readSnapshot(owner, companyId), readReceipts(owner, companyId)]);
    if (identity.current === scope) { setSnapshot(s); setReceipts(r); }
  };
  useEffect(() => { setSnapshot(undefined); setReceipts([]); setError(''); void reload().catch(e => setError(e.message)); }, [scope]);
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
      const [products, parties, fresh] = await Promise.all([all('products'), all('customers'), sb.from('companies').select('*').eq('id', company.id).abortSignal(AbortSignal.timeout(15000)).single()]);
      if (fresh.error || !fresh.data || fresh.data.owner_id !== owner) throw new Error('Could not verify company ownership');
      if (identity.current !== scope) throw new Error('Company changed. Prepare offline sales again.');
      await storeSnapshot({ key: scope, owner, company: fresh.data, products, parties, savedAt: new Date().toISOString() });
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
    if (!sb || !owner || !companyId || !navigator.onLine) return;
    if (!(await readReceipts(owner, companyId)).some(r => r.status !== 'synced')) return;
    setBusy(true); setError('');
    try { await locked(async () => {
      const { data: verified, error: authError } = await sb.auth.getUser();
      if (authError || verified.user?.id !== owner) throw new Error('Sign in again to sync. Local receipts remain saved.');
      for (const receipt of await readReceipts(owner, companyId)) {
        if (receipt.status === 'synced') continue;
        if (identity.current !== scope) break;
        const { data, error } = await sb.rpc('sync_offline_sale', { _company_id: companyId, _header: { ...receipt.header, entry_details: { ...receipt.header.entry_details, offline_temp_no: receipt.tempNo, offline_created_at: receipt.createdAt } }, _lines: receipt.lines, _request_key: receipt.id }).abortSignal(AbortSignal.timeout(20000));
        if (error || !data?.id || !data?.number) {
          const message = error?.code === 'PGRST202' || error?.code === '42883' ? 'Run Setup 22 before synchronizing offline sales.' : error?.message ?? 'Save not confirmed. Retry sync; do not recreate the bill.';
          await markReceipt({ ...receipt, status: 'blocked', error: message });
          throw new Error(message);
        }
        await confirmReceipt(receipt, data);
      }
      await reload(); notify();
      void qc.invalidateQueries();
    }); } catch (e) { setError(e instanceof Error ? e.message : 'Sync failed. Local receipts remain saved.'); await reload(); notify(); }
    finally { setBusy(false); }
  };
  useEffect(() => {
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
  }, [scope, sb]);
  const queue = async (h: Header, lines: Line[]) => {
    if (!owner || !companyId) throw new Error('Sign in and select a company first');
    const receipt = await queueOfflineSale(owner, companyId, h, lines);
    await reload(); notify(); return receipt;
  };
  return <Context.Provider value={{ online, snapshot: snapshot?.key === scope ? snapshot : undefined, receipts: receipts.filter(r => offlineScope(r.owner, r.companyId) === scope), busy, error, prepare, sync, reload, queue }}>{children}</Context.Provider>;
}
