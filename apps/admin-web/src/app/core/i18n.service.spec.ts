import { TestBed } from '@angular/core/testing';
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

describe('I18nService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('shows a page language without making it the choice of the device', () => {
    const i18n = TestBed.inject(I18nService);
    expect(i18n.lang()).toBe('en'); // the test browser lists English
    i18n.use('ta');
    expect(i18n.lang()).toBe('ta');
    expect(document.documentElement.lang).toBe('ta');
    expect(i18n.chosen()).toBe(false);
    expect(localStorage.getItem('wso.lang')).toBeNull();
    expect(i18n.preferred()).toBe('en');
  });

  it('remembers a language chosen with a language control', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.set('ta');
    expect(i18n.choice()).toBe('ta');
    expect(i18n.chosen()).toBe(true);
    expect(localStorage.getItem('wso.lang')).toBe('ta');
    expect(i18n.preferred()).toBe('ta');
  });

  it('goes back to the choice of the device when a language page is left, and keeps the page language when there is none', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.use('ta');
    i18n.leavePage();
    expect(i18n.lang()).toBe('ta'); // no choice yet: keep reading in Tamil

    i18n.set('en');
    i18n.use('ta');
    i18n.leavePage();
    expect(i18n.lang()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('starts from the choice stored on the device', () => {
    localStorage.setItem('wso.lang', 'ta');
    const i18n = TestBed.inject(I18nService);
    expect(i18n.lang()).toBe('ta');
    expect(i18n.choice()).toBe('ta');
  });
});
