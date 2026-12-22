import { compareVersions } from '@unstuck/shared';
import { $, $$, clicked, scrollToElement } from './dom';
import { adoptLiveTimer, notificationStatus, onInbox, quietNotifications } from './native';
import { notify } from './notify';
import { noteActivity, noteVisit } from './nudge';
import { loadStarters } from './offline';
import { buzz, hideNativeSplash, onAppState, onBackButton, onOpenUrl } from './platform';
import { loadPro, setPro } from './pro';
import { loadMoments } from './progress';
import { loadNudges, nudges, planNudges, scheduleNudges, syncTrialReminder } from './reminders';
import { api, shop, syncer } from './services';
import { focusChanged, loadTasks, redraw, redrawn, state, tasksSaved } from './state';
import * as store from './storage';
import { loadTotals, openTotals, sendTotals, tally } from './totals';
import { wireAccountPanel } from './ui/accountPanel';
import { pauseAi, wireAi } from './ui/ai';
import { drawSaveStatus, wireBackupPanel } from './ui/backupPanel';
import { wireCompany } from './ui/company';
import { wireDump } from './ui/dump';
import { splash, wireEffects } from './ui/effects';
import { greet, idle } from './ui/greetings';
import { wireJar } from './ui/jar';
import { onNotification, openLink, readOutside } from './ui/outside';
import { wirePaywall } from './ui/paywall';
import { closePick, wirePick } from './ui/pick';
import { pilesAreOld, wirePiles } from './ui/piles';
import { wirePlan } from './ui/plan';
import { setIdleLine, wireRiver } from './ui/river';
import { drawScrollCheck, wireSettings } from './ui/settings';
import { wireShare } from './ui/shareWin';
import { closeSheet, trapFocus, wireSheets } from './ui/sheets';
import { wireSwitches } from './ui/switches';
import { restoreTimer, tellPhone, tick, timerChanged, wireTimer } from './ui/timer';
import { banner, toast, wireToast } from './ui/toast';
import { wireWardrobe } from './ui/wardrobe';
import { publishWidgets } from './widgets';

/** Starts the app: loads what was saved, wires the screen up, and says hello. Each part lives in its own file in ui/. */

export async function start(): Promise<void> {
  await store.initStorage();
  store.onSaveError(() => toast('Couldn’t save just now. Your changes are kept until the app closes.'));
  loadPro();
  loadTasks();
  restoreTimer();
  loadNudges();
  loadMoments();
  loadTotals();

  wireSheets();
  wireToast();
  wireEffects();
  wireSwitches();
  wireTabs();
  wireKeys();
  // These draw themselves again after every change, in this order.
  wireAi();
  wirePiles();
  wirePlan();
  wireRiver();
  wireTimer();
  wireCompany();
  wireDump();
  wirePick();
  wireWardrobe();
  wireJar();
  wireShare();
  wirePaywall();
  wireBackupPanel();
  wireAccountPanel();
  wireSettings();
  wireFollowers();
  setIdleLine(idle);
  redraw();
  hideNativeSplash();
  splash();

  // Pip greets after the notes from outside are in, so she names the right stone.
  void readOutside().finally(() => setTimeout(greet, 900));
  onInbox(() => void readOutside());
  onOpenUrl((url) => openLink(url.host, url.pathname.replace(/^\//, '')));
  notify.onAction(onNotification);
  onAppState((active) => (active ? comeBack() : leave()));
  void loadStarters();
  void adoptLiveTimer().then(tellPhone);
  void notify.prepare().then(quietlyAllowNudges);
  void readServerSettings();
  void connectBackup();
  void connectStore();
}

/** Widgets, nudges and backup follow the tasks. */
function wireFollowers(): void {
  redrawn.on(publishWidgets);
  focusChanged.on(publishWidgets);
  timerChanged.on(publishWidgets);
  redrawn.on(scheduleNudges);
  tasksSaved.on(() => syncer.changed());
}

/* ---------------- the page as a whole ---------------- */

/** The tab bar on phones: jump to a section, and light up the one in the middle of the screen. */
function wireTabs(): void {
  const tabs = $$('#tabs button');
  $('#tabs').addEventListener('click', (e) => {
    const section = document.getElementById(clicked(e, '[data-go]')?.dataset.go ?? '');
    if (!section) return;
    scrollToElement(section);
    buzz('tap');
  });
  const middle = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) if (isIntersecting) tabs.forEach((b) => b.classList.toggle('on', b.dataset.go === target.id));
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  for (const b of tabs) middle.observe($(`#${b.dataset.go}`));
}

/** Escape on a keyboard and the back button on Android close whatever is on top. */
function wireKeys(): void {
  document.addEventListener('keydown', (e) => {
    trapFocus(e);
    if (e.key === 'Escape' && !closeSheet() && closePick()) $('#pickBtn').focus();
  });
  onBackButton(() => closeSheet() || closePick());
}

/* ---------------- coming and going ---------------- */

/** When the app was last opened or brought back. 0 while it's away. */
let opened = Date.now();

function comeBack(): void {
  tick();
  void readOutside();
  void readServerSettings();
  void syncer.run();
  void syncTrialReminder();
  tally('open');
  if (!$('#setOv').hidden) void drawScrollCheck();
  // A new day may have started while the app was away: routines wake, due labels move on.
  if (pilesAreOld()) redraw();
  if (state.sample) return;
  opened = Date.now();
  noteActivity(nudges, opened, 'open');
  scheduleNudges();
}

function leave(): void {
  // Save first: the phone may stop the app at any moment from here on.
  store.flush();
  void syncer.run();
  if (opened) noteVisit(nudges, (Date.now() - opened) / 60_000);
  opened = 0;
  void Promise.allSettled([planNudges(), sendTotals()]).then(store.flush);
}

/* ---------------- after the first screen ---------------- */

/** On iPhone, nudges can arrive quietly without asking. The full permission is asked for later, at a good moment. */
async function quietlyAllowNudges(): Promise<void> {
  if (!notify.available || state.sample || !nudges.on) return;
  if ((await notificationStatus()) === 'prompt') await quietNotifications();
  scheduleNudges();
}

/** The switches the server controls: AI, the totals, and a banner. */
async function readServerSettings(): Promise<void> {
  const config = await api.config();
  if (!config) return;
  openTotals(config.countsEnabled === true);
  const tooOld = compareVersions(__APP_VERSION__, config.minAppVersion) < 0;
  banner(tooOld ? 'A newer version of Lilypip is ready. Update from the store to keep everything working.' : config.banner);
  pauseAi(!config.aiEnabled);
}

async function connectBackup(): Promise<void> {
  if (!api.enabled) return;
  await syncer.init();
  drawSaveStatus();
  await syncer.run();
}

/** Ask the store and the server about Pro. Offline, the last answer stands. */
async function connectStore(): Promise<void> {
  if (api.enabled)
    void api
      .me()
      .then((me) => setPro('server', me.pro))
      .catch(() => {});
  if (!shop.available) return;
  try {
    await shop.configure(api.deviceId);
    shop.onChange((pro) => {
      setPro('store', pro);
      void syncTrialReminder();
    });
    setPro('store', await shop.isPro());
    await syncTrialReminder();
  } catch {
    /* Offline or the store is down. */
  }
}
