import { expect, test } from '@playwright/test';

// D-14: snow falls behind the text pages, never on the map, and not with reduced motion.
const snow = 'canvas[data-testid="snowfall"]';

test('snow falls behind a text page and the text stays clickable', async ({ page }) => {
	await page.goto('/about');
	const canvas = page.locator(snow);
	await expect(canvas).toBeAttached();
	await expect(canvas).toHaveCSS('position', 'fixed');
	await expect(canvas).toHaveCSS('pointer-events', 'none');
	await expect(canvas).toHaveAttribute('aria-hidden', 'true');
	// the canvas covers the viewport and is actually drawn on
	const box = await canvas.boundingBox();
	const vp = page.viewportSize()!;
	expect(box?.width).toBeCloseTo(vp.width, 0);
	expect(box?.height).toBeCloseTo(vp.height, 0);
	await expect
		.poll(() =>
			canvas.evaluate((c: HTMLCanvasElement) => {
				const ctx = c.getContext('2d')!;
				const d = ctx.getImageData(0, 0, c.width, c.height).data;
				for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
				return false;
			})
		)
		.toBe(true);
	// content sits above the snow: a link in the text is the element hit at its own centre
	const link = page.locator('main a').first();
	const lb = (await link.boundingBox())!;
	const hit = await page.evaluate(
		([x, y]) => document.elementFromPoint(x, y)?.closest('a') !== null,
		[lb.x + lb.width / 2, lb.y + lb.height / 2]
	);
	expect(hit).toBe(true);
});

test('snow follows client-side navigation: off on the map, on again on a text page', async ({
	page
}) => {
	await page.goto('/methodology');
	await expect(page.locator(snow)).toBeAttached();
	await page.locator('header a').first().click(); // the site name links to the map
	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator(snow)).toHaveCount(0);
	await page.goBack();
	await expect(page).toHaveURL(/\/methodology\/?$/);
	await expect(page.locator(snow)).toBeAttached();
});

test('no snow on a text page once Snow animation is switched off on the map', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('wx-snow-animation', 'off'));
	await page.goto('/about');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page.locator(snow)).toHaveCount(0);
});

test.describe('with reduced motion', () => {
	test.use({ reducedMotion: 'reduce' });
	test('no snow on a text page', async ({ page }) => {
		await page.goto('/about');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await expect(page.locator(snow)).toHaveCount(0);
	});
});
