/**
 * Goods a shop may not put on its website (ADR-050). The laws call nearly everything an advertisement, a label or a
 * notice included, so a name with a price is not taken for less. What decides is the HSN code, and for goods whose
 * law knows no exception also the name, as many shops give no code. Who reads this list for a court: the sources are
 * RC-109 to RC-114 in the Research-Verification-Log.
 */
export const KEPT_OFF_REASONS = ['tobacco', 'infant', 'alcohol', 'medicine'] as const;
export type KeptOffReason = (typeof KEPT_OFF_REASONS)[number];

const BY_CODE: ReadonlyArray<[RegExp, KeptOffReason]> = [
  [/^24/, 'tobacco'], // tobacco, and since 2022 products with nicotine (2404)
  [/^854340/, 'tobacco'], // electronic cigarettes
  [/^21069020/, 'tobacco'], // pan masala: often with tobacco, and the code does not say
  [/^190110/, 'infant'],
  [/^220[3-8]/, 'alcohol'], // vinegar is 2209
  [/^300[34]/, 'medicine'],
];

const word = (list: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`, 'iu');
/** Tamil words take endings; they count from their beginning. */
const stem = (list: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${list})`, 'iu');

const BY_NAME: ReadonlyArray<[RegExp, KeptOffReason]> = [
  [word('(?:e-?)?cigar(?:ette|et|illo)?s?|be{1,2}di(?:e?s)?|bidis?|biris?|tobacco|gut(?:k|kh)a|pan ?masala|paan ?masala|khaini|zarda|snuff|hookah|hukkah?|shisha|vapes?|nicotine|gold flake|marlboro|navy cut|cool lip'), 'tobacco'],
  [stem('சிகரெட்|சிகரட்|பீடி|புகையிலை|குட்கா|பான் ?மசாலா|மூக்குப் ?பொடி|ஹூக்கா|சுருட்டு'), 'tobacco'],
  // The first six are the examples in BPNI's book on the Act.
  [word('lactogen|nestogen|lactodex|amul ?spray|cerelac|farex|nestum|dexolac|infant (?:formula|milk|food|cereal)|baby (?:food|cereal|milk powder)|(?:feeding|baby|milk) bottles?'), 'infant'],
  [stem('பால் ?புட்டி|குழந்தை(?:கள்)? ?(?:உணவு|பால்)|செரலாக்|லாக்டோஜென்'), 'infant'],
];

export interface SiteGoods {
  name: string;
  nameTa: string | null;
  hsnCode: string | null;
}

/** Why an item stays off the website; null when nothing speaks against it. Medicines and alcohol without a code are not recognised. */
export function keptOffSite(item: SiteGoods): KeptOffReason | null {
  const code = item.hsnCode ?? '';
  for (const [shape, reason] of BY_CODE) if (shape.test(code)) return reason;
  const names = `${item.name}\n${item.nameTa ?? ''}`.normalize('NFC').replace(/[ \t_/-]+/g, ' ');
  for (const [shape, reason] of BY_NAME) if (shape.test(names)) return reason;
  return null;
}
