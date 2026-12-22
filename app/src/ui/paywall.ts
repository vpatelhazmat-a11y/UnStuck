import { $, $$, clicked, esc, setLink } from '../dom';
import { legalUrl, storeName } from '../links';
import { notify } from '../notify';
import { isPro, proChanged, setPro } from '../pro';
import { StoreError, type Plan, type PlanKind } from '../purchases';
import { api, shop } from '../services';
import { fanfare } from '../sound';
import { tally } from '../totals';
import { bigBurst } from './effects';
import { closeWhenDone, openSheet } from './sheets';
import { toast } from './toast';

/** Lilypip Pro: the paywall, buying, restoring, and the Pro button at the top. */

let plans: Plan[] = [];
let chosen = '';
let buying = false;

const message = (text: string): void => void ($('#proMsg').textContent = text);

/** `why` says what the person was reaching for. */
export async function openPaywall(why = 'More help from Pip on the hard days.'): Promise<void> {
  if (isPro()) return manage();
  tally('paywall');
  $('#proWhy').textContent = why;
  message('');
  setLink('#proTerms', legalUrl('terms'));
  setLink('#proPrivacy', legalUrl('privacy'));
  $('#proRestore').hidden = !shop.available;
  $('#plans').innerHTML = '<div class="skelrow"></div>'.repeat(3);
  $<HTMLButtonElement>('#proBuy').disabled = true;
  openSheet($('#proOv'), $('#proClose'));
  try {
    plans = await shop.plans();
    if (!plans.length) message('Plans aren’t available right now. Please try again later.');
  } catch {
    plans = [];
    message('Couldn’t load prices. Check your connection and try again.');
  }
  chosen = (plans.find((p) => p.kind === 'yearly') ?? plans[0])?.id ?? '';
  drawPlans();
}

/* ---------------- the plans ---------------- */

const KINDS: Readonly<Record<PlanKind, { name: string; per: string }>> = {
  yearly: { name: 'Yearly', per: '/year' },
  monthly: { name: 'Monthly', per: '/month' },
  lifetime: { name: 'Lifetime', per: ' once' },
};

function planNote(p: Plan): string {
  if (p.kind === 'lifetime') return 'Pay once, keep Pro forever';
  if (p.kind === 'monthly') return 'Billed monthly, cancel anytime';
  const trial = p.trialDays ? `${p.trialDays} days free, then ` : '';
  return trial + (p.perMonth ? `just ${p.perMonth} a month` : 'billed yearly');
}

function buyLabel(p: Plan): string {
  if (!shop.available) return 'Available in the iPhone and Android app';
  if (buying) return 'Opening the store…';
  if (p.kind === 'lifetime') return `Buy lifetime for ${p.price}`;
  return p.trialDays ? `Start ${p.trialDays}-day free trial` : `Subscribe for ${p.price}`;
}

/** The terms the stores want next to the button. */
function finePrint(p: Plan): string {
  if (p.kind === 'lifetime') return `One payment of ${p.price}. No subscription, nothing renews.`;
  const price = `${p.price} per ${p.kind === 'yearly' ? 'year' : 'month'}`;
  return [
    p.trialDays ? `Free for ${p.trialDays} days, then ${price}.` : `${price}.`,
    'Renews automatically until you cancel.',
    `Cancel anytime in your ${storeName()} subscription settings at least 24 hours before the renewal date.`,
    `Payment is charged to your ${storeName()} account ${p.trialDays ? 'when the free trial ends' : 'when you confirm'}.`,
  ].join(' ');
}

function drawPlans(): void {
  const button = $<HTMLButtonElement>('#proBuy');
  const plan = plans.find((p) => p.id === chosen);
  button.disabled = !plan || buying || !shop.available;
  $('#proFine').textContent = plan ? finePrint(plan) : '';
  if (plan) button.textContent = buyLabel(plan);
  $('#plans').innerHTML = plans
    .map((p) => {
      const on = p.id === chosen;
      const best = p.kind === 'yearly' ? '<span class="tag">Best value</span>' : '';
      const { name, per } = KINDS[p.kind];
      return `<button class="plan" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-plan="${esc(p.id)}">${best}<span class="dot" aria-hidden="true"></span><span class="pt"><b>${name}</b><small>${esc(planNote(p))}</small></span><span class="pp">${esc(p.price)}<small>${per}</small></span></button>`;
    })
    .join('');
}

