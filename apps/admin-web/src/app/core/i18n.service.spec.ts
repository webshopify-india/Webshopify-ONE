import { I18nService } from './i18n.service';

describe('I18nService.fromBrowser', () => {
  it('picks Tamil when the browser lists Tamil anywhere, English otherwise', () => {
    expect(I18nService.fromBrowser(['ta-IN', 'en'])).toBe('ta');
    expect(I18nService.fromBrowser(['en-US', 'ta'])).toBe('ta');
    expect(I18nService.fromBrowser(['en-IN'])).toBe('en');
    expect(I18nService.fromBrowser(['hi-IN', 'en'])).toBe('en');
    expect(I18nService.fromBrowser([])).toBe('en');
    expect(I18nService.fromBrowser(['tag'])).toBe('en'); // not a Tamil tag
  });
});
