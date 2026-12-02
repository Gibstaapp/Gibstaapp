import { useState } from 'react';

/** The privacy note, as a full-screen sheet. Opened from the first screen and from Settings. Keep it true: change it when the app's data use changes. */
export function PrivacyNote({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[3000] bg-black/70 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Privacy note" onClick={onClose}>
      <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-zinc-900 border border-zinc-700 p-5 text-sm text-zinc-300 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-zinc-100">Privacy note</h2>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-zinc-400">×</button>
        </div>
        <p><b>No account, no ads, no tracking.</b> Gibstaapp doesn't ask who you are.</p>
        <p><b>Your location</b> is used to find places near you. It stays in your phone's memory and is not saved. To load places and prices, the app sends the map area you're looking at (a square about 7 miles wide) and your approximate position to our price service, and the map tiles come from OpenStreetMap's servers. Those services can see your network address like any website does; ours keeps only a scrambled version of it to stop abuse.</p>
        <p><b>Saved on your phone only:</b> your settings, your check-ins and badges, and your visit history. Clear your browser data to erase them.</p>
        <p><b>Price reports you send</b> (item, price, place, date) are shared with everyone who uses the app. They don't include your name or location. A report is removable by the phone that sent it.</p>
        <p><b>Where it runs:</b> the website is hosted on GitHub Pages and the price service on Cloudflare; both keep ordinary server logs.</p>
        <p className="text-xs text-zinc-500">Prices and hours come from bars' own websites, OpenStreetMap, Overture Maps and people's reports, and can be wrong or out of date. Check with the place before you go.</p>
      </div>
    </div>
  );
}

/** "Must be 21+" + a Privacy link: the small print at the bottom of the first screen and in Settings. */
export function AgeAndPrivacy({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className={`text-[11px] text-zinc-500 text-center ${className}`}>
        You must be 21 or older to use Gibstaapp. Please enjoy responsibly and don't drive impaired. · <button className="underline" onClick={() => setOpen(true)}>Privacy</button>
      </p>
      {open && <PrivacyNote onClose={() => setOpen(false)} />}
    </>
  );
}
