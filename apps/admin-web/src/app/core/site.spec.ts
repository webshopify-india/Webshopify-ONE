import { publicPath } from './site';

describe('publicPath', () => {
  it('gives each public page one address per language: English at the root, Tamil under /ta', () => {
    expect(publicPath('home', 'en')).toBe('/');
    expect(publicPath('home', 'ta')).toBe('/ta');
    expect(publicPath('pricing', 'en')).toBe('/pricing');
    expect(publicPath('pricing', 'ta')).toBe('/ta/pricing');
  });
});
