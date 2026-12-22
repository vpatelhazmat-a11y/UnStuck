import { Capacitor } from '@capacitor/core';
import {
  INTRO_ELIGIBILITY_STATUS,
  PACKAGE_TYPE,
  PURCHASES_ERROR_CODE,
  Purchases,
  type CustomerInfo,
  type PurchasesPackage,
} from '@revenuecat/purchases-capacitor';

/**
 * Lilypip Pro purchases. One small interface over RevenueCat so the paywall
 * never talks to a store directly, plus a fake store for development and tests.
 *
 * Products (set up in RevenueCat, see docs/SETUP.md): an offering whose packages
 * are Monthly, Annual (with a 7-day free trial) and Lifetime, all granting the
 * entitlement `pro`.
 */

export const ENTITLEMENT = 'pro';

export type PlanKind = 'yearly' | 'monthly' | 'lifetime';

export interface Plan {
  id: string;
  kind: PlanKind;
  /** Localized price from the store, e.g. "$34.99" or "34,99 €". */
  price: string;
  /** Localized price per month, for the yearly plan. */
  perMonth: string | null;
  /** Free trial length in days, when this person can still get one. */
  trialDays: number | null;
}

export type BuyResult = 'purchased' | 'cancelled' | 'pending';

export interface Store {
  /** False in a browser: purchases only exist in the store apps. */
  readonly available: boolean;
  configure(appUserId: string): Promise<void>;
  plans(): Promise<Plan[]>;
  buy(planId: string): Promise<BuyResult>;
  restore(): Promise<boolean>;
  isPro(): Promise<boolean>;
  manageUrl(): Promise<string | null>;
  onChange(cb: (pro: boolean) => void): void;
  /** A free trial that will turn into a paid subscription, if there is one. */
  trial(): Promise<Trial | null>;
}

export interface Trial {
  endsAt: number;
  /** Localized price charged when the trial ends, if known. */
  price: string | null;
}

export class StoreError extends Error {}

const proOf = (ci: CustomerInfo): boolean => Boolean(ci.entitlements.active[ENTITLEMENT]?.isActive);

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return amount.toFixed(2);
  }
}

function trialDaysOf(p: PurchasesPackage): number | null {
  const intro = p.product.introPrice;
  if (!intro || intro.price !== 0) return null;
  const unit = intro.periodUnit.toUpperCase();
  const days = unit === 'DAY' ? 1 : unit === 'WEEK' ? 7 : unit === 'MONTH' ? 30 : unit === 'YEAR' ? 365 : 0;
  return days ? days * intro.periodNumberOfUnits : null;
}

const KIND: Partial<Record<PACKAGE_TYPE, PlanKind>> = {
  [PACKAGE_TYPE.ANNUAL]: 'yearly',
  [PACKAGE_TYPE.MONTHLY]: 'monthly',
  [PACKAGE_TYPE.LIFETIME]: 'lifetime',
};

/* ---------------- RevenueCat (iPhone and Android) ---------------- */

class RevenueCatStore implements Store {
  readonly available = true;
  private packages = new Map<string, PurchasesPackage>();
  private appUserId = '';
  private ready: Promise<void> | null = null;

  constructor(private readonly apiKey: string) {}

  configure(appUserId: string): Promise<void> {
    this.appUserId = appUserId;
    return this.need();
  }

  /** RevenueCat has to be set up before anything else. If that failed, the next call tries again. */
  private async need(): Promise<void> {
    if (!this.appUserId) throw new StoreError('Purchases are still loading. Please try again in a moment.');
    this.ready ??= Purchases.configure({ apiKey: this.apiKey, appUserID: this.appUserId }).catch((e: unknown) => {
      this.ready = null;
      throw e;
    });
    await this.ready;
  }

  async plans(): Promise<Plan[]> {
    await this.need();
    const offerings = await Purchases.getOfferings();
    const pkgs = offerings.current?.availablePackages ?? [];
    let eligible: Record<string, { status: INTRO_ELIGIBILITY_STATUS }> = {};
    if (Capacitor.getPlatform() === 'ios') {
      try {
        eligible = await Purchases.checkTrialOrIntroductoryPriceEligibility({ productIdentifiers: pkgs.map((p) => p.product.identifier) });
      } catch {
        eligible = {};
      }
    }
    const plans: Plan[] = [];
    this.packages.clear();
    for (const p of pkgs) {
      const kind = KIND[p.packageType];
      if (!kind) continue;
      this.packages.set(p.identifier, p);
      const trial = trialDaysOf(p);
      const iosStatus = eligible[p.product.identifier]?.status;
      const trialOk = trial && (Capacitor.getPlatform() !== 'ios' || iosStatus === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE);
      plans.push({
        id: p.identifier,
        kind,
        price: p.product.priceString,
        perMonth: kind === 'yearly' ? money(Math.round((p.product.price / 12) * 100) / 100, p.product.currencyCode) : null,
        trialDays: trialOk ? trial : null,
      });
    }
    const order: PlanKind[] = ['yearly', 'monthly', 'lifetime'];
    return plans.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  }

