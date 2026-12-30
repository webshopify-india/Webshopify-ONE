import { mainAnchor } from './public-chrome';

describe('mainAnchor', () => {
  it('points at the main content of the page itself, whatever the address carries', () => {
    expect(mainAnchor('/')).toBe('/#main');
    expect(mainAnchor('/ta')).toBe('/ta#main');
    expect(mainAnchor('/ta/pricing?x=1')).toBe('/ta/pricing#main');
    expect(mainAnchor('/app/products#main')).toBe('/app/products#main');
  });
});
