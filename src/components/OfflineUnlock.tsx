import { useEffect, useState } from 'react';
import { enrollOfflineAccess, offlineCredential, unlockOfflineAccess, lockOfflineAccess } from '@/lib/offline-access';
import { useSession, useActiveCompany } from '@/lib/company';
import { useSupabase } from '@/lib/supabase';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
export function OfflineUnlock() {
  const [credential, setCredential] = useState<ReturnType<typeof offlineCredential>>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setCredential(offlineCredential()); }, []);
  if (!credential) return <p className="mt-4 text-sm text-muted-foreground">First-time sign-in needs internet. Offline unlocking must be set up on this desktop while online.</p>;
  return <form className="mt-4 space-y-3 border-t border-border pt-4" onSubmit={e => {
    e.preventDefault(); setBusy(true); setError('');
    void unlockOfflineAccess(password).catch(e => setError(e.message)).finally(() => { setBusy(false); setPassword(''); });
  }}>
    <h2 className="font-semibold">Unlock offline workspace</h2>
    <p className="text-sm text-muted-foreground">{credential.companyName} · Prepared desktop only. This also works when Wi-Fi has no internet.</p>
    <Input aria-label="Offline PIN or password" type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} required maxLength={128} />
    <Button type="submit" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock offline'}</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <p className="text-sm text-muted-foreground">Forgot this password? Sign in online and set a replacement. Local unlocking cannot reset your online account password.</p>
  </form>;
}
export function OfflineAccessControls() {
  const sb = useSupabase();
  const session = useSession();
  const { data: company } = useActiveCompany();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const local = !!session && 'localOnly' in session;
  return <>
    {!local && <Button size="sm" variant="outline" onClick={() => { setMessage(''); setOpen(true); }}>Set offline PIN/password</Button>}
    <Button size="sm" variant="outline" onClick={() => {
      if (confirm('Lock this workspace? Save any unsaved entry first. Saved local receipts and Masters will remain on this desktop.')) lockOfflineAccess();
    }}>Lock workspace</Button>
    <Dialog open={open} onOpenChange={v => { setOpen(v); setPassword(''); setRepeat(''); }}><DialogContent><DialogTitle>Set offline PIN/password</DialogTitle>
      <p className="text-sm text-muted-foreground">Prepare this company first. Use a PIN of at least 6 digits or a password of at least 8 characters. Only a salted password check is saved, not your password. This locks the app screen; local business data is not encrypted. Use a trusted desktop and protect your Windows account.</p>
      <form className="space-y-3" onSubmit={e => {
        e.preventDefault(); setMessage('');
        if (!sb || !session || !company) return;
        if (password !== repeat) { setMessage('Passwords do not match.'); return; }
        setBusy(true);
        void enrollOfflineAccess(sb, session.user.id, company.id, password).then(() => { setMessage('Offline unlocking is ready on this desktop.'); setPassword(''); setRepeat(''); }).catch(e => setMessage(e.message)).finally(() => setBusy(false));
      }}>
        <Input aria-label="New offline PIN or password" type="password" autoComplete="new-password" required value={password} onChange={e => setPassword(e.target.value)} maxLength={128} />
        <Input aria-label="Confirm offline PIN or password" type="password" autoComplete="new-password" required value={repeat} onChange={e => setRepeat(e.target.value)} maxLength={128} />
        <Button disabled={busy} type="submit">{busy ? 'Saving…' : 'Save offline password'}</Button>
        {message && <p role="status" className="text-sm">{message}</p>}
      </form>
    </DialogContent></Dialog>
  </>;
}
