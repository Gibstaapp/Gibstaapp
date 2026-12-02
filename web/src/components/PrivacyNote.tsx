import { useState } from 'react';

/** The privacy note, as a full-screen sheet. Opened from the first screen and from Settings. Keep it true: change it when the app's data use changes. */
export function PrivacyNote({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[3000] bg-black/70 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Terms and privacy" onClick={onClose}>
      <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-zinc-900 border border-zinc-700 p-5 text-sm text-zinc-300 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-zinc-100">Terms &amp; privacy</h2>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-zinc-400">×</button>
        </div>
        <p className="text-xs text-zinc-500">Effective December 2, 2026. We will post changes here and change this date.</p>
        <h3 className="font-semibold text-zinc-100 pt-1">Terms of use</h3>
        <p><b>21 or older.</b> Gibstaapp is for adults of legal drinking and cannabis-purchase age (21+ in the U.S.). Please enjoy responsibly and never drive impaired.</p>
        <p><b>Information only.</b> We don't sell alcohol or cannabis, take orders, or deliver. We are not affiliated with any bar, store or brand listed. Cannabis is legal only where state law allows, and it is still illegal under U.S. federal law. Follow the laws where you are.</p>
        <p><b>It can be wrong.</b> Prices, hours and happy hours come from places' own websites, OpenStreetMap, Overture Maps and people's reports, and may be out of date or mistaken. Check with the place before you go. The app is provided "as is", with no warranty, and we are not liable for decisions you make from it.</p>
        <p><b>Reports.</b> Only send prices you actually saw. Don't post anything false, abusive or unrelated. We may remove any report, and a report is removed automatically after 90 days.</p>
        <h3 className="font-semibold text-zinc-100 pt-1">Privacy</h3>
        <p><b>No account, no ads, no tracking.</b> Gibstaapp doesn't ask who you are. We do not honor or need "Do Not Track" because nothing tracks you across sites.</p>
        <p><b>Your location</b> is used to find places near you. It stays in your phone's memory and is not saved. To load places and prices, the app sends the map area you're looking at (a square about 7 miles wide) and your approximate position to our price service, and the map tiles come from OpenStreetMap's servers. Those services can see your network address like any website does; ours keeps only a scrambled version of it to stop abuse.</p>
        <p><b>Saved on your phone only:</b> your settings, your check-ins and badges, and your visit history. Clear your browser data to erase them; that is also how you delete them.</p>
        <p><b>Price reports you send</b> (item, price, place, date) are shared with everyone who uses the app, kept 90 days, and don't include your name or location. A report is removable by the phone that sent it, or ask us to remove it.</p>
        <p><b>Where it runs:</b> the website is hosted on GitHub Pages and the price service on Cloudflare; both keep ordinary server logs under their own policies.</p>
        <p><b>Your rights.</b> We hold no account data about you. If you are in the EU/UK or California you may ask what we hold, or ask us to delete it; contact us below.</p>
        <h3 className="font-semibold text-zinc-100 pt-1">Data sources</h3>
        <p>Map data © OpenStreetMap contributors, available under the Open Database License (ODbL). Some place details come from Overture Maps Foundation data (see overturemaps.org for its license and attribution). Prices also come from bars' own websites and menus and from people's reports.</p>
        <h3 className="font-semibold text-zinc-100 pt-1">Contact</h3>
        <p>Corrections, removal requests or privacy questions: open an issue at <a className="underline" href="https://github.com/Gibstaapp/Gibstaapp/issues" target="_blank" rel="noopener noreferrer">github.com/Gibstaapp/Gibstaapp/issues</a>.</p>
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
        You must be 21 or older to use Gibstaapp. Please enjoy responsibly and don't drive impaired. · <button className="underline" onClick={() => setOpen(true)}>Terms &amp; privacy</button>
      </p>
      {open && <PrivacyNote onClose={() => setOpen(false)} />}
    </>
  );
}
