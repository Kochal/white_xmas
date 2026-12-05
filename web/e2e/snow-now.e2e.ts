import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

/**
 * Snow now: the satellite snow cover from NASA GIBS. GIBS is never reached here: its tiles are
 * mocked with a paletted PNG like the ones it serves (no snow, snow and cloud in three bands).
 */

const GIBS = 'https://gibs.earthdata.nasa.gov/**';

function crc32(b: Uint8Array) {
	let c = ~0;
	for (const x of b) {
		c ^= x;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return ~c >>> 0;
}

function chunk(type: string, data: Buffer) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
}

/** A 256 px GIBS-like tile: palette 0 no snow (0,255,0, transparent), 1 full snow (255,0,0),
 *  2 cloud (0,191,255, transparent), in three vertical bands. */
const TILE = (() => {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(256, 0);
	ihdr.writeUInt32BE(256, 4);
	ihdr.set([8, 3, 0, 0, 0], 8);
	const row = Buffer.from([0, ...Array.from({ length: 256 }, (_, x) => Math.floor((x * 3) / 256))]);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('PLTE', Buffer.from([0, 255, 0, 255, 0, 0, 0, 191, 255])),
		chunk('tRNS', Buffer.from([0, 255, 0])),
		chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 256 }, () => row)))),
		chunk('IEND', Buffer.alloc(0))
	]);
})();

/** Serves the mocked tile for the given days and 404 for the rest; returns the requested URLs. */
async function mockGibs(page: Page, days: string[]) {
	const asked: string[] = [];
	await page.route(GIBS, (route) => {
		const url = route.request().url();
		asked.push(url);
		return days.some((d) => url.includes(`/${d}/`))
			? route.fulfill({
					contentType: 'image/png',
					body: TILE,
					headers: { 'access-control-allow-origin': '*' }
				})
			: route.fulfill({ status: 404, contentType: 'text/html', body: 'Not found' });
	});
	return asked;
}

async function openLayers(page: Page) {
	const toggle = page.getByRole('button', { name: 'Map layers' });
	if (await toggle.isVisible()) await toggle.click(); // phones fold the controls
}

test.beforeEach(async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-12-04T16:24:00Z'));
});

