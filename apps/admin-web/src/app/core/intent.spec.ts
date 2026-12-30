import { afterEntryUrl, rememberIntent, takeIntent } from './intent';

describe('account intent', () => {
  beforeEach(() => sessionStorage.clear());

  it('is read once and then forgotten', () => {
    rememberIntent('paid');
    expect(takeIntent()).toBe('paid');
    expect(takeIntent()).toBeNull();
  });

  it('ignores anything that is not a known choice', () => {
    sessionStorage.setItem('wso.intent', 'free-forever');
    expect(takeIntent()).toBeNull();
  });

  it('sends a paid choice to the plan page and everything else to the dashboard', () => {
    rememberIntent('paid');
    expect(afterEntryUrl()).toBe('/app/subscription');
    rememberIntent('demo');
    expect(afterEntryUrl()).toBe('/app');
    expect(afterEntryUrl()).toBe('/app');
  });
});
