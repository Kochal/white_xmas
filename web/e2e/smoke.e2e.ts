import { expect, test, type Page } from '@playwright/test';

/** E2E_REAL=1: running against real pipeline output (static/data), not the fixtures. */
const REAL = !!process.env.E2E_REAL;

test('map loads, search "Munich" opens the panel with a year strip', async ({ page }) => {
	await page.goto('/');
	if (!REAL) await expect(page.getByText('Fixture data')).toBeVisible();
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });

	const search = page.getByRole('combobox', { name: 'Search for a place' });
	await search.fill('Munich');
	await expect(page.getByRole('option').first()).toContainText('Munich');
	await search.press('Enter');

	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Munich' })).toBeVisible();
	await expect(panel.getByTestId('headline')).toHaveText(/\d+%/);
	// the headline reads as a sentence, never "… in never"
	await expect(panel).toContainText(
		/Snow on Christmas Day: (about \d+ in 10 years|never|rarely|almost every year|every year)/
	);
	const strip = panel.getByTestId('year-strip');
	await expect(strip.getByRole('group')).toHaveAttribute('aria-label', /1950 to 2025/);
	await expect(strip.locator('.cell')).toHaveCount(76);
	// a year's details are reachable by tap and keyboard
	await strip.getByRole('button', { name: /^1987:/ }).click();
	await expect(strip.getByTestId('year-detail')).toContainText('1987:');
	await page.keyboard.press('ArrowRight');
	await expect(strip.getByTestId('year-detail')).toContainText('1988:');
	await expect(strip.getByRole('table')).toHaveCount(1);
	// D-12: snow depth only for white years; a green year just says green
	await expect(strip.getByRole('button', { name: /: green/ }).first()).toHaveAttribute(
		'aria-label',
		/^\d{4}: green$/
	);
	await expect(strip.getByRole('button', { name: /: white/ }).first()).toHaveAttribute(
		'aria-label',
		/^\d{4}: white \(≥? ?\d+ cm on Dec 25\)$/
	);
	// D-12: the rule names leave out "(DWD)" on the site
	await expect(panel.locator('select.def, label.def select').first()).not.toContainText('DWD');

	// the selection is in the URL, so the view can be shared
	await expect(page).toHaveURL(/place=Munich/);

	// Escape closes the panel (outside the search box)
	await panel.getByTestId('headline').click();
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
});

test('phone: the expanded sheet can be collapsed and closed', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'bottom sheet is phone-only');
	await page.goto('/?at=48.1374,11.5755&place=Munich');
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByTestId('headline')).toBeVisible();

	await panel.getByRole('button', { name: 'Expand details' }).click();
	// the search card must not cover the sheet's heading or controls
	await expect(page.getByRole('combobox', { name: 'Search for a place' })).toBeHidden();
	await expect(panel.getByRole('heading', { name: 'Munich' })).toBeVisible();
	await panel.getByRole('button', { name: 'Collapse details' }).click();
	await panel.getByRole('button', { name: 'Expand details' }).click();
	await panel.getByRole('button', { name: 'Close details' }).click(); // fails if covered
	await expect(panel).toBeHidden();
	await expect(page.getByRole('combobox', { name: 'Search for a place' })).toBeVisible();
});

test('a shared URL restores the selected place', async ({ page }) => {
	await page.goto('/?layer=change&at=48.1374,11.5755&place=Munich');
	await expect(
		page.getByTestId('place-panel').getByRole('heading', { name: 'Munich' })
	).toBeVisible();
	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click(); // phones fold the controls
	await expect(page.getByRole('radio', { name: 'Change' })).toBeChecked();
});

test('a shared URL with a name that does not match the place shows coordinates', async ({
	page
}) => {
	await page.goto('/?at=47.0000,15.0000&place=Munich');
	const heading = page.getByTestId('place-panel').getByRole('heading', { level: 2 });
	await expect(heading).toHaveText('47.0°N 15.0°E');
});

