import { useState } from 'react';
import { AREAS, type UserProfile } from '@gib/shared';
import { nearestAreaCode } from '../../../shared/here.ts';
import { api } from '../api.ts';
import { reportPosition } from '../here.ts';
import { Logo } from '../components/Place.tsx';
import { AgeAndPrivacy } from '../components/PrivacyNote.tsx';

/** iPhones only hand out the compass from a tap, so it is asked for first, straight from the button. */
async function askForCompass() {
  const ask = (window as any).DeviceOrientationEvent?.requestPermission as undefined | (() => Promise<string>);
  if (!ask) return;
  try { if ((await ask()) === 'granted') localStorage.setItem('gib.compassOk', '1'); } catch { /* the compass page offers it again */ }
}

/** One position, or null if it isn't allowed or doesn't arrive. */
const findMe = () => new Promise<GeolocationCoordinates | null>((resolve) => {
  if (!navigator.geolocation || !window.isSecureContext) return resolve(null);
  navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), () => resolve(null), { maximumAge: 60_000, timeout: 15_000 });
});

/** The first thing a new visitor sees. One button; everything else lives in Settings. */
export default function Welcome({ profile, onDone }: { profile: UserProfile; onDone: (p: UserProfile) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await askForCompass();
      const me = await findMe();
      if (me) reportPosition(me);
      // Remember the nearest area code as the stand-in for when location is off.
      const code = me && nearestAreaCode({ lat: me.latitude, lng: me.longitude });
      const home = code ? { homeZip: code, lat: AREAS[code].lat, lng: AREAS[code].lng } : {};
      onDone(await api.saveProfile({ ...profile, ...home, onboarded: true }));
    } catch (e: any) {
      setError(e.message ?? String(e));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh max-w-md mx-auto flex flex-col justify-center p-6 gap-6 text-center">
      <div className="flex flex-col items-center">
        <Logo size={96} />
        <h1 className="text-3xl font-bold mt-4">Welcome to <span className="text-green-400">Gibsta</span><span className="text-amber-400">app</span></h1>
      </div>
      <ul className="text-left text-sm space-y-2 mx-auto">
        {[['🍺', 'Beer deals nearby'], ['🌿', 'Weed deals, tax included'], ['🏅', 'Badges for regulars']].map(([icon, text]) => (
          <li key={icon} className="flex gap-2"><span>{icon}</span><span>{text}</span></li>
        ))}
      </ul>
      <div className="rounded-2xl bg-amber-500/10 border border-amber-700/60 p-4 text-sm text-left space-y-2">
        <p className="text-amber-100/90">
          📡 Tap Let's go and Gibstaapp sniffs out your area, and wherever you wander next. Like a bloodhound, but thirstier.
        </p>
        <p className="text-xs text-amber-100/70">
          Uses your location; map servers see the area searched. Location off? Pick an area in Settings. Price locator uses your location data.
        </p>
      </div>
      {error && <p className="text-red-300 text-sm">{error}</p>}
      <button onClick={go} disabled={busy} className="w-full rounded-2xl bg-amber-500 text-black text-lg font-bold py-4 disabled:opacity-60">
        {busy ? 'Sniffing out your area…' : "Let's go 🧭"}
      </button>
      <AgeAndPrivacy />
    </div>
  );
}
