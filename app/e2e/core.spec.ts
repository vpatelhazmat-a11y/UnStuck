import { expect, test } from '@playwright/test';
import { dump, goDark, open, openTask } from './helpers';

test('opens with the sample tasks, ready to try, with no script errors', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('#sTitle')).toHaveText('Do the taxes');
  await expect(page.locator('#sampleNote')).toBeVisible();
  await expect(page.locator('#saveSt')).toHaveText('Sample, not saved');
  await expect(page.locator('#fSteps li')).toHaveCount(9);
  expect(errors).toEqual([]);
});

test('Pip says hello to someone new and leads to the brain dump', async ({ page }) => {
  await open(page);
  await expect(page.locator('#bTxt')).toHaveText('Hi, I’m Pip. These tasks are just a sample. What’s on your mind?');
  await page.waitForTimeout(1200); // past the moment Pip would offer to pick up an old task
  await expect(page.locator('#bubble')).not.toContainText('Yesterday');
  await page.getByRole('button', { name: 'Start a brain dump' }).click();
  await expect(page.locator('#dumpText')).toBeFocused();
});

test('a deadline in a brain dump becomes the due date', async ({ page }) => {
  await open(page);
  await dump(page, ['water the plants', 'call the bank by tomorrow']);
  await expect(page.locator('#bTxt')).toContainText('Sorted 2 things into piles, 1 with a due date.');
  await expect(page.locator('.card', { hasText: /call the bank/i }).locator('.duetag')).toHaveText('Due tomorrow');
  await expect(page.locator('.card', { hasText: /water the plants/i }).locator('.duetag')).toHaveCount(0);
});

test('the keyboard shortcut is only mentioned where there is a keyboard', async ({ page, isMobile }) => {
  await open(page);
  await expect(page.locator('#dumpNote')).toContainText('One thought per line or comma.');
  if (isMobile) await expect(page.locator('#dumpNote')).not.toContainText('Ctrl');
  else await expect(page.locator('#dumpNote')).toContainText('Ctrl+Enter works too.');
});

