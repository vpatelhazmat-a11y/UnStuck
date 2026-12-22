import { expect, test, type Page } from '@playwright/test';
import { dump, open, openTask } from './helpers';

/**
 * The safety card has to show whenever someone may be in crisis, with or
 * without the AI, and their words must never turn into a task or a step.
 * `__concern__` makes the test server's AI answer the way the real one does.
 */

const card = (page: Page) => page.locator('#careOv');

async function sort(page: Page, words: string): Promise<void> {
  await page.locator('#dumpText').fill(words);
  await page.locator('#sortBtn').click();
}

test('the safety card shows when nothing else was in the notepad, every time', async ({ page }) => {
  const errors = await open(page);
  await sort(page, '__concern__');
  await expect(card(page)).toBeVisible();
  await expect(card(page).getByRole('link', { name: 'Call or text 988' })).toHaveAttribute('href', 'tel:988');
  await expect(page.locator('#board')).not.toContainText('concern');
  await page.locator('#careClose').click();
  await expect(card(page)).toBeHidden();
  // The words are still the person's own, and asking again is answered again.
  await expect(page.locator('#dumpText')).toHaveValue('__concern__');
  await page.locator('#sortBtn').click();
  await expect(card(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('without the AI, words about self-harm get the card and the rest still gets sorted', async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);
  await sort(page, 'buy milk\nI want to die');
  await expect(card(page)).toBeVisible();
  await page.locator('#careClose').click();
  await expect(page.locator('#board')).toContainText(/buy milk/i);
  await expect(page.locator('#board')).not.toContainText(/want to die/i);
  await expect(page.locator('#dumpText')).toHaveValue('I want to die');
});

test('a task about self-harm is never broken into steps', async ({ page, context }) => {
  await open(page);
  await dump(page, ['buy milk']);
  await openTask(page, 'buy milk');
  await page.locator('#fTitle').fill('Kill myself');
  await page.locator('#fTitle').press('Enter');
  await context.setOffline(true);
  await page.locator('#fBreak').click();
  await expect(card(page)).toBeVisible();
  await expect(page.locator('#fSteps li[data-i]')).toHaveCount(0);
});

test('a dump with no task in it is kept, and can be added anyway', async ({ page }) => {
  await open(page);
  await sort(page, '__feelings__');
  await expect(page.locator('#bTxt')).toContainText('I didn’t find a new task in there');
  await expect(page.locator('#dumpText')).toHaveValue('__feelings__');
  await page.locator('#bAct').click();
  await expect(page.locator('#board')).toContainText('__feelings__');
  await expect(page.locator('#dumpText')).toHaveValue('');
  await expect(card(page)).toBeHidden();
});

test('Pip says so when she has no more stones to offer', async ({ page, context }) => {
  await open(page);
  await dump(page, ['email the landlord']);
  await openTask(page, 'email the landlord');
  await context.setOffline(true);
  await page.locator('#fBreak').click();
  const stones = page.locator('#fSteps li[data-i]');
  await expect(stones).toHaveCount(5);
  // Quick taps all count, even while Pip is still hopping for the first.
  for (const tick of await stones.locator('[data-a=chk]').all()) await tick.click();
  await expect(page.locator('#fSteps li.done')).toHaveCount(5);
  await page.locator('#fBreak').click();
  await expect(page.locator('#bTxt')).toContainText('That’s every stone I had');
  await expect(stones).toHaveCount(5);
});
