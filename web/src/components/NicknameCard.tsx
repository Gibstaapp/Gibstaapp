import { useEffect, useState } from 'react';
import { checkinsEnabled, claimNick, fetchPerson, getNick, getNickCode, type PersonSummary } from '../checkinsApi.ts';
import { ACCENT } from './Place.tsx';

/** Your public nickname for shared check-ins, and how far you have been, as everyone else sees it. */
export default function NicknameCard() {
  const [nick, setNick] = useState(getNick());
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [code, setCode] = useState('');
  const [shownCode, setShownCode] = useState(getNickCode());
  const [me, setMe] = useState<PersonSummary | null>(null);
  useEffect(() => { if (!nick) return; let live = true; void fetchPerson(nick).then((p) => { if (live) setMe(p); }); return () => { live = false; }; }, [nick]);
  if (!checkinsEnabled) return null;
  const save = async () => {
    if (busy || name.trim().length < 2) return;
    setBusy(true); setErr('');
    const r = await claimNick(name, recovering ? code : undefined);
    setBusy(false);
    if (r.ok) { setNick(r.nick); setShownCode(getNickCode()); setEditing(false); setRecovering(false); setName(''); setCode(''); } else setErr(r.message);
  };
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 space-y-2" aria-label="Your nickname">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-zinc-400">Your nickname (public)</div>
          <div className="text-lg font-semibold truncate">{nick || 'Not picked yet'}</div>
        </div>
        {!editing && <button onClick={() => { setEditing(true); setName(nick); }} className="shrink-0 rounded-lg px-3 py-2 text-sm font-semibold text-black" style={{ background: ACCENT.beer.hex }}>{nick ? 'Change' : 'Pick one'}</button>}
      </div>
      {nick && shownCode && !editing && (
        <p className="text-[11px] text-zinc-500">Recovery code: <span className="font-mono text-zinc-300 select-all">{shownCode}</span>. If you clear this browser's data, enter your nickname and this code under "Pick one" to get your name and history back. Keep it somewhere safe.</p>
      )}
      {nick && me && <p className="text-sm text-zinc-300">{nick} has been to {me.places} {me.places === 1 ? 'place' : 'places'} · {me.visits} {me.visits === 1 ? 'visit' : 'visits'}</p>}
      {!nick && !editing && <p className="text-xs text-zinc-400">Pick a nickname to share beer check-ins: everyone can see who was first at a place and who goes most. Your nickname and the places you check in at are public.</p>}
      {editing && (
        <div className="space-y-2">
          <input autoFocus value={name} maxLength={20} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} placeholder="Nickname" aria-label="Nickname" className="w-full rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2 text-base" />
          {recovering && <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Recovery code (xxxx-xxxx-xxxx-xxxx)" aria-label="Recovery code" autoCapitalize="none" className="w-full rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2 text-base font-mono" />}
          {err && <p className="text-sm text-red-400" role="alert">{err}</p>}
          <button onClick={() => { setRecovering(!recovering); setErr(''); }} className="text-xs text-zinc-400 underline">{recovering ? 'Pick a new nickname instead' : 'Already had a nickname? Get it back with its recovery code'}</button>
          <div className="flex gap-2">
            <button disabled={busy || name.trim().length < 2 || (recovering && code.trim().length < 8)} onClick={() => void save()} className="flex-1 rounded-lg py-2 text-sm font-semibold text-black disabled:opacity-50" style={{ background: ACCENT.beer.hex }}>{busy ? 'Saving…' : recovering ? 'Get it back' : 'Save'}</button>
            <button onClick={() => { setEditing(false); setErr(''); }} className="rounded-lg bg-zinc-800 px-3 py-2 text-sm">Cancel</button>
          </div>
          <p className="text-[11px] text-zinc-500">A name can be changed once a day. Letters, numbers, spaces and . _ - ' only.</p>
        </div>
      )}
    </section>
  );
}