test('no horizontal scroll at 360 px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	for (const path of ['/', '/rankings/', '/methodology/', '/downloads/', '/about/']) {
		await page.goto(path);
		// a wide font, so a run on Windows/macOS is as strict as CI's Linux fonts
		await page.addStyleTag({
			content: '* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }'
		});
		await page.waitForTimeout(300);
		const [scroll, inner] = await page.evaluate(() => [
			document.documentElement.scrollWidth,
			window.innerWidth
		]);
		expect(scroll, path).toBeLessThanOrEqual(inner);
	}
});

test('text typed before the app hydrates still searches', async ({ page }) => {
	// hold back the app entry so the prerendered search box is usable before hydration
	let release!: () => void;
	const gate = new Promise<void>((r) => (release = r));
	await page.route('**/_app/immutable/entry/app.*.js', async (route) => {
		await gate;
		await route.continue();
	});
	await page.goto('/', { waitUntil: 'commit' });
	const search = page.getByRole('combobox', { name: 'Search for a place' });
	await search.fill('Munich');
	release();
	const list = page.getByRole('listbox', { name: 'Places' });
	await expect(list.getByRole('option').first()).toContainText('Munich', { timeout: 15_000 });
});

test('Future: change vs today keeps the warming level and explains the hatching', async ({
	page
}) => {
	await page.goto('/?layer=projection&period=3');
	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click();
	await expect(page.getByRole('radio', { name: 'Future' })).toBeChecked();
	// the select shows the short label; the derived "approx" text sits beside it (contract v1.3)
	await expect(page.getByLabel('Warming')).toHaveValue('3');
	// approx is derived by the pipeline (fixtures use a "not reached" example)
	await expect(page.getByTestId('level-note')).toContainText(
		REAL ? /\+3 °C\s+global\s+warming:\s+\S+/ : 'not reached under SSP2-4.5'
	);

	await page.getByRole('radio', { name: 'Change vs today' }).check();
	await expect(page).toHaveURL(/layer=projection_change/);
	await expect(page.getByLabel('Warming')).toHaveValue('3');
	const legend = page.getByRole('region', { name: 'Legend' });
	await expect(legend.getByRole('heading', { name: 'Change vs today' })).toBeVisible();
	const key = legend.getByRole('button', { name: 'Key' });
	if (await key.isVisible()) await key.click();
	await expect(legend).toContainText('the models disagree on up or down');
	await expect(legend.getByTestId('legend-ends')).toContainText('fewer');
	await expect(legend).not.toContainText(/\b(brown|blue|red)\b/i);
});

test('Future is offered only for definitions with projections, and the tabs follow the map', async ({
	page
}) => {
	await page.goto('/?def=all_three_days');
	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click();
	await expect(page.getByRole('radio', { name: 'Historical' })).toBeChecked();
	await expect(page.getByRole('radio', { name: 'Future' })).toHaveCount(0);

	await page.getByLabel('Definition').selectOption('christmas_day');
	await page.getByRole('radio', { name: 'Future' }).check();
	await expect(page).toHaveURL(/layer=projection/);
	await expect(page.getByRole('radio', { name: 'Future' })).toBeChecked();
	// the Future tab opens at +2 °C; another level picked is kept
	await expect(page.getByLabel('Warming')).toHaveValue('2');
	await expect(page).toHaveURL(/period=2(&|$)/);
	await expect(page.getByRole('radio', { name: 'Projected chance' })).toBeChecked();
	await page.getByLabel('Warming').selectOption('1.5');
	await page.getByRole('radio', { name: 'Change vs today' }).check();
	await expect(page.getByLabel('Warming')).toHaveValue('1.5');

	// back to a definition without projections: the map falls back, and so do the tabs
	await page.getByLabel('Definition').selectOption('any_day');
	await expect(page).toHaveURL(/layer=probability/);
	await expect(page.getByRole('radio', { name: 'Historical' })).toBeChecked();
	await expect(page.getByRole('radio', { name: 'Future' })).toHaveCount(0);
});

test('methodology shows the threshold from the data', async ({ page }) => {
	await page.goto('/methodology/');
	const box = page.getByTestId('dataset-threshold');
	await expect(box).toContainText('at least 5 cm');
	await expect(box).not.toContainText('Raw');
	await expect(box).toContainText('Calibrated: 5 cm in ERA5-Land ≈ 1 cm at a weather station.');
});