test('dark mode follows the phone until someone chooses', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page);
  const html = page.locator('html');
  await expect(html).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).not.toHaveClass(/dark/);
  await goDark(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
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

test('opening a task while Pip is still picking keeps the one you opened', async ({ page }) => {
  await open(page);
  await dump(page, ['water the plants', 'renew the car insurance', 'plan a birthday party', 'book a dentist visit']);
  await page.locator('#pickBtn').click();
  await page.locator('#pickPop button').first().click();
  // The wheel is spinning now. Choose a task by hand before it stops.
  await page.locator('.card .open', { hasText: /book a dentist visit/i }).click();
  await expect(page.locator('#sTitle')).toHaveText(/book a dentist visit/i);
  await page.waitForTimeout(6_000);
  await expect(page.locator('#sTitle')).toHaveText(/book a dentist visit/i);
});

test('a dump of only commas and spaces sorts nothing and keeps the samples', async ({ page }) => {
  const errors = await open(page);
  let sortCalls = 0;
  page.on('request', (r) => {
    if (r.url().includes('/v1/ai/sort')) sortCalls++;
  });
  await page.locator('#dumpText').fill('   \n , , ;');
  await page.locator('#sortBtn').click();
  await expect(page.locator('#bTxt')).toContainText('Pop anything in the notepad first');
  await expect(page.locator('#sampleNote')).toBeVisible();
  await expect(page.locator('#sTitle')).toHaveText('Do the taxes');
  expect(sortCalls).toBe(0);
  expect(errors).toEqual([]);
});

test('dumping a task that is already in the piles does not add it twice', async ({ page }) => {
  await open(page);
  await dump(page, ['buy milk', 'fix the bike']);
  await page.locator('#dumpText').fill('Buy milk.');
  await page.locator('#sortBtn').click();
  await expect(page.locator('#bTxt')).toContainText('already in your piles');
  await expect(page.locator('.card', { hasText: /buy milk/i })).toHaveCount(1);
});

test('settings shows no stray dots when the legal pages are not set up', async ({ page }) => {
  await open(page);
  await page.locator('#setBtn').click();
  const row = page.locator('#setOv .prolinks', { hasText: 'Version' });
  await expect(row).toContainText('Version');
  await expect(row).not.toContainText('·', { useInnerText: true });
});

test('the header fits on one row, and sound and dark mode are in Settings', async ({ page }) => {
  await open(page);
  const tops = await page.locator('.top > button:visible').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await page.locator('#setBtn').click();
  await expect(page.locator('#setH')).toBeInViewport();
  await page.locator('label:has(#stDark)').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('#themeBtn')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('label:has(#stSound)').click();
  await expect(page.locator('#soundBtn')).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('sign-in is offered only in the phone apps, never in a browser', async ({ page }) => {
  await open(page);
  await page.locator('#setBtn').click();
  await expect(page.locator('#setH')).toBeVisible();
  await expect(page.locator('#acSec')).toBeHidden();
  await expect(page.locator('#bkSec')).toBeVisible();
});

test('a due date shows on the card, survives a reload, and can be cleared', async ({ page }) => {
  await open(page);
  await dump(page, ['send the rent form']);
  await openTask(page, 'send the rent form');
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await page.locator('#fDue').fill(tomorrow);
  const card = page.locator('.card', { hasText: 'send the rent form' });
  await expect(card.locator('.duetag')).toHaveText('Due tomorrow');
  await page.reload();
  await expect(page.locator('.card', { hasText: 'send the rent form' }).locator('.duetag')).toHaveText('Due tomorrow');
  await openTask(page, 'send the rent form');
  await expect(page.locator('#fDue')).toHaveValue(tomorrow);
  await page.locator('#fDue').fill('');
  await expect(page.locator('.card', { hasText: 'send the rent form' }).locator('.duetag')).toHaveCount(0);
});

test('a routine rests after it is done, and undo brings it back', async ({ page }) => {
  await open(page);
  await dump(page, ['take out the bins']);
  await openTask(page, 'take out the bins');
  await page.locator('#fRepeat').selectOption({ label: 'Every day' });
  const card = page.locator('.card', { hasText: 'take out the bins' });
  await expect(card).toContainText('Every day');
  await page.locator('#fDone').click();
  await expect(page.locator('#restList')).toContainText('Take out the bins');
  await expect(page.locator('#restList')).toContainText('back tomorrow');
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#restList li')).toHaveCount(1);
  await page.locator('#winsBtn').click();
  await page.locator('[data-back]').click();
  await page.locator('#winsClose').click();
  await expect(card).toHaveCount(1);
  await expect(page.locator('#restSec')).toBeHidden();
});

test('a start cue is kept, and the jar can show the last seven days', async ({ page }) => {
  const errors = await open(page);
  await dump(page, ['water the plants']);
  await openTask(page, 'water the plants');
  await page.locator('#fAddIn').fill('fill the can');
  await page.locator('#fAdd button').click();
  await page.locator('#fCue').fill('After coffee');
  await page.locator('#fCue').press('Enter');
  await expect(page.locator('#bTxt')).toHaveText('Okay. After coffee: fill the can');
  await page.locator('#fSteps .chk').first().click();
  await page.reload();
  await expect(page.locator('#fCue')).toHaveValue('After coffee');
  await page.locator('#winsBtn').click();
  await expect(page.locator('#winsH')).toHaveText('Today’s jar');
  await page.locator('#winsSeg [data-d="7"]').click();
  await expect(page.locator('#winsH')).toHaveText('This week’s jar');
  await expect(page.locator('#winsSum')).toContainText('1 stone crossed');
  expect(errors).toEqual([]);
});

test('Pip looks back on the week on a Monday, once', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-06-13T12:00:00'));
  await open(page);
  await dump(page, ['water the plants']);
  await openTask(page, 'water the plants');
  await page.locator('#fAddIn').fill('fill the can');
  await page.locator('#fAdd button').click();
  await page.locator('#fSteps .chk').first().click();
  await expect(page.locator('#planSub')).toHaveText('1 of 1 stones');
  await page.waitForTimeout(600);
  await page.evaluate(() => sessionStorage.clear());
  await page.clock.setSystemTime(new Date('2026-06-15T09:00:00'));
  await page.reload();
  await expect(page.locator('#bTxt')).toHaveText('1 stone crossed this week. Every one counts.', { timeout: 8000 });
  await page.locator('#bAct').click();
  await expect(page.locator('#winsH')).toHaveText('This week’s jar');
});

test('after three stones in a day, Pip mentions Pro quietly, once a week', async ({ page }) => {
  await open(page);
  await dump(page, ['water the plants']);
  await openTask(page, 'water the plants');
  for (const s of ['one', 'two', 'three', 'four']) {
    await page.locator('#fAddIn').fill(s);
    await page.locator('#fAdd button').click();
  }
  for (let i = 0; i < 3; i++) {
    await page.locator('#fSteps li:not(.done) .chk').first().click();
    await expect(page.locator('#planSub')).toHaveText(`${i + 1} of 4 stones`);
    await page.waitForTimeout(900);
  }
  await expect(page.locator('#bTxt')).toContainText('Pro has 60 AI helps a day', { timeout: 12000 });
  await page.locator('#bAct').click();
  await expect(page.locator('#proH')).toBeVisible();
});

test('sharing a win leaves the task name out unless it is switched on', async ({ page }) => {
  const errors = await open(page);
  await dump(page, ['Wash the car']);
  await openTask(page, 'Wash the car');
  for (const s of ['Find the bucket', 'Fill it', 'Rinse it off']) {
    await page.locator('#fAddIn').fill(s);
    await page.locator('#fAdd button').click();
  }
  await page.locator('#fDone').click();
  await expect(page.locator('#bAct')).toHaveText('Show someone');
  await expect(page.locator('#cele')).toBeHidden({ timeout: 5000 });
  await page.locator('#bAct').click();
  await expect(page.locator('#shareOv')).toBeVisible();
  await expect(page.locator('#shareName')).not.toBeChecked();
  const picture = () => page.locator('#shareCv').evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await expect.poll(async () => (await picture()).length).toBeGreaterThan(20_000);
  const plain = await picture();
  await page.locator('label:has(#shareName)').click();
  await expect.poll(picture).not.toBe(plain);
  const saved = page.waitForEvent('download');
  await page.locator('#shareGo').click();
  expect((await saved).suggestedFilename()).toBe('lilypip-win.png');
  await expect(page.locator('#shareOv')).toBeHidden();
  expect(errors).toEqual([]);
});

test('sitting with Pip shows the step, runs the timer and ticks it off', async ({ page }) => {
  const errors = await open(page);
  await page.locator('#sitBtn').click();
  await expect(page.locator('#sitOv')).toBeVisible();
  const step = await page.locator('#sitStep').textContent();
  await page.locator('#sitMain').click();
  await expect(page.locator('#sitTime')).toHaveText(/^4:5\d$/);
  await page.locator('#sitSound').click();
  await expect(page.locator('#sitSound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#sitDone').click();
  await expect(page.locator('#sitStep')).not.toHaveText(step!);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sitOv')).toBeHidden();
  await expect(page.locator('#sitSound')).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('the count beside a pile never covers its name on an upright iPad', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await open(page);
  for (const pile of ['now', 'soon', 'someday']) {
    const note = await page.locator(`.col[data-b="${pile}"] h3 small`).boundingBox();
    const count = await page.locator(`.col[data-b="${pile}"] h3 i`).boundingBox();
    const apart = note!.x + note!.width <= count!.x || note!.y >= count!.y + count!.height || note!.y + note!.height <= count!.y;
    expect(apart, pile).toBe(true);
  }
});

test('the pond doesn’t start at zero', async ({ page }) => {
  await open(page);
  await page.locator('#winsBtn').click();
  await expect(page.locator('#pondSub')).toHaveText('Cross your first stone and a lily pad turns up.');
});

test('Pip’s pond grows with stones, and a look she has earned stays on', async ({ page }) => {
  await page.addInitScript(() => {
    const key = 'CapacitorStorage.unstuck.v1.moments';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ v: 1, life: 30, days: {} }));
  });
  await open(page);
  await page.locator('#winsBtn').click();
  await expect(page.locator('#pondSub')).toContainText('30 stones crossed, ever. At 50, a dragonfly turns up.');
  await expect(page.locator('[data-look="scarf"]')).toBeDisabled();
  await page.locator('[data-look="leaf"]').click();
  await expect(page.locator('[data-look="leaf"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('#lookP path')).toHaveCount(2);
  await page.locator('#winsBtn').click();
  await page.locator('[data-look="party"]').click();
  await expect(page.locator('#proOv')).toBeVisible();
});
