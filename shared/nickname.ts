/**
 * Nicknames are public, so a name that is a slur or a swear word is refused when it is picked or changed (never when an existing name is
 * recovered or looked up). One list for the website (instant message) and the Worker (final say). No dependencies, browser-safe.
 *
 * Two views of the name are checked: with the separators kept (whole words, so "Scunthorpe", "Cassidy" and "Dickens" pass) and squashed
 * together ("f u c k", "f.u.c.k"). Only long, unambiguous words are matched inside other letters; short ones only as a whole word.
 */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '+': 't' };

const fold = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[0134577@$!+]/g, (c) => LEET[c] ?? c);

/** Matched anywhere in the squashed name (no innocent English word contains these). */
const INSIDE = ['fuck', 'shit', 'bitch', 'nigger', 'nigga', 'faggot', 'motherfuck', 'cocksuck', 'asshole', 'bastard', 'whore', 'dickhead', 'jackass', 'dumbass', 'wetback', 'tranny', 'rapist'];
/** Matched only as a whole word (they sit inside real words and names: Scunthorpe, Cassidy, Dickens, Peacock, Tittle, Raper...). */
const WHOLE = new Set(['cunt', 'cock', 'dick', 'ass', 'arse', 'piss', 'fag', 'fags', 'tit', 'tits', 'twat', 'coon', 'spic', 'kike', 'chink', 'rape', 'slut', 'retard', 'retarded', 'cum', 'wank', 'wanker', 'bollocks', 'prick', 'porn', 'dyke', 'pussy', 'paki', 'gook', 'beaner', 'pedo', 'nazi', 'hitler']);

/** Does this nickname contain a slur or swear word? */
export function isOffensiveNick(nick: string): boolean {
  const folded = fold(nick);
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => WHOLE.has(w))) return true;
  const squashed = folded.replace(/[^a-z]/g, '').replace(/(.)\1{2,}/g, '$1$1');
  if (INSIDE.some((w) => squashed.includes(w))) return true;
  // Spaced-out letters ("f u c k", "s.h.i.t") become one word only when the pieces are single letters.
  const singles = folded.split(/[^a-z]+/).filter(Boolean);
  if (singles.length >= 3 && singles.every((w) => w.length <= 2)) { const joined = singles.join(''); if (WHOLE.has(joined) || INSIDE.some((w) => joined.includes(w))) return true; }
  return false;
}

export const OFFENSIVE_NICK_MESSAGE = 'Please pick a different nickname. Names are public.';