test('a slow basemap does not leave a false "unavailable" notice', async ({ page, isMobile }) => {
	test.skip(isMobile, 'one run is enough');
	test.setTimeout(60_000);
	await page.route('https://tiles.openfreemap.org/styles/**', async (route) => {
		await new Promise((r) => setTimeout(r, 14_000));
		await route.continue();
	});
	await page.goto('/');
	const notice = page.getByRole('status').filter({ hasText: 'background map is unavailable' });
	await expect(notice).toBeVisible({ timeout: 20_000 }); // after 12 s without a basemap
	await expect(notice).toBeHidden({ timeout: 20_000 }); // gone once the style arrives
});

test('calibrated only: no threshold switch, and old th=raw links open calibrated (D-8)', async ({
	page
}) => {
	await page.goto('/?th=raw&at=48.1374,11.5755&place=Munich');
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByTestId('headline')).toBeVisible();
	await expect(panel).toContainText('Snow on the ground on 25 December.');
	await expect(panel.getByTestId('how-link')).toHaveText('How we calculate this');
	await expect(panel).not.toContainText('raw ERA5-Land');
	await expect(panel).not.toContainText('at least 1 cm of snow');

	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click();
	await expect(page.getByRole('radio', { name: /Raw ERA5-Land/ })).toHaveCount(0);
	await expect(page.getByRole('radio', { name: 'Calibrated to stations' })).toHaveCount(0);
	await expect(page.getByRole('radio', { name: 'Future' })).toHaveCount(1);
	await expect(page).toHaveURL(/layer=probability/);
	await expect(page).not.toHaveURL(/th=/);
});

/** Every URL the address bar shows for `ms`, sampled every 100 ms. */
async function urlsDuring(page: import('@playwright/test').Page, ms: number) {
	const seen = new Set<string>();
	for (let t = 0; t < ms; t += 100) {
		seen.add(page.url());
		await page.waitForTimeout(100);
	}
	return [...seen];
}
const HOME = /47\.07|8\.65|47\.1000%2C8\.7|map=[\d.]+%2F47\.0/;

test('Use my location: selects the position without putting it in the URL', async ({
	page,
	context
}) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	const button = page.getByRole('button', { name: 'Use my location' });
	await expect(button).toBeVisible();
	const box = await button.boundingBox();
	expect(box!.width).toBeGreaterThanOrEqual(44);
	expect(box!.height).toBeGreaterThanOrEqual(44);
	await expect(page).toHaveURL(/layer=probability/); // the URL sync is running
	await button.click();
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Your location' })).toBeVisible();
	await expect(panel.getByTestId('headline')).toBeVisible();
	// through the flight and past the URL debounce: neither at= nor the map centre carries the
	// position (the starting view may show until the flight ends; it is not the position)
	const urls = await urlsDuring(page, 3000);
	for (const u of urls) expect(u).not.toMatch(/at=|47\.07|8\.65/);
	expect(page.url()).not.toMatch(/map=/);
});

test('Use my location, then close: the map centre still stays out of the URL', async ({
	page,
	context
}) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	await expect(page).toHaveURL(/layer=probability/);
	await page.getByRole('button', { name: 'Use my location' }).click();
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Your location' })).toBeVisible();
	await page.waitForTimeout(2500); // the flight to the position ends
	await panel.getByRole('button', { name: 'Close details' }).click();
	await expect(panel).toHaveCount(0);
	await page.waitForTimeout(800);
	expect(page.url()).not.toMatch(/map=|at=|47\.07|8\.65/);
});

test('Use my location, then a map click: the clicked point is shared, not the position', async ({
	page,
	context,
	isMobile
}) => {
	test.skip(isMobile, 'the place sheet covers the map on a phone');
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	await expect(page).toHaveURL(/layer=probability/);
	await page.getByRole('button', { name: 'Use my location' }).click();
	await expect(page.getByRole('heading', { name: 'Your location' })).toBeVisible();
	await page.waitForTimeout(2500);
	await page.locator('.maplibregl-canvas').click({ position: { x: 600, y: 500 } });
	await expect(page).toHaveURL(/at=/);
	await page.waitForTimeout(800);
	expect(page.url()).not.toMatch(/map=|47\.07|8\.65/);
});