  async buy(planId: string): Promise<BuyResult> {
    await this.need();
    const pkg = this.packages.get(planId);
    if (!pkg) throw new StoreError('That plan is no longer available. Please reopen this screen.');
    try {
      const r = await Purchases.purchasePackage({ aPackage: pkg });
      return proOf(r.customerInfo) ? 'purchased' : 'pending';
    } catch (e) {
      const code = (e as { code?: PURCHASES_ERROR_CODE }).code;
      if (code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return 'cancelled';
      if (code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) return 'pending';
      throw e;
    }
  }

  async restore(): Promise<boolean> {
    await this.need();
    return proOf((await Purchases.restorePurchases()).customerInfo);
  }

  async isPro(): Promise<boolean> {
    await this.need();
    return proOf((await Purchases.getCustomerInfo()).customerInfo);
  }

  async manageUrl(): Promise<string | null> {
    await this.need();
    return (await Purchases.getCustomerInfo()).customerInfo.managementURL;
  }

  async trial(): Promise<Trial | null> {
    await this.need();
    const ent = (await Purchases.getCustomerInfo()).customerInfo.entitlements.active[ENTITLEMENT];
    if (!ent?.isActive || ent.periodType !== 'TRIAL' || !ent.willRenew || !ent.expirationDateMillis) return null;
    let price: string | null = null;
    try {
      const offerings = await Purchases.getOfferings();
      price = offerings.current?.availablePackages.find((p) => p.product.identifier === ent.productIdentifier)?.product.priceString ?? null;
    } catch {
      price = null;
    }
    return { endsAt: ent.expirationDateMillis, price };
  }

  onChange(cb: (pro: boolean) => void): void {
    void this.need()
      .then(() => Purchases.addCustomerInfoUpdateListener((ci) => cb(proOf(ci))))
      .catch(() => {});
  }
}

/* ---------------- browser: no purchases ---------------- */

const noStore: Store = {
  available: false,
  configure: async () => {},
  plans: async () => [
    { id: 'yearly', kind: 'yearly', price: '$34.99', perMonth: '$2.92', trialDays: 7 },
    { id: 'monthly', kind: 'monthly', price: '$4.99', perMonth: null, trialDays: null },
    { id: 'lifetime', kind: 'lifetime', price: '$79.99', perMonth: null, trialDays: null },
  ],
  buy: async () => {
    throw new StoreError('Lilypip Pro is available in the iPhone and Android apps.');
  },
  restore: async () => false,
  isPro: async () => false,
  manageUrl: async () => null,
  trial: async () => null,
  onChange: () => {},
};

/* ---------------- fake store: development and automated tests only ---------------- */

export class FakeStore implements Store {
  readonly available = true;
  pro = (() => {
    try {
      return localStorage.getItem('unstuck.fakePro') === '1';
    } catch {
      return false;
    }
  })();
  private listeners: Array<(pro: boolean) => void> = [];
  /** Next buy() outcome, for tests. */
  next: BuyResult | 'error' = 'purchased';
  configure = async (): Promise<void> => {};
  plans = async (): Promise<Plan[]> => noStore.plans();
  async buy(): Promise<BuyResult> {
    await new Promise((r) => setTimeout(r, 300));
    if (this.next === 'error') throw new StoreError('The card was declined (fake store).');
    if (this.next === 'purchased') {
      this.pro = true;
      try {
        localStorage.setItem('unstuck.fakePro', '1');
      } catch {
        /* ignore */
      }
      this.listeners.forEach((l) => l(true));
    }
    return this.next;
  }
  restore = async (): Promise<boolean> => this.pro;
  isPro = async (): Promise<boolean> => this.pro;
  manageUrl = async (): Promise<string | null> => null;
  /** Set by tests to pretend a trial is running. */
  trialEnds: number | null = null;
  trial = async (): Promise<Trial | null> => (this.pro && this.trialEnds ? { endsAt: this.trialEnds, price: '$34.99' } : null);
  onChange(cb: (pro: boolean) => void): void {
    this.listeners.push(cb);
  }
}

export function createStore(env: { iosKey: string; androidKey: string; fake: boolean }): Store {
  if (env.fake) {
    const fake = new FakeStore();
    // Reachable from the browser console and automated tests, to try cancelled, pending and failed purchases.
    (globalThis as { __fakeStore?: FakeStore }).__fakeStore = fake;
    return fake;
  }
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Purchases')) return noStore;
  const key = Capacitor.getPlatform() === 'ios' ? env.iosKey : env.androidKey;
  return key ? new RevenueCatStore(key) : noStore;
}
