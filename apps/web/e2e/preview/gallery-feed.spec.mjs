import {test, expect} from '@playwright/test';

const KEY = 'aniver-preview-v5';
const synthetic = (n) => ({
  items: Array.from({length: n}, (_, i) => ({
    id: 'demo-' + (n - i),
    seq: n - i,
    hidden: false,
    featured: i < 2,
    featureSeq: n - i,
  })),
  interval: 5,
});

async function seed(page, n) {
  await page.addInitScript(({key, value}) => localStorage.setItem(key, JSON.stringify(value)), {
    key: KEY,
    value: synthetic(n),
  });
  await page.goto('/');
}

test('vertical feed is default, frameless, responsive, bounded and can switch to grid', async ({page}) => {
  await seed(page, 120);
  const scroll = page.getByTestId('gallery-scroll');
  const feed = page.getByTestId('vertical-feed');

  await expect(page.getByRole('button', {name: 'Feed vertical'})).toHaveAttribute('aria-pressed', 'true');
  await expect(feed).toBeAttached();
  await expect.poll(() => feed.locator('.feed-card').count()).toBeGreaterThan(0);
  expect(await feed.locator('.feed-card').count()).toBeLessThan(14);

  // V15 mobile-first requirement: NO footer text bar and NO expand icon under photos
  await expect(feed.locator('.feed-card-footer')).toHaveCount(0);
  await expect(feed.locator('.feed-expand')).toHaveCount(0);

  // Zero horizontal overflow
  expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Tap directly on photo opens interactive fullscreen viewer with counter
  await feed.locator('.feed-media-button').first().click();
  await expect(page.getByTestId('viewer-counter')).toBeVisible();
  await page.getByRole('button', {name: 'Fechar'}).click();
  await expect(page.getByTestId('viewer-counter')).toHaveCount(0);

  // Infinite scroll paging stays bounded
  const initial = await feed.evaluate((el) => el.offsetHeight);
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight - el.clientHeight;
  });
  await expect.poll(() => feed.evaluate((el) => el.offsetHeight)).toBeGreaterThan(initial);
  expect(await feed.locator('.feed-card').count()).toBeLessThan(14);

  // Sticky translucent header appears on scroll and returns to top when tapped
  await expect(page.locator('.sticky-appbar.is-visible')).toBeVisible();
  await page.getByRole('button', {name: 'Voltar ao topo da galeria'}).click();
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeLessThan(10);

  // Switch between vertical feed and grid
  await page.getByRole('button', {name: 'Grade de mídias'}).click();
  await expect(feed).toHaveCount(0);
  await expect(page.locator('.virtual-grid')).toBeAttached();
  await page.getByRole('button', {name: 'Feed vertical'}).click();
  await expect(feed).toBeAttached();
});

test('live arrival while reading keeps position and offers new moment badge', async ({page, context}) => {
  await seed(page, 120);
  const scroll = page.getByTestId('gallery-scroll');
  await expect(page.getByTestId('vertical-feed')).toBeAttached();
  await scroll.evaluate((el) => {
    el.scrollTop = 1800;
  });
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
  const before = await scroll.evaluate((el) => el.scrollTop);
  const other = await context.newPage();
  await other.goto('/admin');
  await other.evaluate(({key, value}) => localStorage.setItem(key, JSON.stringify(value)), {
    key: KEY,
    value: synthetic(121),
  });
  await expect(page.getByRole('button', {name: '1 novo momento'})).toBeVisible();
  expect(Math.abs((await scroll.evaluate((el) => el.scrollTop)) - before)).toBeLessThanOrEqual(40);
  await other.close();
  await page.getByRole('button', {name: '1 novo momento'}).click();
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeLessThan(10);
  await expect(page.getByRole('button', {name: '1 novo momento'})).toHaveCount(0);
});
