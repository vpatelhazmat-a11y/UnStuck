import { expect, test } from '@playwright/test';
import { dump, open, openTask } from './helpers';

test('opens with the sample tasks, ready to try, with no script errors', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('#sTitle')).toHaveText('Do the taxes');
  await expect(page.locator('#sampleNote')).toBeVisible();
  await expect(page.locator('#saveSt')).toHaveText('Sample, not saved');
  await expect(page.locator('#fSteps li')).toHaveCount(9);
  expect(errors).toEqual([]);
});

test('a brain dump replaces the samples and sorts into piles', async ({ page }) => {
  const errors = await open(page);
  await dump(page, ['water the plants', 'email the landlord about the leak', 'plan a birthday party']);
  await expect(page.locator('#sampleNote')).toBeHidden();
  await expect(page.locator('#board')).not.toContainText('Do the taxes');
  await expect(page.locator('#saveSt')).toHaveText('Saved on this device');
  expect(errors).toEqual([]);
});

test('breaking a task down makes stones, and ticking one moves Pip on', async ({ page }) => {
  await open(page);
  await dump(page, ['water the plants']);
  await openTask(page, 'water the plants');
  await page.locator('#fBreak').click();
  await expect(page.locator('#fSteps li')).not.toHaveCount(0);
  expect(await page.locator('#fSteps li').count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('#sMeta')).toContainText('Stone 1 of');
  await page.locator('#fSteps li .chk').first().click();
  await expect(page.locator('#fSteps li').first()).toHaveClass(/done/);
  await expect(page.locator('#sMeta')).toContainText('Stone 2 of');
});

test('tasks and progress survive a reload', async ({ page }) => {
  await open(page);
  await dump(page, ['water the plants', 'renew the car insurance']);
  await openTask(page, 'water the plants');
  await page.locator('#fBreak').click();
  await page.locator('#fSteps li .chk').first().click();
  await expect(page.locator('#sMeta')).toContainText('Stone 2 of');
  await page.reload();
  await expect(page.locator('#board')).toContainText(/renew the car insurance/i);
  await expect(page.locator('#sTitle')).toHaveText(/water the plants/i);
  await expect(page.locator('#sMeta')).toContainText('Stone 2 of');
});

test('the five-minute timer runs, pauses and resets', async ({ page }) => {
  await open(page);
  await expect(page.locator('#tTime')).toHaveText('5:00');
  await page.locator('#tMain').click();
  await expect(page.locator('#tMain')).toHaveText('Pause');
  await expect(page.locator('#tTime')).not.toHaveText('5:00', { timeout: 4_000 });
  await page.locator('#tMain').click();
  await expect(page.locator('#tMain')).toHaveText('Keep going');
  const paused = await page.locator('#tTime').textContent();
  await page.waitForTimeout(1_500);
  await expect(page.locator('#tTime')).toHaveText(paused!);
  await page.locator('#tReset').click();
  await expect(page.locator('#tTime')).toHaveText('5:00');
});

test('sorting still works offline, without the AI', async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);
  await page.locator('#dumpText').fill('buy milk\ncall the bank');
  await page.locator('#sortBtn').click();
  await expect(page.locator('#board')).toContainText(/buy milk/i);
  await expect(page.locator('#board')).toContainText(/call the bank/i);
});

test('the paywall shows all three plans and a purchase unlocks Pro', async ({ page }) => {
  await open(page);
  await page.locator('#proBtn').click();
  await expect(page.locator('#proOv')).toBeVisible();
  await expect(page.locator('#plans [role=radio]')).toHaveCount(3);
  await expect(page.locator('#plans')).toContainText('$34.99');
  await expect(page.locator('#plans')).toContainText('$4.99');
  await expect(page.locator('#plans')).toContainText('$79.99');
  await page.locator('#proBuy').click();
  await expect(page.locator('#proOv')).toBeHidden();
  await expect(page.locator('#proLbl')).toHaveText('Pro');
});