test('Use my location, then close and zoom in (button, keys): the position stays out', async ({
	page,
	context
}) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	await expect(page).toHaveURL(/layer=probability/);
	await page.getByRole('button', { name: 'Use my location' }).click();
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Your location' })).toBeVisible();
	await page.waitForTimeout(2500);
	await panel.getByRole('button', { name: 'Close details' }).click();
	// the zoom button keeps the centre on the position
	await page.getByRole('button', { name: 'Zoom in' }).click();
	let urls = await urlsDuring(page, 1500);
	// and so do the keyboard's zoom keys
	await page.locator('.maplibregl-canvas').focus();
	await page.keyboard.press('Equal');
	urls = urls.concat(await urlsDuring(page, 1500));
	for (const u of urls) expect(u).not.toMatch(HOME);
	for (const u of urls) expect(u).not.toMatch(/map=/);
});

test('Use my location, then close and drag: no at=, and no centre near the position', async ({
	page,
	context,
	isMobile
}) => {
	test.skip(isMobile, 'a mouse drag');
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	await expect(page).toHaveURL(/layer=probability/);
	await page.getByRole('button', { name: 'Use my location' }).click();
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Your location' })).toBeVisible();
	await page.waitForTimeout(2500); // the flight to the position ends
	await panel.getByRole('button', { name: 'Close details' }).click();
	await expect(panel).toHaveCount(0);
	const box = (await page.locator('.maplibregl-canvas').boundingBox())!;
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 250, y, { steps: 20 });
	await page.mouse.up();
	const urls = await urlsDuring(page, 1500);
	for (const u of urls) expect(u).not.toMatch(/at=/);
	for (const u of urls) {
		const m = /map=([\d.]+)%2F(-?[\d.]+)%2F(-?[\d.]+)/.exec(u);
		if (!m) continue;
		const dLat = Number(m[2]) - 47.0712;
		const dLon = (Number(m[3]) - 8.6531) * Math.cos((47.0712 * Math.PI) / 180);
		expect(Math.hypot(dLat, dLon)).toBeGreaterThanOrEqual(0.25);
	}
	// the drag moved the map about 0.5 degrees: the centre is shared, at one decimal
	expect(page.url()).toMatch(/map=[\d.]+%2F47\.\d000%2F\d+\.\d000/);
});

test('a wheel at the zoom limit before Use my location does not leak the position', async ({
	page,
	context,
	isMobile
}) => {
	test.skip(isMobile, 'a mouse wheel');
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/?map=1/48/10');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	const box = (await page.locator('.maplibregl-canvas').boundingBox())!;
	await page.mouse.move(box.x + 600, box.y + 400);
	await page.mouse.wheel(0, 400); // already at the minimum zoom: the map doesn't move
	await page.getByRole('button', { name: 'Use my location' }).click();
	const urls = await urlsDuring(page, 3500);
	await expect(page.getByRole('heading', { name: 'Your location' })).toBeVisible();
	for (const u of urls) expect(u).not.toMatch(HOME);
	expect(page.url()).not.toMatch(/at=/);
});

test('a search pick during the flight to the position shares only the place', async ({
	page,
	context
}) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: 47.0712, longitude: 8.6531 });
	await page.goto('/');
	await expect(page).toHaveURL(/layer=probability/);
	await page.getByRole('button', { name: 'Use my location' }).click();
	await expect(page.getByRole('heading', { name: 'Your location' })).toBeVisible();
	// still flying: pick Munich
	const search = page.getByRole('combobox', { name: 'Search for a place' });
	await search.fill('Munich');
	await expect(page.getByRole('option').first()).toContainText('Munich');
	await search.press('Enter');
	const urls = await urlsDuring(page, 3500);
	for (const u of urls) expect(u).not.toMatch(HOME);
	await expect(page).toHaveURL(/place=Munich/);
	// after a locate, a centre further away is shared at one decimal only
	expect(page.url()).toMatch(/map=[\d.]+%2F48\.1000%2F11\.6000/);
});

