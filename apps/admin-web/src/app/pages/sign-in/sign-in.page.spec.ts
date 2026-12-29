import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { I18nService } from '../../core/i18n.service';
import { SignInPage } from './sign-in.page';

/** Point navigator.languages at a list for one test; returns a restore function. */
function withBrowserLanguages(languages: string[]): () => void {
  const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'languages');
  Object.defineProperty(navigator, 'languages', { value: languages, configurable: true });
  return () => {
    delete (navigator as unknown as Record<string, unknown>)['languages'];
    if (original) Object.defineProperty(Navigator.prototype, 'languages', original);
  };
}

describe('SignInPage', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [SignInPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('follows the browser language (English here) and switches to Tamil on toggle', async () => {
    const fixture = TestBed.createComponent(SignInPage);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Sign in');
    expect(document.documentElement.lang).toBe('en');

    TestBed.inject(I18nService).toggle();
    await fixture.whenStable();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('உள்நுழைக');
    expect(document.documentElement.lang).toBe('ta');
    expect(localStorage.getItem('wso.lang')).toBe('ta');
  });

  it('starts in Tamil when the browser lists Tamil', async () => {
    const restore = withBrowserLanguages(['ta-IN', 'en-IN']);
    try {
      const fixture = TestBed.createComponent(SignInPage);
      await fixture.whenStable();
      expect((fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent?.trim()).toBe('உள்நுழைக');
      expect(document.documentElement.lang).toBe('ta');
    } finally {
      restore();
    }
  });

  it('keeps a choice stored on this device ahead of the browser language', async () => {
    localStorage.setItem('wso.lang', 'ta');
    const fixture = TestBed.createComponent(SignInPage);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent?.trim()).toBe('உள்நுழைக');
    expect(TestBed.inject(I18nService).chosen()).toBe(true);
  });

  it('keeps digits only and refuses an incomplete number without calling the API', async () => {
    const fixture = TestBed.createComponent(SignInPage);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const input = el.querySelector<HTMLInputElement>('#phone') as HTMLInputElement;
    const form = el.querySelector('form') as HTMLFormElement;

    input.value = '98765 4321';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(input.value).toBe('987654321');

    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(el.querySelector('#phone-error')?.textContent?.trim()).toBe('Enter a valid ten-digit mobile number.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });
});