test('Snow now: the tab shows the newest complete day, its key and the NASA credit', async ({
	page
}) => {
	const asked = await mockGibs(page, ['2026-12-03', '2026-12-02']);
	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await openLayers(page);
	await page.getByRole('radio', { name: 'Snow now' }).check();

	await expect(page).toHaveURL(/layer=snow_now/);
	const legend = page.getByLabel('Legend');
	await expect(legend.getByRole('heading', { name: 'Snow now' })).toBeVisible();
	await expect(legend).toContainText('Satellite, 3 Dec');
	// the three classes, so cloud gaps aren't read as no snow (on phones too, without "Key")
	const key = legend.getByTestId('snow-now-key');
	await expect(key).toContainText('Snow');
	await expect(key).toContainText('No snow');
	await expect(key).toContainText('Cloud or no data');
	// snow is white, with an edge so the swatch shows on the white card
	const snowSwatch = key.locator('.swatch.snow');
	await expect(snowSwatch).toHaveCSS('background-color', 'rgb(255, 255, 255)');
	await expect(snowSwatch).not.toHaveCSS('border-top-color', 'rgb(255, 255, 255)');
	await expect(page.getByTestId('snow-now-note')).toContainText('3 Dec');

	// map tiles of that day come from GIBS (through the recolouring protocol)
	await expect
		.poll(() => asked.filter((u) => /2026-12-03\/GoogleMapsCompatible_Level8\/[1-8]\//.test(u)))
		.not.toHaveLength(0);
	expect(asked.some((u) => u.includes('/2026-12-04/'))).toBe(false); // not today's partial day

	// attribution per the GIBS terms
	const attrib = page.locator('.maplibregl-ctrl-attrib');
	await expect(attrib).toContainText('NASA GIBS', { useInnerText: false });
});

test('Snow now: cloud is a lighter grey on the dark map, so its place names stay readable', async ({
	page
}) => {
	await mockGibs(page, ['2026-12-03']);
	const cloudSwatch = () =>
		page
			.getByTestId('snow-now-key')
			.locator('.swatch.cloud')
			.evaluate((e) => getComputedStyle(e).backgroundColor);
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/?layer=snow_now');
	await expect(page.getByTestId('snow-now-key')).toBeVisible();
	expect(await cloudSwatch()).toBe('rgba(128, 133, 140, 0.8)');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(cloudSwatch).toBe('rgba(185, 190, 198, 0.75)');
});

test('Snow now: falls back to the day before when the newest day is 404', async ({ page }) => {
	const asked = await mockGibs(page, ['2026-12-02']);
	await page.goto('/?layer=snow_now');
	await expect(page.getByLabel('Legend')).toContainText('Satellite, 2 Dec');
	await expect
		.poll(() => asked.filter((u) => /2026-12-02\/GoogleMapsCompatible_Level8\/[1-8]\//.test(u)))
		.not.toHaveLength(0);
	// 3 Dec was asked once (the probe), and its tiles never
	expect(asked.filter((u) => u.includes('/2026-12-03/'))).toHaveLength(1);
});

test('Snow now: says so when GIBS has neither day', async ({ page }) => {
	await mockGibs(page, []);
	await page.goto('/?layer=snow_now');
	await expect(page.getByTestId('snow-now-unavailable')).toBeVisible();
	await openLayers(page);
	await expect(page.getByTestId('snow-now-note')).toHaveText(
		'The satellite map is not available right now.'
	);
});

test('Snow now: the place panel keeps the Christmas history', async ({ page }) => {
	await mockGibs(page, ['2026-12-03']);
	await page.goto('/?layer=snow_now&at=48.1374,11.5755&place=Munich');
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByRole('heading', { name: 'Munich' })).toBeVisible();
	await expect(panel.getByTestId('headline')).toHaveText(/\d+%/);
	await expect(panel.getByTestId('year-strip').locator('.cell')).not.toHaveCount(0);
});

test('Snow now: no request goes to NASA unless the tab is opened', async ({ page }) => {
	const asked = await mockGibs(page, ['2026-12-03']);
	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	await expect(page.getByLabel('Legend')).toBeVisible();
	await page.waitForTimeout(1500);
	expect(asked).toEqual([]);
});

test('Snow now: the legend names the source and leaves the map credits readable', async ({
	page
}) => {
	await mockGibs(page, ['2026-12-03']);
	await page.goto('/?layer=snow_now');
	await expect(page.getByLabel('Legend')).toContainText('Satellite, 3 Dec · NASA');
	// every credit (NASA GIBS, OpenFreeMap, ERA5-Land, ECMWF…) is on top where it starts,
	// on phones too, where the attribution spans the width under the legend
	const links = page.locator('.maplibregl-ctrl-attrib-inner a');
	await expect(links.first()).toHaveText('NASA GIBS');
	await expect
		.poll(() =>
			links.evaluateAll((as) =>
				as
					.filter((a) => {
						const r = a.getBoundingClientRect();
						const top = document.elementFromPoint(r.left + 2, r.top + r.height / 2);
						return !a.closest('.maplibregl-ctrl-attrib')!.contains(top);
					})
					.map((a) => a.textContent)
			)
		)
		.toEqual([]);
});

test('Snow now: opening the tab again after a failure tries again', async ({ page }) => {
	let up = false;
	await page.route(GIBS, (route) =>
		up && route.request().url().includes('/2026-12-03/')
			? route.fulfill({
					contentType: 'image/png',
					body: TILE,
					headers: { 'access-control-allow-origin': '*' }
				})
			: route.fulfill({ status: 404, contentType: 'text/html', body: 'Not found' })
	);
	await page.goto('/?layer=snow_now');
	await expect(page.getByTestId('snow-now-unavailable')).toBeVisible();
	up = true;
	await openLayers(page);
	await page.getByRole('radio', { name: 'Probability' }).check();
	await page.getByRole('radio', { name: 'Snow now' }).check();
	await expect(page.getByLabel('Legend')).toContainText('Satellite, 3 Dec');
});

test('methodology has a Snow now section the legend links to', async ({ page }) => {
	await page.goto('/methodology#snow-now');
	const h = page.locator('h2#snow-now');
	await expect(h).toHaveText('Snow now');
	await expect(page.locator('article')).toContainText('Global Imagery Browse Services');
});
