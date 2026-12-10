import { test, expect } from '@playwright/test';

const widths = [320, 375, 430, 768, 1024, 1280, 1440, 1920];
const routes = ['/', '/']; // Client-side sections are exercised via the sidebar below.

test('all primary app sections remain within the viewport at supported widths', async ({ page }) => {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('#smc-terminal')).toBeVisible();
      const overflow = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
      }));
      expect(overflow.document, `horizontal document overflow at ${width}px`).toBeLessThanOrEqual(overflow.viewport + 1);
      await page.screenshot({ path: `test-results/responsive-${width}.png`, fullPage: true });
    }
  }
});

test('sidebar navigation sections render without clipped interactive controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const openMenu = page.getByRole('button', { name: 'Open navigation' });
  if (await openMenu.isVisible()) await openMenu.click();
  const labels = ['Command Center','Opportunity Scanner','Market Workbench','Signal Desk','Engine vs Gemini','Macro & News','AI Analysis Chat','Strategy Replay','Trade Journal','Position Tracker','Performance','System Settings'];
  for (const label of labels) {
    const button = page.getByRole('button', { name: new RegExp(label, 'i') }).first();
    if (await button.count()) {
      await button.click({ timeout: 5000 });
      await expect(page.locator('#smc-terminal')).toBeVisible();
      const bad = await page.locator('#smc-terminal button:visible').evaluateAll(nodes => nodes.filter(n => { const r=n.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length);
      expect(bad, `offscreen visible buttons after navigating to ${label}`).toBe(0);
    }
  }
});
