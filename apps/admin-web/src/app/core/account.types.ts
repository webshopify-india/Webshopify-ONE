import type { AccountAccess, AccountKind, BillingPeriod } from '@webshopify-one/contracts';

/** An organisation's plan as `GET /subscription` returns it. */
export interface SubscriptionView {
  id: string;
  kind: AccountKind;
  planCode: string;
  planName: string;
  planNameTa: string | null;
  period: BillingPeriod | null;
  status: string;
  periodStart: string;
  periodEnd: string;
  accessUntil: string;
}

export interface AccountView {
  subscription: SubscriptionView | null;
  access: AccountAccess;
  history: SubscriptionView[];
}

/** A paid plan as `GET /plans` offers it. */
export interface PlanOffer {
  code: string;
  name: string;
  nameTa: string | null;
  prices: Array<{ period: BillingPeriod; amount: number; currency: string }>;
  purchasable: boolean;
}

export interface PlansOffer {
  signupOpen: boolean;
  paymentsAvailable: boolean;
  demo: { code: string; name: string; nameTa: string | null; days: number } | null;
  plans: PlanOffer[];
}

export interface CheckoutStarted {
  intentId: string;
  planCode: string;
  period: BillingPeriod;
  amount: number;
  currency: string;
  provider: string;
  test: boolean;
  redirectUrl: string | null;
}