function choosePlan(id: string | undefined): void {
  if (!id || buying) return;
  chosen = id;
  drawPlans();
  document.querySelector<HTMLElement>(`[data-plan="${CSS.escape(id)}"]`)?.focus();
}

/** The plans are one group of radio buttons, so the arrow keys move between them. */
function arrowKeys(e: KeyboardEvent): void {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!step || !plans.length) return;
  e.preventDefault();
  const at = plans.findIndex((p) => p.id === chosen);
  choosePlan(plans[(at + step + plans.length) % plans.length]!.id);
}

/* ---------------- buying ---------------- */

async function buy(): Promise<void> {
  if (buying || !chosen) return;
  buying = true;
  message('');
  drawPlans();
  try {
    const result = await shop.buy(chosen);
    if (result === 'pending') message('Your purchase is waiting for approval. Pro switches on as soon as it goes through.');
    if (result === 'purchased') await welcome();
  } catch (e) {
    message(e instanceof StoreError ? e.message : 'The purchase didn’t go through. If the store charged you, tap “Restore purchases”.');
  } finally {
    buying = false;
    drawPlans();
  }
}

async function welcome(): Promise<void> {
  tally('buy');
  setPro('store', true);
  closeWhenDone($('#proOv'));
  fanfare();
  bigBurst();
  void confirmWithServer();
  const trial = notify.available ? await shop.trial().catch(() => null) : null;
  toast(trial ? 'Welcome to Pro. Pip will remind you 2 days before the trial ends.' : 'Welcome to Pro. Thank you for supporting Lilypip.');
  if (!trial) return;
  if ((await notify.permission()) === 'prompt') await notify.ask();
  await notify.trialReminder(trial);
}

async function restore(): Promise<void> {
  const button = $<HTMLButtonElement>('#proRestore');
  button.disabled = true;
  message('Checking your purchases…');
  try {
    if (await shop.restore()) {
      setPro('store', true);
      closeWhenDone($('#proOv'));
      toast('Pro restored. Welcome back.');
      void confirmWithServer();
    } else message(`No Lilypip Pro purchase was found for this ${storeName()} account.`);
  } catch {
    message('Couldn’t reach the store. Check your connection and try again.');
  } finally {
    button.disabled = false;
  }
}

/** After a purchase or restore: let the server confirm it, so the higher AI limit applies right away. */
async function confirmWithServer(): Promise<void> {
  if (!api.enabled) return;
  try {
    setPro('server', (await api.refreshPurchases()).pro);
  } catch {
    /* The store tells the server too, a little later. */
  }
}

async function manage(): Promise<void> {
  const url = await shop.manageUrl().catch(() => null);
  if (url?.startsWith('https://')) window.open(url, '_blank', 'noopener');
  else toast(`You have Lilypip Pro. Thank you! Subscriptions can be managed in your ${storeName()} settings.`);
}

function drawProButton(): void {
  const pro = isPro();
  const button = $('#proBtn');
  button.classList.toggle('is-pro', pro);
  button.setAttribute('aria-label', pro ? 'Pro: manage your subscription' : 'Go Pro: get Lilypip Pro');
  $('#proLbl').textContent = pro ? 'Pro' : 'Go Pro';
  for (const chip of $$('.prochip')) chip.hidden = pro;
}

export function wirePaywall(): void {
  drawProButton();
  proChanged.on(drawProButton);
  $('#proBtn').addEventListener('click', () => void openPaywall());
  $('#proBuy').addEventListener('click', () => void buy());
  $('#proRestore').addEventListener('click', () => void restore());
  $('#plans').addEventListener('click', (e) => choosePlan(clicked(e, '[data-plan]')?.dataset.plan));
  $('#plans').addEventListener('keydown', arrowKeys);
}
