import { describe, expect, it } from 'vitest';
import { nextCode } from './terminals.service';

describe('the code of the counter that follows another', () => {
  it('is the next one no counter of the branch has or had', () => {
    expect([['K1', []], ['K1', ['K1', 'K2']], ['K9', ['K9']], ['K9', ['K1', 'K9']], ['1', ['1']], ['A', ['A']]].map(([code, taken]) => nextCode(code as string, new Set(taken as string[])))).toEqual(['K2', 'K3', 'K1', 'K2', 'T1', 'A1']);
  });
  it('goes on with other letters, and says when none is left', () => {
    const all = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((l) => [...'123456789'].map((d) => l + d));
    expect(nextCode('K1', new Set(all.filter((c) => c.startsWith('K'))))).toBe('A1');
    expect(nextCode('K1', new Set(all))).toBeNull();
  });
});
