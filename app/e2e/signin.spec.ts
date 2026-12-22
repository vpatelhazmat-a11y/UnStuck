import { expect, test, type Browser, type Page } from '@playwright/test';
import { dump, open } from './helpers';

/**
 * Optional sign-in, which only the phone apps have, on a phone with a backup
 * of its own. The browser plays an iPhone here: a stand-in for the app's
 * native plugin holds the keychain, and the test answers for Apple and for the
 * account server. The backups go to the real local server.
 */

const API = 'http://localhost:8788';

/** The app on a pretend iPhone with Pro, one task, and `savedCode` in its iCloud Keychain. */
async function iphone(browser: Browser, task: string, savedCode = ''): Promise<Page> {
  const page = await browser.newPage();
  await page.addInitScript((code) => {
    if (code && !localStorage.getItem('keychain')) localStorage.setItem('keychain', code);
    const plugin: Record<string, (options: { value?: string }) => unknown> = {
      getSyncedSecret: () => ({ value: localStorage.getItem('keychain') }),
      setSyncedSecret: ({ value }) => localStorage.setItem('keychain', value!),
      removeSyncedSecret: () => localStorage.removeItem('keychain'),
      signInWithApple: () => ({ idToken: 'a-token-from-apple-for-tests' }),
      takeInbox: () => ({ ops: [] }),
      notificationStatus: () => ({ status: 'denied' }),
      setWidgetData: () => {},
      quietNotifications: () => {},
      addListener: () => {},
    };
    Object.assign(window, {
      CapacitorCustomPlatform: { name: 'ios', plugins: {} },
      Capacitor: {
        PluginHeaders: [{ name: 'UnstuckNative', methods: Object.keys(plugin).map((name) => ({ name, rtype: 'promise' })) }],
        nativePromise: async (_plugin: string, method: string, options: object) => plugin[method]!(options) ?? {},
      },
    });
  }, savedCode);
  await page.route(/\/v1\/account/, (route) =>
    route.fulfill({
      json: route.request().url().endsWith('/nonce')
        ? { nonce: 'a-nonce-for-tests-0000', expiresAt: Date.now() + 60_000 }
        : { signedIn: true, provider: 'apple', since: 1 },
    }),
  );

  const registered = page.waitForRequest(/\/v1\/device\/register/);
  await open(page);
  await dump(page, [task]);
  const { deviceId } = (await registered).postDataJSON() as { deviceId: string };
  await buyPro(page, deviceId);
  await page.locator('#setBtn').click();
  return page;
}

/** Buy Pro in the app, and tell the server the way RevenueCat would. */
async function buyPro(page: Page, deviceId: string): Promise<void> {
  const now = Date.now();
  const event = {
    id: `e2e-${deviceId}`,
    type: 'INITIAL_PURCHASE',
    app_user_id: deviceId,
    entitlement_ids: ['pro'],
    expiration_at_ms: now + 864e5,
    event_timestamp_ms: now,
  };
  const told = await page.request.post(`${API}/v1/webhooks/revenuecat`, { headers: { authorization: 'e2e-only-webhook-secret' }, data: { event } });
  expect(told.ok()).toBe(true);
  await page.locator('#proBtn').click();
  await page.locator('#proBuy').click();
  await expect(page.locator('#proLbl')).toHaveText('Pro');
}

/** Turn on backup and return its recovery code. */
async function turnOnBackup(page: Page): Promise<string> {
  await page.locator('#bkOn').click();
  const code = (await page.locator('#bkCode').innerText()).replace(/\s/g, '');
  await page.locator('#bkSaved').click();
  return code;
}

const keychain = (page: Page): Promise<string | null> => page.evaluate(() => localStorage.getItem('keychain'));

test('signing in on a phone with its own backup asks first, then puts both together', async ({ browser }) => {
  const first = await iphone(browser, 'Do the taxes');
  const saved = await turnOnBackup(first);
  const second = await iphone(browser, 'Water the plants', saved);
  const own = await turnOnBackup(second);
  expect(own).not.toBe(saved);

  await second.locator('#acIn').click();
  await expect(second.locator('#askH')).toHaveText('You have two backups');
  expect(await keychain(second)).toBe(saved);
  await second.locator('#askBtns').getByRole('button', { name: 'Put them together' }).click();
  await expect(second.locator('#askOv')).toBeHidden();
  await expect(second.locator('#acOut')).toBeFocused();
  await expect(second.locator('#acBody')).toContainText('Your recovery code is saved in your iCloud Keychain');
  await second.locator('#bkShow').click();
  await expect(second.locator('#bkCode')).toHaveText(saved);
  expect(await keychain(second)).toBe(saved);

  await first.locator('#bkNow').click();
  for (const page of [first, second]) {
    await expect(page.locator('#board')).toContainText('Do the taxes');
    await expect(page.locator('#board')).toContainText('Water the plants');
  }
});

test('two backups kept apart both stay, and Settings says so', async ({ browser }) => {
  const saved = await turnOnBackup(await iphone(browser, 'Do the taxes'));
  const page = await iphone(browser, 'Water the plants', saved);
  const own = await turnOnBackup(page);
  await page.locator('#acIn').click();
  await page.locator('#askBtns').getByRole('button', { name: 'Keep them apart' }).click();
  await expect(page.locator('#acBody')).toContainText('You have two backups');
  await expect(page.locator('#acBoth')).toBeVisible();
  await page.locator('#bkShow').click();
  await expect(page.locator('#bkCode')).toHaveText(own);
  expect(await keychain(page)).toBe(saved);

  await page.locator('#acDel').click();
  await expect(page.locator('#askBody')).toContainText('isn’t open on this phone');
});
