import { OfflineAccessControls } from './OfflineUnlock';
import { useState } from 'react';
import { useOfflineSales } from './OfflineSalesProvider';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { toast } from 'sonner';
import type { OfflineReceipt } from '@/lib/offline-sales';
export async function printLocalReceipt(receipt: OfflineReceipt) {
  try { const { printOfflineReceipt } = await import('@/lib/offline-print'); printOfflineReceipt(receipt); }
  catch (e) { toast.error(e instanceof Error ? e.message : 'Could not open local print'); }
}
export function OfflineSalesStatus() {
  const offline = useOfflineSales();
  const [open, setOpen] = useState(false);
  if (!offline) return null;
  const pending = offline.receipts.filter(r => r.status !== 'synced');
  const changes = offline.changes.filter(c => c.status !== 'synced');
  return <>
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-1 text-xs print:hidden">
      <span role="status" className={!offline.online ? 'font-semibold text-destructive' : 'font-semibold text-primary'}>{offline.online ? 'Online' : 'Offline'} · {pending.length + changes.length} waiting to sync</span>
      <span className="text-muted-foreground">{offline.snapshot ? `Local data: ${new Date(offline.snapshot.savedAt).toLocaleString()}` : 'Prepare this desktop before going offline'}</span>
      <Button size="sm" variant="outline" disabled={!offline.online || offline.busy} onClick={() => { void offline.prepare().then(() => toast.success('Offline workspace data ready')).catch(() => {}); }}>Prepare offline workspace</Button>
      <Button size="sm" variant="outline" disabled={!offline.online || offline.busy || (!pending.length && !changes.length)} onClick={() => void offline.sync()}>{offline.busy ? 'Please wait…' : 'Sync now'}</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Local receipts ({offline.receipts.length})</Button>
      <OfflineAccessControls />
      {offline.error && <span role="alert" className="text-destructive">{offline.error}</span>}
    </div>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-4xl"><DialogTitle>Offline workspace &amp; synchronization</DialogTitle>
      <p className="text-sm text-muted-foreground">Sales receipts get official RT numbers; purchases get PI numbers after sync. Supplier invoice numbers stay in Reference No. Masters synchronize before bills. New product opening stock and purchases are not sellable offline until confirmed. Other counters may change stock; conflicts wait here for review. Never recreate an uncertain receipt. Sync works while the app is open and the original company is selected.</p>
      <p className="text-sm text-muted-foreground">Use a trusted desktop and the same browser profile. Do not clear browser data, sign out, or uninstall before syncing. Local receipts are not a replacement for encrypted backups. Offline startup works only on the published site after preparation online. Save new products in Product Masters before adding them to an offline purchase. Deleting records and editing official bills require internet.</p>
      <a href="/downloads/beston-offline-sales-guide.md" download className="text-sm font-semibold text-primary underline">Download offline workspace guide</a>
      {offline.changes.map(c => <div key={c.id} className="border-b border-border py-3"><p className="font-semibold">{c.table} · {c.data['name']}</p><p className="text-sm">{c.status === 'synced' ? 'Synced' : c.status === 'blocked' ? 'Needs review — not synced' : 'Waiting to sync'}</p>{c.error && <p className="text-sm text-destructive">{c.error}</p>}{c.status === 'blocked' && <div className="flex gap-2 pt-2"><Button size="sm" variant="outline" disabled={!offline.online || offline.busy} onClick={() => void offline.reviewMaster(c,false).then(()=>toast.success('Master review finished')).catch(e=>toast.error(e.message))}>Review and retry</Button><Button size="sm" variant="destructive" disabled={!offline.online || offline.busy} onClick={() => void offline.reviewMaster(c,true).catch(e=>toast.error(e.message))}>Discard change</Button></div>}</div>)}
      {!offline.receipts.length && <p>No local receipts yet.</p>}
      {offline.receipts.map(r => <div key={r.id} className="grid gap-2 border-b border-border py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0"><p className="font-semibold">{r.tempNo}{r.officialNo ? ` → ${r.officialNo}` : ''}</p><p className="text-sm">{r.header.bill_date} · {r.header.party_name || 'Walk-in'} · {r.status === 'synced' ? 'Synced' : r.status === 'blocked' ? 'Needs review — not synced' : 'Waiting to sync'}</p>{r.error && <p className="text-sm text-destructive">{r.error}</p>}</div>
        <Button variant="outline" onClick={() => void printLocalReceipt(r)}>Print receipt</Button>
      </div>)}
    </DialogContent></Dialog>
  </>;
}
