import { expect, test, type Page } from '@playwright/test';

/** Opens the folded layer controls on phones. */
async function openControls(page: Page) {
	const toggle = page.getByRole('button', { name: 'Map layers' });
	if (await toggle.isVisible()) await toggle.click();
}

/** Zoomed in to about a country (snow falls from zoom 5 in), over the Alps. */
const SNOWY = '/?map=5.5/47/10';

/** Whether the snow canvas has any painted pixel (it is a 2D canvas, so it can be read). */
const snowPainted = (page: Page) =>
	page.getByTestId('snow').evaluate((c: HTMLCanvasElement) => {
		if (c.hidden || !c.width) return false;
		const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
		for (let k = 3; k < px.length; k += 4) if (px[k] > 0) return true;
		return false;
	});

test('snow falls on the map, and the switch turns it off for later visits', async ({ page }) => {
	await page.goto(SNOWY);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	const snow = page.getByTestId('snow');
	await expect(snow).toBeVisible();
	await expect.poll(() => snowPainted(page), { timeout: 15_000 }).toBe(true);

	await openControls(page);
	const toggle = page.getByRole('checkbox', { name: 'Snow animation' });
	await expect(toggle).toBeChecked();
	await toggle.uncheck();
	await expect(snow).toBeHidden();

	// remembered in the browser, not in the URL
	await page.waitForTimeout(400); // the URL is updated after 250 ms
	expect(page.url()).not.toMatch(/snow/i);
	await page.reload();
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await openControls(page);
	await expect(page.getByRole('checkbox', { name: 'Snow animation' })).not.toBeChecked();
	await expect(page.getByTestId('snow')).toBeHidden();

	await page.getByRole('checkbox', { name: 'Snow animation' }).check();
	await expect(page.getByTestId('snow')).toBeVisible();
});

test('snow changes with the layer: another tab still snows', async ({ page }) => {
	await page.goto(`${SNOWY}&layer=change`);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect.poll(() => snowPainted(page), { timeout: 15_000 }).toBe(true);
});

test('flakes fall only when zoomed in to about a country', async ({ page }) => {
	// the starting view (zoom 3): no flakes, and a short note says why
	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await openControls(page);
	await expect(page.getByRole('checkbox', { name: 'Snow animation' })).toBeChecked();
	await expect(page.getByTestId('snow-zoom-note')).toHaveText('Zoom in to see it snow.');
	await page.waitForTimeout(3000);
	expect(await snowPainted(page)).toBe(false);

	// zoomed in, it snows and the note goes
	await page.goto(SNOWY);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect.poll(() => snowPainted(page), { timeout: 15_000 }).toBe(true);
	await openControls(page);
	await expect(page.getByTestId('snow-zoom-note')).toHaveCount(0);

	// zooming back out clears the flakes
	await page.locator('.maplibregl-canvas').focus();
	for (let i = 0; i < 3; i++) await page.keyboard.press('-');
	await expect.poll(() => snowPainted(page), { timeout: 10_000 }).toBe(false);
	await expect(page.getByTestId('snow-zoom-note')).toBeVisible();
});

test('reduced motion: no snow, and the switch says why', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await openControls(page);
	const toggle = page.getByRole('checkbox', { name: 'Snow animation' });
	await expect(toggle).toBeDisabled();
	await expect(toggle).not.toBeChecked();
	await expect(page.getByTestId('snow-note')).toBeVisible();
	await expect(page.getByTestId('snow')).toBeHidden();
});

test('the snow does not block map clicks', async ({ page }) => {
	await page.goto(SNOWY);
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect.poll(() => snowPainted(page), { timeout: 15_000 }).toBe(true);
	const box = (await page.getByTestId('snow').boundingBox())!;
	const x = box.x + box.width / 2;
	const y = box.y + box.height * 0.6;
	// the map canvas, not the snow, is what the pointer hits
	const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [x, y]);
	expect(hit).toContain('maplibregl-canvas');
	await page.mouse.click(x, y);
	await expect(page.getByTestId('place-panel').getByTestId('headline')).toBeVisible();
});

test('Snow now: no flakes and no switch, since it shows what satellites saw', async ({ page }) => {
	// GIBS is never reached from the tests
	await page.route('https://gibs.earthdata.nasa.gov/**', (r) => r.fulfill({ status: 404 }));
	await page.goto('/?layer=snow_now');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await openControls(page);
	await expect(page.getByTestId('snow-now-note')).toBeVisible();
	await expect(page.getByRole('checkbox', { name: 'Snow animation' })).toHaveCount(0);
	await expect(page.getByTestId('snow')).toBeHidden();
});
