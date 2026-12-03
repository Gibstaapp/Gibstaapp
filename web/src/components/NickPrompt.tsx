import { useState } from 'react';
import { claimNick, getNickCode } from '../checkinsApi.ts';
import { ACCENT } from './Place.tsx';

/**
 * Asks for a nickname before the first shared check-in. A name is public (with the places you check in at); no account, no email.
 * "Keep it private" still counts the visit on this phone, and a name can be picked later in Badges.
 */
export default function NickPrompt({ onDone, onPrivate, onCancel }: { onDone: (nick: string) => void; onPrivate: () => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const save = async () => {
    if (busy || name.trim().length < 2) return;
    setBusy(true); setErr('');
    const r = await claimNick(name);
    setBusy(false);
    if (r.ok) setSaved(r.nick); else setErr(r.message);
  };
  // The recovery code is shown once right after the name is claimed, so a person who never opens Badges still has it.
  if (saved) return (
    <div className="fixed inset-0 z-50 bg-black/75 grid place-items-center p-6" role="dialog" aria-label="Nickname saved">
      <div className="w-full max-w-xs rounded-3xl border-2 bg-zinc-950 p-5 space-y-3" style={{ borderColor: ACCENT.beer.hex }}>
        <h2 className="text-xl font-bold">You are {saved}</h2>
        <p className="text-sm text-zinc-400">Recovery code, in case you ever clear this browser's data:</p>
        <p className="font-mono text-lg text-center select-all rounded-lg bg-zinc-900 py-2">{getNickCode()}</p>
        <p className="text-[11px] text-zinc-500">It is also on the Badges page. Enter your nickname and this code there to get your name and history back.</p>
        <button onClick={() => onDone(saved)} className="w-full rounded-xl py-2.5 font-semibold text-black" style={{ background: ACCENT.beer.hex }}>Got it, check in</button>
      </div>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 bg-black/75 grid place-items-center p-6" role="dialog" aria-label="Pick a nickname" onClick={onCancel}>
      <div className="w-full max-w-xs rounded-3xl border-2 bg-zinc-950 p-5 space-y-3" style={{ borderColor: ACCENT.beer.hex }} onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold">Pick a nickname</h2>
        <p className="text-sm text-zinc-400">Check-ins are shared, so everyone can see who was first at a place and who goes most. Your nickname and the places you check in at are <b>public</b>. No account, no email.</p>
        <input autoFocus value={name} maxLength={20} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
          placeholder="Nickname" aria-label="Nickname" className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-base" />
        {err && <p className="text-sm text-red-400" role="alert">{err}</p>}
        <p className="text-[11px] text-zinc-500">Had a nickname before and cleared your data? Get it back in Badges with its recovery code.</p>
        <button disabled={busy || name.trim().length < 2} onClick={() => void save()} className="w-full rounded-xl py-2.5 font-semibold text-black disabled:opacity-50" style={{ background: ACCENT.beer.hex }}>
          {busy ? 'Saving…' : 'Save and check in'}
        </button>
        <button onClick={onPrivate} className="w-full rounded-xl py-2 text-sm text-zinc-300 bg-zinc-800">Keep it private (count it on this phone only)</button>
      </div>
    </div>
  );
}
