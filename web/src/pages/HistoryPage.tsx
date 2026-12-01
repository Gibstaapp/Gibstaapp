import { dayKey, visitCaption, visitHistory, type BadgeSide, type PastVisit } from '@gib/shared';
import { useVisits } from '../badges.ts';
import { ACCENT } from '../components/Place.tsx';

/** "Today", "Yesterday", or "Fri, Nov 27" (with the year once it isn't this one). */
function dayTitle(day: string): string {
  const now = new Date();
  if (day === dayKey(now)) return 'Today';
  if (day === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(y !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** The evidence: every compass check-in, newest first. */
export default function HistoryPage({ side }: { side: BadgeSide }) {
  const { log } = useVisits();
  const days = new Map<string, PastVisit[]>();
  for (const v of visitHistory(log, side)) days.set(v.day, [...(days.get(v.day) ?? []), v]);

  return (
    <div className="p-4 space-y-5">
      <section>
        <h2 className="text-lg font-semibold">Previous visits</h2>
        <p className="text-xs text-zinc-400 mt-1">Also known as The Evidence. Every compass check-in, newest first.</p>
      </section>

      {days.size === 0 && (
        <div className="rounded-2xl border border-dashed border-zinc-700 p-6 text-center space-y-2">
          <div className="text-5xl">🕵️</div>
          <p className="font-semibold">No previous visits. Suspicious.</p>
          <p className="text-sm text-zinc-300">Either you've never left the couch, or you're very good at covering your tracks.</p>
          <p className="text-xs text-zinc-500">Follow the compass to a place and check in. We'll start the file.</p>
        </div>
      )}

      {[...days].map(([day, visits]) => (
        <section key={day}>
          <h3 className="text-sm font-semibold text-zinc-300">{dayTitle(day)}</h3>
          <ul className="space-y-2 mt-2">
            {visits.map((v) => (
              <li key={v.id} className={`rounded-xl border border-zinc-800 p-3 ${ACCENT[v.side].card}`}>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-medium truncate">{v.side === 'beer' ? '🍺' : '🌿'} {v.name}</span>
                  <span className={`shrink-0 ${ACCENT[v.side].text}`}>visit #{v.nth}</span>
                </div>
                <p className="text-xs text-zinc-400 mt-1">{visitCaption(v)}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {days.size > 0 && <p className="text-[11px] text-zinc-500">Saved on this phone only. Your secret is safe-ish.</p>}
    </div>
  );
}
