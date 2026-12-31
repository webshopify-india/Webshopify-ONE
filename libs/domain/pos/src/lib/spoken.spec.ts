import { SpokenNames } from './spoken';

const shop = new SpokenNames([
  { id: 'ponni', name: 'Ponni Rice 5 kg', nameTa: 'பொன்னி அரிசி 5 கிலோ' },
  { id: 'rice', name: 'Rice', nameTa: 'அரிசி' },
  { id: 'toor', name: 'Toor Dal', nameTa: 'துவரம் பருப்பு' },
  { id: 'urad', name: 'Urad Dal', nameTa: 'உளுத்தம் பருப்பு' },
  { id: 'brinjal', name: 'Brinjal', nameTa: 'கத்தரிக்காய்' },
  { id: 'gingelly', name: 'Gingelly Oil 1 L', nameTa: 'நல்லெண்ணெய் 1 லி' },
  { id: 'colgate', name: 'Colgate Strong Teeth 100 g', nameTa: null },
  { id: 'tea', name: 'Tea', nameTa: null },
]);

describe('items by a spoken name', () => {
  it('finds the name as it is written, and puts the name that is only that before a longer one', () => {
    expect(shop.find('அரிசி.')).toEqual(['rice', 'ponni']);
    expect(shop.find('பொன்னி அரிசி')[0]).toBe('ponni');
    expect(shop.find('துவரம்பருப்பு')[0]).toBe('toor');
  });
  it('finds it with a letter that sounds alike, a letter wrong, or words around it', () => {
    expect(shop.find('கத்திரிக்காய்')[0]).toBe('brinjal');
    expect(shop.find('நல்லெண்ணை')[0]).toBe('gingelly');
    expect(shop.find('நள்ளென்னெய்')[0]).toBe('gingelly');
    expect(shop.find('அரிசி வேணும்')[0]).toBe('rice');
  });
  it('puts the name that is written so before one that only sounds alike', () => {
    const alike = new SpokenNames([{ id: 'other', name: 'x', nameTa: 'பல்லி' }, { id: 'school', name: 'x', nameTa: 'பள்ளி' }]);
    expect(alike.find('பள்ளி')).toEqual(['school', 'other']);
    expect(alike.find('பல்லி')).toEqual(['other', 'school']);
  });
  it('offers both where a word belongs to both', () => {
    expect(shop.find('பருப்பு').sort()).toEqual(['toor', 'urad']);
  });
  it('finds a brand written in English by its sound', () => {
    expect(shop.find('கோல்கேட்')).toEqual(['colgate']);
  });
  it('offers nothing for nothing, for other words, and for figures', () => {
    for (const said of ['', '.', 'ம்', 'மழை பெய்கிறது', '100', 'வணக்கம்']) expect(shop.find(said)).toEqual([]);
  });
});
