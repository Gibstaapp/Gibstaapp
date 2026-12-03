import { useEffect, useState } from 'react';
import { checkinsEnabled, fetchPerson, fetchPlaceCommunity, type PersonSummary, type PlaceCommunity as Stats } from '../checkinsApi.ts';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const niceDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * What everyone has done at one place: who checked in first, who goes most ("Gibby has been here 10 times"), and how far
 * those people have been ("Gibby has been to 100 places"). Beer places only; shows nothing when sharing is off or offline.
 */
export default function PlaceCommunity({ venueId, refresh = 0 }: { venueId: string; refresh?: number }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [people, setPeople] = useState<Record<string, PersonSummary>>({});
  useEffect(() => {
    if (!checkinsEnabled) return;
    let live = true;
    setStats(null);
    void fetchPlaceCommunity(venueId).then(async (s) => {
      if (!live || !s) return;
      setStats(s);
      const nicks = [...new Set([s.first?.nick, s.top[0]?.nick].filter((n): n is string => !!n))];
      const got = await Promise.all(nicks.map((n) => fetchPerson(n)));
      if (live) setPeople(Object.fromEntries(got.filter((p): p is PersonSummary => !!p).map((p) => [p.nick, p])));
    });
    return () => { live = false; };
  }, [venueId, refresh]);

  if (!checkinsEnabled || !stats) return null;
  const { first, top } = stats;
  const reach = (nick: string) => (people[nick] ? ` · has been to ${plural(people[nick].places, 'place')}` : '');
  if (!first) return <p className="text-sm text-zinc-400">🥇 Nobody has checked in here yet. Be the first!</p>;
  return (
    <section className="space-y-1 text-sm" aria-label="Check-ins here">
      <p><span className="text-amber-400 font-semibold">🥇 First here:</span> <b>{first.nick}</b> <span className="text-zinc-400">({niceDay(first.day)}){reach(first.nick)}</span></p>
      {top[0] && <p><span className="text-zinc-300">🍻 <b>{top[0].nick}</b> has been here {plural(top[0].visits, 'time')}</span>{top[0].nick !== first.nick ? <span className="text-zinc-400">{reach(top[0].nick)}</span> : null}</p>}
      {top.length > 1 && <p className="text-xs text-zinc-400">{top.slice(1).map((t) => `${t.nick} ${t.visits}×`).join(' · ')} · {plural(stats.total, 'person', 'people')} checked in so far</p>}
      {top.length <= 1 && <p className="text-xs text-zinc-400">{plural(stats.total, 'person', 'people')} checked in so far</p>}
    </section>
  );
}
