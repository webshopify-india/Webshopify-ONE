import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { accountAccess } from '@webshopify-one/contracts';
import type { AccountView, SubscriptionView } from '../../core/account.types';
import { SessionStore } from '../../core/session.store';
import { ShellLayout } from './shell.layout';

const DAY = 86_400_000;

function account(kind: 'demo' | 'paid', endInDays: number, graceDays = 0): AccountView {
  const periodEnd = new Date(Date.now() + endInDays * DAY);
  const accessUntil = new Date(periodEnd.getTime() + graceDays * DAY);
  const subscription: SubscriptionView = {
    id: 's1',
    kind,
    planCode: kind === 'demo' ? 'DEMO' : 'RETAIL',
    planName: kind === 'demo' ? 'Demo' : 'Retail',
    planNameTa: null,
    period: kind === 'demo' ? null : 'monthly',
    status: 'active',
    periodStart: new Date(Date.now() - DAY).toISOString(),
    periodEnd: periodEnd.toISOString(),
    accessUntil: accessUntil.toISOString(),
  };
  return { subscription, access: accountAccess({ kind, periodEnd, accessUntil }), history: [subscription] };
}

describe('ShellLayout account line', () => {
  let session: SessionStore;
  let notice: () => HTMLElement | null;
  let settle: () => Promise<unknown>;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [ShellLayout],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    const fixture = TestBed.createComponent(ShellLayout);
    session = TestBed.inject(SessionStore);
    notice = () => (fixture.nativeElement as HTMLElement).querySelector('.shell__notice');
    settle = () => fixture.whenStable();
    await settle();
  });

  it('says how many demo days are left and links to the plans', async () => {
    session.account.set(account('demo', 5));
    await settle();
    expect(notice()?.querySelector('span')?.textContent).toBe('Demo: 5 days left.');
    expect(notice()?.querySelector('a')?.getAttribute('href')).toBe('/app/subscription');

    session.account.set(account('demo', 0.5));
    await settle();
    expect(notice()?.querySelector('span')?.textContent).toBe('Demo: 1 day left.');
  });

  it('says the demo has ended once the account is read-only', async () => {
    session.account.set(account('demo', -1));
    await settle();
    expect(notice()?.classList.contains('shell__notice--stop')).toBe(true);
    expect(notice()?.textContent).toContain('Your demo has ended.');
  });

  it('warns during the grace days of a paid plan and says so when it has lapsed', async () => {
    session.account.set(account('paid', -1, 3));
    await settle();
    expect(notice()?.classList.contains('shell__notice--warn')).toBe(true);
    expect(notice()?.textContent).toContain('Payment is due. 2 days left');

    session.account.set(account('paid', -5, 3));
    await settle();
    expect(notice()?.textContent).toContain('Your plan has lapsed.');
  });

  it('says nothing while a paid plan is running', async () => {
    session.account.set(account('paid', 20, 3));
    await settle();
    expect(notice()).toBeNull();
  });
});
