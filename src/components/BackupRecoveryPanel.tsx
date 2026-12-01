import { useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Download, ShieldCheck, Upload, LockKeyhole, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { setupScripts, numberedSetupSql } from '@/lib/setup-scripts';
import { backupCompanies, backupCounts, collectBackup, downloadBackup, openBackup, recoverBackup, recoverPhotos, sealBackup, sha256, type BackupArchive } from '@/lib/business-backup';

export function BackupRecoveryPanel({ sb }: { sb: SupabaseClient }) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ready, setReady] = useState<{ blob: Blob; filename: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [review, setReview] = useState<BackupArchive | null>(null);
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [recovered, setRecovered] = useState<{ id: string; key: string; complete: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const fail = (error: unknown) => { const text = error instanceof Error ? error.message : 'Backup action failed'; setStatus(text); toast.error(text); };

  const prepare = async () => {
    if (password !== confirmPassword) { fail(new Error('Backup passwords do not match')); return; }
    setBusy(true); setReady(null);
    try {
      const sql = setupScripts.map(numberedSetupSql).join('\n\n');
      const archive = await collectBackup(sb, sql, setStatus);
      setStatus('Encrypting backup…');
      const blob = await sealBackup(archive, password);
      const date = archive.snapshot.created_at;
      setReady({ blob, date, filename: `bestonconnect-${date.replace(/[:.]/g,'-')}.bestonbackup` });
      setPassword(''); setConfirmPassword(''); setStatus('Encrypted backup ready to download.');
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  };
  const inspect = async () => {
    if (!file) return;
    setBusy(true); setReview(null); setRecovered(null); setConsent(false);
    try {
      if (file.size > 100 * 1024 * 1024 + 52) throw new Error('File exceeds the 100 MB backup limit');
      const archive = await openBackup(new Uint8Array(await file.arrayBuffer()), restorePassword);
      const { data, error } = await sb.auth.getUser();
      if (error || data.user?.id !== archive.snapshot.owner_id) throw new Error('Sign in with the original owner account to recover this backup');
      const company = backupCompanies(archive.snapshot)[0];
      if (!company) throw new Error('Backup contains no company');
      setReview(archive); setSource(company.id); setName(`${company.name} — Recovery`); setRestorePassword('');
      setStatus('Backup integrity verified. Review the counts before recovering.');
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  };
  const recover = async () => {
    if (!review || !source || !name.trim() || !consent) return;
    setBusy(true);
    try {
      let target = recovered;
      if (!target) {
        // Deterministic per reviewed payload/name: reopening the same file cannot duplicate an uncertain retry.
        const hash = await sha256(new TextEncoder().encode(JSON.stringify(review.snapshot) + source + name.trim()));
        const key = `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
        setStatus('Recovering records into a separate company…');
        const id = await recoverBackup(sb, review, source, name.trim(), key);
        target = { id, key, complete: false }; setRecovered(target);
      }
      await recoverPhotos(sb, review, source, target.id, target.key, setStatus);
      setRecovered({ ...target, complete: true });
      setStatus(`Recovered ${name}. Records and photos are ready. Your current company was not changed.`);
      toast.success('Separate recovery company is ready');
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  };

  const companies = review ? backupCompanies(review.snapshot) : [];
  return <section className="space-y-5 border-y border-border py-6" aria-labelledby="backup-heading">
    <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary"/><h2 id="backup-heading" className="font-display text-xl font-semibold">Backup &amp; Recovery</h2></div>
    <div className="grid gap-8 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <h3 className="font-semibold">All companies · encrypted local backup</h3>
        <p className="text-sm text-muted-foreground">Business records, bills, ledgers, stock, orders, company logo, payment QR and product photos. Keep the password separately.</p>
        <div className="space-y-1"><Label htmlFor="backup-password">Backup password (12+ characters)</Label><Input id="backup-password" type="password" autoComplete="new-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)}/></div>
        <div className="space-y-1"><Label htmlFor="backup-confirm">Confirm password</Label><Input id="backup-confirm" type="password" autoComplete="new-password" value={confirmPassword} disabled={busy} onChange={e => setConfirmPassword(e.target.value)}/></div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || password.length < 12 || password !== confirmPassword} onClick={() => void prepare()}><LockKeyhole/>Prepare backup</Button>
          {ready && <Button variant="outline" disabled={busy} onClick={() => { downloadBackup(ready.blob, ready.filename); setStatus('Download requested. Check your Downloads folder and keep an off-site copy.'); }}><Download/>Download backup</Button>}
        </div>
        {ready && <p className="text-xs text-muted-foreground">Snapshot: {new Date(ready.date).toLocaleString()} · {(ready.blob.size / 1024 / 1024).toFixed(2)} MB</p>}
      </div>
      <div className="min-w-0 space-y-3">
        <h3 className="font-semibold">Inspect &amp; recover safely</h3>
        <p className="text-sm text-muted-foreground">Recovery creates a separate company; it never replaces your live records. Original owner login and matching Setup versions required.</p>
        <input ref={input} type="file" accept=".bestonbackup" className="hidden" onChange={e => { setFile(e.target.files?.[0] ?? null); setReview(null); setRecovered(null); setConsent(false); }}/>
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}><Upload/>Choose backup file</Button>
        {file && <p className="break-all text-xs text-muted-foreground">{file.name}</p>}
        <div className="space-y-1"><Label htmlFor="recovery-password">Backup password</Label><Input id="recovery-password" type="password" autoComplete="off" value={restorePassword} disabled={busy} onChange={e => setRestorePassword(e.target.value)}/></div>
        <Button variant="outline" disabled={busy || !file || restorePassword.length < 12} onClick={() => void inspect()}><ShieldCheck/>Inspect backup</Button>
      </div>
    </div>
    {review && <div className="space-y-4 border-t border-border pt-4">
      <p className="text-sm">Verified snapshot · {new Date(review.snapshot.created_at).toLocaleString()} · {review.assets.length} photos across {companies.length} companies</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1"><Label>Company to recover</Label><Select value={source} disabled={busy || !!recovered} onValueChange={id => { setSource(id); setName(`${companies.find(c => c.id === id)?.name ?? 'Company'} — Recovery`); setConsent(false); }}><SelectTrigger aria-label="Company to recover"><SelectValue/></SelectTrigger><SelectContent>{companies.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label htmlFor="recovery-name">Separate recovery company name</Label><Input id="recovery-name" maxLength={150} value={name} disabled={busy || !!recovered} onChange={e => { setName(e.target.value); setConsent(false); }}/></div>
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">{backupCounts(review.snapshot, source).map(r => <div key={r.table} className="flex justify-between gap-2 border-b border-border py-1"><dt className="capitalize">{r.table.replaceAll('_',' ')}</dt><dd className="font-mono tabular-nums">{r.count}</dd></div>)}</dl>
      <p className="text-sm text-muted-foreground">Online listings stay unpublished. Photos upload after records; failed photo uploads can be retried. Do not change the recovery name when retrying an interrupted recovery.</p>
      <Label className="flex items-start gap-2"><Checkbox checked={consent} disabled={busy || !!recovered} onCheckedChange={v => setConsent(v === true)}/><span>I reviewed the backup and want a separate recovery company.</span></Label>
      <Button disabled={busy || !consent || !name.trim() || recovered?.complete} onClick={() => void recover()}>{busy ? <Loader2 className="animate-spin"/> : <ShieldCheck/>}{recovered && !recovered.complete ? 'Retry photos' : 'Recover into separate company'}</Button>
      {recovered && <p className="break-all text-xs text-muted-foreground">Recovery company ID: {recovered.id} · {recovered.complete ? 'Complete' : 'Records saved · Photos pending'}</p>}
    </div>}
    {status && <p role="status" className="break-words text-sm">{status}</p>}
    <div className="space-y-2 border-t border-border pt-4">
      <h3 className="font-semibold">Automatic database &amp; off-site protection</h3>
      <p className="text-sm text-muted-foreground">External backup status: not verified. Daily backups depend on your plan; stored files require separate backup. A closed browser cannot run scheduled backups.</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><a href="/downloads/beston-backup-guide.md" download><Download/>Backup &amp; recovery guide</a></Button>
        <Button asChild variant="outline"><a href="/downloads/beston-daily-backup.sh" download><Download/>Nightly backup script</a></Button>
      </div>
      <p className="text-xs text-muted-foreground">Run Setup 21 once. Local archives exclude logins/passwords, provider settings, other Storage buckets and device-only preferences; the full backup guide covers disaster recovery.</p>
    </div>
  </section>;
}