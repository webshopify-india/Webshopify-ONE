/**
 * Finds items by a name that was spoken (ADR-047). What a recogniser writes is close to the name and not the same: about one
 * letter in twelve is another one. So names are compared by how many letters differ, after letters that sound alike were made
 * one. It proposes; a person chooses.
 */
export interface SpokenName {
  id: string;
  name: string;
  nameTa: string | null;
}

/** Letters of Tamil that are mixed up in speech or in spelling, made one; doubled consonants single. */
const ALIKE: Record<string, string> = { ண: 'ன', ந: 'ன', ற: 'ர', ள: 'ல', ழ: 'ல', 'ீ': 'ி', 'ூ': 'ு', 'ே': 'ெ', 'ோ': 'ொ', ஈ: 'இ', ஊ: 'உ', ஏ: 'எ', ஓ: 'ஒ', ஷ: 'ச', ஸ: 'ச', ஜ: 'ச' };
const fold = (word: string) => [...word.normalize('NFC')].map((c) => ALIKE[c] ?? c).join('').replace(/(\p{L})்\1/gu, '$1');

/** The consonants of a word, by the sound, whichever script it is in: a brand is written "Colgate" and heard as "கோல்கேட்". */
const SOUND: Record<string, string> = {
  க: 'k', ங: 'n', ச: 's', ஞ: 'n', ட: 't', ண: 'n', த: 't', ந: 'n', ப: 'p', ம: 'm', ய: '', ர: 'r', ல: 'l', வ: 'v', ழ: 'l', ள: 'l', ற: 'r', ன: 'n', ஜ: 's', ஷ: 's', ஸ: 's', ஹ: '', ஃ: '',
  b: 'p', c: 'k', d: 't', f: 'p', g: 'k', j: 's', k: 'k', l: 'l', m: 'm', n: 'n', p: 'p', q: 'k', r: 'r', s: 's', t: 't', v: 'v', w: 'v', x: 'ks', z: 's',
};
const sound = (word: string) => [...word.toLowerCase().replace(/ch|sh/g, 's').replace(/ph/g, 'p').replace(/c(?=[eiy])/g, 's')].map((c) => SOUND[c] ?? '').join('').replace(/(.)\1+/g, '$1');

/** Words that carry a name: no figures, no "1 L", no single letter. */
const words = (text: string) => (text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !/\d/.test(w) && (w.match(/\p{L}/gu)?.length ?? 0) > 1).slice(0, 8);

/** Used again for each comparison: making two lists for each took two thirds of a search (WSO-075). */
let ROWS = [new Uint16Array(256), new Uint16Array(256)];

/** How many letters differ, as a part of the longer one; 1 as soon as it is more than `most`. */
function apart(a: string, b: string, most: number): number {
  const long = Math.max(a.length, b.length);
  const limit = Math.floor(most * long);
  if (long === 0 || Math.abs(a.length - b.length) > limit) return 1;
  if (b.length >= ROWS[0].length) ROWS = [new Uint16Array(b.length * 2), new Uint16Array(b.length * 2)];
  let [row, next] = ROWS;
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    next[0] = i;
    let least = i;
    const c = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (c === b.charCodeAt(j - 1) ? 0 : 1));
      next[j] = v;
      if (v < least) least = v;
    }
    if (least > limit) return 1;
    [row, next] = [next, row];
  }
  return row[b.length] / long;
}

/** Every run of neighbouring words, written as one, with how many words it leaves out: "பொன்னி அரிசி" is also asked for as "அரிசி". */
const runs = (all: string[], as: (word: string) => string) => {
  const made = all.map(as);
  return all.flatMap((_, i) => all.slice(i).map((__, n) => ({ text: made.slice(i, i + n + 1).join(''), written: all.slice(i, i + n + 1).join(''), without: all.length - n - 1 })));
};

/** More than this apart is another word. */
const MOST = 0.4;
/** A brand's consonants say less than its letters: they have to fit better, and there have to be some. */
const MOST_BY_SOUND = 0.25;

export class SpokenNames {
  private readonly names: Array<{ id: string; tamil: ReturnType<typeof runs>; sounds: ReturnType<typeof runs> }>;

  constructor(names: readonly SpokenName[]) {
    this.names = names.map(({ id, name, nameTa }) => ({
      id,
      tamil: runs(words(`${nameTa ?? ''} ${name}`).filter((w) => /\p{Script=Tamil}/u.test(w)), fold),
      sounds: runs(words(name).filter((w) => /[a-z]/i.test(w)), sound).filter((r) => r.text.length >= 3),
    }));
  }

  /** The nearest items, the best first; none where nothing is near. */
  find(said: string, limit = 5): string[] {
    const heard = words(said);
    if (heard.length === 0) return [];
    // What is said around a name ("அரிசி வேணும்") is left out at a price.
    const parts = runs(heard, fold);
    const sounds = runs(heard, sound).filter((r) => r.text.length >= 3);
    const near: Array<{ id: string; d: number }> = [];
    for (const n of this.names) {
      let best = 1;
      const look = (mine: typeof parts, theirs: typeof parts, most: number, more: number) => {
        for (const h of mine) for (const t of theirs) {
          // Of two names that sound alike, the one written so goes first.
          const cost = more + h.without * 0.1 + t.without * 0.02 + (h.written === t.written ? 0 : 0.01);
          if (cost < best) best = Math.min(best, apart(h.text, t.text, Math.min(most, best - cost)) + cost);
        }
      };
      look(parts, n.tamil, MOST, 0);
      look(sounds, n.sounds, MOST_BY_SOUND, 0.1);
      if (best < MOST + 0.1) near.push({ id: n.id, d: best });
    }
    return near.sort((a, b) => a.d - b.d).slice(0, limit).map((x) => x.id);
  }
}
