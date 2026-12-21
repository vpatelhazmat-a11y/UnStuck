import { expect, type Page } from '@playwright/test';

/** Open the app and fail the test on any script error. */
export async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.locator('#sTitle')).not.toHaveText('');
  return errors;
}

/** Brain-dump some lines and wait for them to land in the piles. */
export async function dump(page: Page, lines: string[]): Promise<void> {
  await page.locator('#dumpText').fill(lines.join('\n'));
  await page.locator('#sortBtn').click();
  for (const l of lines) await expect(page.locator('#board')).toContainText(new RegExp(l, 'i'));
}

/** Open a task from the piles. */
export async function openTask(page: Page, title: string): Promise<void> {
  await page.locator('.card .open', { hasText: new RegExp(title, 'i') }).click();
  await expect(page.locator('#sTitle')).toHaveText(new RegExp(title, 'i'));
}

/** Turn on dark mode the way a person would: the header button, or Settings on phones. */
export async function goDark(page: Page): Promise<void> {
  if (await page.locator('#themeBtn').isVisible()) await page.locator('#themeBtn').click();
  else {
    await page.locator('#setBtn').click();
    await page.locator('label:has(#stDark)').click();
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('html')).toHaveClass(/dark/);
}
