import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { I18nService } from '../../core/i18n.service';
import { SignInPage } from './sign-in.page';

describe('SignInPage', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [SignInPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('renders Tamil first and switches to English on toggle', async () => {
    const fixture = TestBed.createComponent(SignInPage);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('உள்நுழைக');
    expect(document.documentElement.lang).toBe('ta');

    TestBed.inject(I18nService).toggle();
    await fixture.whenStable();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Sign in');
    expect(document.documentElement.lang).toBe('en');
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
    expect(el.querySelector('#phone-error')?.textContent?.trim()).toBe('சரியான 10 இலக்க மொபைல் எண்ணை உள்ளிடவும்.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });
});
