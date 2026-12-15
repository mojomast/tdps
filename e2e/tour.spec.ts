import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = path.join('test-results', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
type Api = NonNullable<Window['__GRIPTAPE__']>;

async function api<K extends keyof Api>(page: Page, method: K, ...args: unknown[]) {
  return page.evaluate(
    ({ method, args }) => {
      const g = (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__;
      const fn = g[method] as (...a: unknown[]) => unknown;
      return fn.apply(g, args);
    },
    { method: String(method), args },
  );
}

test('district tour screenshots', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.ready), null, { timeout: 60_000 });
  await page.waitForTimeout(1400);
  await page.locator('[data-testid="btn-free-skate"]').click();
  await page.waitForFunction(() => (window as unknown as { __GRIPTAPE__?: Api }).__GRIPTAPE__?.getState().flow === 'playing', null, { timeout: 15_000 });
  await page.waitForTimeout(600);

  for (const id of ['park', 'industrial', 'downtown', 'waterfront'] as const) {
    await api(page, 'teleport', id);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(SHOTS, `tour-${id}.png`) });
    const st = await page.evaluate(() => (window as unknown as { __GRIPTAPE__: Api }).__GRIPTAPE__.getState());
    console.log(id, st.districtId, st.player.position, 'fps', Math.round(st.fps), 'calls', st.drawCalls, 'tris', st.triangles);
  }
  console.log('TOUR ERRORS:', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