test('Use my location: a denied permission shows a short message, no dialog', async ({
	page,
	context
}) => {
	await context.clearPermissions();
	await page.addInitScript(() => {
		// a deterministic denial, the same in every browser
		navigator.geolocation.getCurrentPosition = (_ok, fail) =>
			fail?.({ code: 1, message: 'denied' } as GeolocationPositionError);
	});
	let dialogs = 0;
	page.on('dialog', (d) => {
		dialogs++;
		d.dismiss();
	});
	await page.goto('/');
	await page.getByRole('button', { name: 'Use my location' }).click();
	await expect(page.getByTestId('locate-error')).toHaveText(
		'Location not available: permission was denied.'
	);
	await expect(page.getByTestId('place-panel')).toHaveCount(0);
	expect(dialogs).toBe(0);
});

test('forecast: the panel leads with the forecast beside the usual odds', async ({ page }) => {
	test.skip(REAL, 'fixture forecast');
	await page.goto('/?layer=forecast&period=depth&at=48.1374,11.5755&place=Munich');
	await expect(page.getByTestId('forecast-note')).toContainText('Forecast of 12 Dec');
	const fc = page.getByTestId('place-panel').getByTestId('panel-forecast');
	await expect(fc.getByTestId('forecast-depth')).toContainText(
		/^\s*(<1|>99|\d+)%\s+chance of snow on the ground\.\s+Historically (<1|>99|\d+)% chance\./
	);
	await expect(fc.getByTestId('forecast-snowfall')).toContainText(
		/^\s*(<1|>99|\d+)%\s+chance of fresh snow falling Dec 24–26\.\s+Historically (<1|>99|\d+)%\./
	);
	await expect(fc.getByTestId('forecast-run')).toContainText('ECMWF forecast of 12 Dec');
	await expect(fc).not.toContainText(/NaN|of 50 runs/);
	// the normal of the same rule and threshold, one click away
	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click();
	await page.getByTestId('forecast-modes').getByText('Usual 1996–2025').click();
	await expect(page).toHaveURL(/layer=forecast_normal/);
});

test('forecast: glaciers are greyed out on snow-depth maps, not on snow falling', async ({
	page
}) => {
	test.skip(REAL, 'fixture forecast');
	await page.goto('/?layer=forecast&period=depth');
	await expect(page.getByLabel('Legend')).toContainText('glacier');
	await page.goto('/?layer=forecast&period=snowfall');
	await expect(page.getByLabel('Legend')).toContainText('fresh snow');
	await expect(page.getByLabel('Legend')).not.toContainText('glacier');
});

test('forecast: snow falling sits next to its ERA5-Land normal', async ({ page }) => {
	test.skip(REAL, 'fixture snowfall normal');
	await page.goto('/?layer=forecast&period=snowfall&at=48.1374,11.5755&place=Munich');
	const fc = page.getByTestId('place-panel').getByTestId('panel-forecast');
	await expect(fc.getByTestId('forecast-snowfall')).toContainText(/Historically \d+%\./);
	await expect(fc).not.toContainText(/water equivalent|UTC|ERA5/);
	const layersToggle = page.getByRole('button', { name: 'Map layers' });
	if (await layersToggle.isVisible()) await layersToggle.click();
	await page.getByTestId('forecast-modes').getByText('Usual 1996–2025').click();
	await expect(page).toHaveURL(/layer=forecast_normal/);
	await expect(page).toHaveURL(/period=snowfall/);
	await expect(page.getByLabel('Legend')).toContainText('about 1 cm of fresh snow');
});

