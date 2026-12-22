import { expect, test, type Page } from '@playwright/test';
import { dump, open, openTask } from './helpers';

/** The app never throws away what someone did: their words, their place on the page, or their choices. */

async function addStones(page: Page, stones: string[]): Promise<void> {
  for (const stone of stones) {
    await page.locator('#fAddIn').fill(stone);
    await page.locator('#fAdd button').click();
    await expect(page.locator('#fSteps')).toContainText(stone);
  }
}

test('words typed while Pip is sorting stay in the notepad', async ({ page }) => {
  await open(page);
  let answer = (): void => {};
  const typedMore = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/v1/ai/sort', async (route) => {
    await typedMore;
    await route.continue();
  });
  const notepad = page.locator('#dumpText');
  await notepad.fill('buy stamps');
  await page.locator('#sortBtn').click();
  await expect(page.locator('#sortBtn')).toHaveText('Sorting');
  await notepad.press('End');
  await notepad.pressSequentially('\nwater the fern');
  answer();
  await expect(page.locator('#board')).toContainText(/buy stamps/i);
  await expect(notepad).toHaveValue('water the fern');
});

test('breaking a task down again can give back the stones that were there', async ({ page }) => {
  await open(page);
  await dump(page, ['sort the garage']);
  await openTask(page, 'sort the garage');
  await addStones(page, ['find the light switch', 'make a pile for the tip']);
  await page.locator('#fBreak').click();
  await expect(page.locator('#bAct')).toHaveText('Put mine back');
  await expect(page.locator('#fSteps')).not.toContainText('find the light switch');
  await page.locator('#bAct').click();
  await expect(page.locator('#fSteps li')).toHaveCount(2);
  await expect(page.locator('#fSteps')).toContainText('find the light switch');
});

test('the keyboard keeps its place after ticking a stone and switching the jar', async ({ page }) => {
  await open(page);
  await dump(page, ['write to grandma']);
  await openTask(page, 'write to grandma');
  await addStones(page, ['find a pen', 'find a card']);
  const first = page.locator('#fSteps li').first().locator('.chk');
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAccessibleName('Untick step 1');
  await expect(first).toBeFocused();

  await page.locator('#winsBtn').click();
  const week = page.locator('#winsSeg [data-d="7"]');
  await week.focus();
  await page.keyboard.press('Enter');
  await expect(week).toHaveAttribute('aria-pressed', 'true');
  await expect(week).toBeFocused();
});

test('undo brings back a deleted task and a removed stone', async ({ page }) => {
  await open(page);
  await dump(page, ['paint the fence', 'feed the cat']);
  await openTask(page, 'paint the fence');
  await addStones(page, ['buy a brush', 'open the tin']);
  await page.locator('#fSteps li').first().getByRole('button', { name: 'Remove step 1' }).click();
  await expect(page.locator('#fSteps li')).toHaveCount(1);
  await page.locator('#toastUndo').click();
  await expect(page.locator('#fSteps li').first()).toContainText('buy a brush');

  await page.locator('#fDel').click();
  await expect(page.locator('#board')).not.toContainText(/paint the fence/i);
  await page.locator('#toastUndo').click();
  await expect(page.locator('#board')).toContainText(/paint the fence/i);
  await expect(page.locator('#sTitle')).toHaveText(/paint the fence/i);
  await expect(page.locator('#fSteps li')).toHaveCount(2);
});

test('a banner someone closed stays closed when they come back', async ({ page }) => {
  await page.route('**/v1/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), banner: 'Pip is moving house tonight.' } });
  });
  await open(page);
  await expect(page.locator('#banner')).toBeVisible();
  await page.locator('#bannerX').click();
  const again = page.waitForResponse('**/v1/config');
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await again;
  await expect(page.locator('#banner')).toBeHidden();
});

test('sample tasks grow nothing, and “Delete my data” leaves a fresh start', async ({ page }) => {
  await open(page);
  const saved = (key: string): Promise<string | null> => page.evaluate((k) => localStorage.getItem(`CapacitorStorage.unstuck.v1.${k}`), key);
  await page.locator('#fSteps li:not(.done) .chk').first().click();
  await expect(page.locator('#bTxt')).toContainText('Next:');
  expect(JSON.parse((await saved('moments')) ?? '{"life":0}').life).toBe(0);

  await dump(page, ['return the drill']);
  await page.locator('#setBtn').click();
  await page.locator('#delBtn').click();
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.locator('#sampleNote')).toBeVisible();
  await expect(page.locator('#board')).not.toContainText(/return the drill/i);
  expect(await saved('tasks')).toBeNull();
});
