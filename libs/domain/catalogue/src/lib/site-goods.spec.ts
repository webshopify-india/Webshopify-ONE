import { describe, expect, it } from 'vitest';
import { keptOffSite } from './site-goods';

const of = (name: string, hsnCode: string | null = null, nameTa: string | null = null) => keptOffSite({ name, nameTa, hsnCode });

describe('goods that stay off a shop website (ADR-050)', () => {
  it('goes by the HSN code, however many digits it has', () => {
    for (const code of ['2402', '240220', '24022010', '2404', '85434000', '21069020']) expect([code, of('Item', code)]).toEqual([code, 'tobacco']);
    expect(of('Item', '19011090')).toBe('infant');
    for (const code of ['2203', '2204', '220830']) expect([code, of('Item', code)]).toEqual([code, 'alcohol']);
    expect([of('Item', '3004'), of('Item', '300390')]).toEqual(['medicine', 'medicine']);
  });

  it('goes by the name where no code helps, in English and in Tamil', () => {
    for (const n of ['Cigarettes 10s', 'GOLD FLAKE KING', 'e-cigarette', 'Beedi bundle', 'Bidi', 'Chewing Tobacco', 'Pan-Masala 5 g', 'Gutkha', 'Gutka', 'Snuff 10 g']) expect([n, of(n)]).toEqual([n, 'tobacco']);
    for (const n of ['சிகரெட்', 'பீடிக்கட்டு', 'மெல்லும் புகையிலை', 'பான் மசாலா', 'மூக்குப்பொடி']) expect([n, of('Item', null, n)]).toEqual([n, 'tobacco']);
    for (const n of ['Lactogen 1', 'Cerelac Wheat', 'Feeding Bottle 250 ml', 'Baby food']) expect([n, of(n)]).toEqual([n, 'infant']);
    expect(of('Item', null, 'பால் புட்டி')).toBe('infant');
    // A wrong or general code does not let it through.
    expect(of('Cigarettes', '4813')).toBe('tobacco');
  });

  it('lets ordinary groceries pass', () => {
    for (const [n, code, ta] of [
      ['Toor Dal', '0713', 'துவரம் பருப்பு'], ['Vinegar', '2209', null], ['Ginger Beer', '2202', null], ['Milk 500 ml', '0401', 'பால்'], ['Garam Masala', '0910', 'கரம் மசாலா'], ['Water Bottle', '3924', 'தண்ணீர் பாட்டில்'],
      ['Baby Soap', '3401', 'குழந்தை சோப்பு'], ['Betel leaf', '1404', 'வெற்றிலை'], ['Sugarcane', null, 'கரும்பு'], ['Malt drink', '190190', null], ['Plaster', '3005', null], ['Pan 24 cm', '7323', null], ['Sigar', null, null],
    ] as const) expect([n, of(n, code, ta)]).toEqual([n, null]);
  });
});