test('forecast: on a model glacier the panel shows the usual odds instead of >99%', async ({
	page
}) => {
	test.skip(REAL, 'fixture forecast');
	await page.goto('/?layer=forecast&period=depth&at=46.5000,8.0000&place=Aletsch');
	const fc = page.getByTestId('place-panel').getByTestId('panel-forecast');
	await expect(fc.getByTestId('forecast-depth')).toContainText(
		/chance of snow on the ground, historically \(1996–2025\)/
	);
	await expect(fc).toContainText('Glacier in the forecast model');
	await expect(fc.getByTestId('forecast-snowfall')).toContainText('Historically');
});

/** The forecast.json of 2 Dec: pending, Christmas Day due on 11 Dec, snowfall on 12 Dec. */
const routePendingForecast = (page: Page) =>
	page.route('**/forecast/forecast.json', (route) =>
		route.fulfill({
			json: {
				format: 'wx-forecast-v1',
				status: 'pending',
				season: 2026,
				days: ['2026-12-24', '2026-12-25', '2026-12-26'],
				run: {
					model: 'ECMWF IFS ENS',
					time: '2026-12-02T00:00:00Z',
					reaches: '2026-12-17T00:00:00Z'
				},
				normal_window: '1996_2025',
				available_from: { christmas_day: '2026-12-11', snowfall: '2026-12-12' },
				layers: []
			}
		})
	);

test('forecast: before Christmas is in range it says when, with the usual odds big', async ({
	page
}) => {
	test.skip(REAL, 'fixture forecast');
	await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
	await routePendingForecast(page);
	await page.goto('/?layer=forecast&at=48.1374,11.5755&place=Munich');
	await expect(page.getByTestId('forecast-pending')).toContainText('comes on 11 Dec');
	const fc = page.getByTestId('place-panel').getByTestId('panel-forecast');
	// the usual odds take the big numbers, with a line on when the forecast comes
	await expect(fc.getByTestId('forecast-depth')).toContainText(
		/^\s*(<1|>99|\d+)%\s+chance of snow on the ground, historically \(1996–2025\)/
	);
	await expect(fc).toContainText('The forecast comes on 11 Dec');
	await expect(fc.getByTestId('forecast-snowfall')).toContainText(
		/^\s*(<1|>99|\d+)%\s+chance of fresh snow falling Dec 24–26, historically/
	);
	await expect(fc).toContainText('The forecast comes on 12 Dec');
	await expect(fc).not.toContainText(/NaN|forecast of 2 Dec/);
});

test('forecast: still pending after its due day, it says the forecast is late', async ({
	page
}) => {
	test.skip(REAL, 'fixture forecast');
	await page.clock.setFixedTime(new Date('2026-12-16T12:00:00Z'));
	await routePendingForecast(page);
	await page.goto('/?layer=forecast&at=48.1374,11.5755&place=Munich');
	await expect(page.getByTestId('forecast-pending')).toContainText('is late: it was due on 11 Dec');
	await expect(page.getByTestId('legend-pending')).toContainText('the update is late');
	const fc = page.getByTestId('place-panel').getByTestId('panel-forecast');
	await expect(fc).toContainText('The forecast is late: it was due on 11 Dec.');
	await expect(fc).toContainText('The forecast is late: it was due on 12 Dec.');
	await expect(fc.getByTestId('forecast-depth')).toContainText('historically');
});

test('forecast: the normal keeps its own amount when forecast.json uses another', async ({
	page
}) => {
	test.skip(REAL, 'fixture forecast');
	await page.route('**/forecast/forecast.json', async (route) => {
		const res = await route.fetch();
		const json = await res.json();
		json.snowfall.amount_mm_we = 1;
		await route.fulfill({ response: res, json });
	});
	await page.goto('/?layer=forecast&period=snowfall&at=48.1374,11.5755&place=Munich');
	const snow = page.getByTestId('place-panel').getByTestId('forecast-snowfall');
	await expect(snow).toContainText(
		/Historically \d+% \(counted with a slightly different amount\)/
	);
});

test('forecast: without forecast.json there is no This Christmas tab', async ({ page }) => {
	await page.route('**/forecast/forecast.json', (route) =>
		route.fulfill({ status: 404, body: '' })
	);
	await page.goto('/?layer=forecast');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect(page.getByRole('radio', { name: 'This Christmas' })).toHaveCount(0);
});
