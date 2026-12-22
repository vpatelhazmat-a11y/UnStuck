import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { goDark, open } from './helpers';

// No colour transitions mid-audit: a fading theme switch would read as low contrast.
test.use({ reducedMotion: 'reduce' });

const audit = (page: import('@playwright/test').Page, scope?: string) => {
  const b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  return (scope ? b.include(scope) : b).analyze();
};
const summary = (v: Awaited<ReturnType<typeof audit>>['violations']) =>
  v.map((x) => `${x.id} (${x.impact}): ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`);

for (const theme of ['light', 'dark'] as const) {
  test(`no WCAG 2.2 AA problems on the main screen, ${theme} theme`, async ({ page }) => {
    await open(page);
    if (theme === 'dark') {
      await goDark(page);
      await expect(page.locator('#themeBtn')).toHaveAttribute('aria-pressed', 'true');
    }
    expect(summary((await audit(page)).violations)).toEqual([]);
  });

  test(`no WCAG 2.2 AA problems on the paywall, ${theme} theme`, async ({ page }) => {
    await open(page);
    if (theme === 'dark') await goDark(page);
    await page.locator('#proBtn').click();
    await expect(page.locator('#proOv')).toBeVisible();
    // Only the sheet: the page behind it is dimmed on purpose.
    expect(summary((await audit(page, '#proOv')).violations)).toEqual([]);
  });
}

test('no WCAG 2.2 AA problems in Settings', async ({ page }) => {
  await open(page);
  await page.locator('#setBtn').click();
  await expect(page.locator('#setOv')).toBeVisible();
  expect(summary((await audit(page, '#setOv')).violations)).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`no WCAG 2.2 AA problems in the jar, the pond, sharing and sitting with Pip, ${theme} theme`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('CapacitorStorage.unstuck.v1.moments', JSON.stringify({ v: 1, life: 30, days: {} })));
    await open(page);
    if (theme === 'dark') await goDark(page);
    await page.locator('#sitBtn').click();
    expect(summary((await audit(page, '#sitOv')).violations)).toEqual([]);
    await page.locator('#sitDone').click();
    await page.keyboard.press('Escape');
    await page.locator('#winsBtn').click();
    expect(summary((await audit(page, '#winsOv')).violations)).toEqual([]);
  });
}
