import { expect, test } from '@playwright/test';

/** The place panel's layout (D-19): every part in its own box, under a plain title. */
const MUNICH = '/?at=48.1374,11.5755&place=Munich';

test('the place panel: titled boxes in order, the number never alone', async ({ page }) => {
	await page.goto(MUNICH);
	const panel = page.getByTestId('place-panel');
	await expect(panel.getByTestId('headline')).toHaveText(/^\d+%$/);

	// each part is a box with a title, styled like the forecast box
	const boxes = panel.locator('section.box');
	await expect(boxes.locator('> h3')).toHaveText([
		/^(Christmas \d{4} forecast|Chance of snow at Christmas)$/,
		'Chance of a white Christmas',
		/^Every Christmas since \d{4}$/,
		'How the chance of snow has changed over time',
		'White Christmas in a warmer world'
	]);
	const bg = await boxes.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
	expect(new Set(bg).size).toBe(1);
	expect(bg[0]).not.toBe('rgba(0, 0, 0, 0)');

	// the big number says what it is: a chance, then how often in plain words
	const top = boxes.nth(1);
	await expect(top).toContainText(/\d+% chance/);
	await expect(top).toContainText(
		/Snow on Christmas Day: (about \d+ in 10 years|never|rarely.*|almost every year|every year) \(\d+ of \d+ years, \d{4}–\d{4}\)/
	);
	// screen readers hear the number and its line when they change, not the whole box
	const live = top.locator('[aria-live]');
	await expect(live).toHaveCount(1);
	await expect(live).toContainText(/\d+% chance/);
	await expect(live.getByRole('combobox')).toHaveCount(0);
	// the definition is chosen in the same box, and the line follows it
	await top.getByRole('combobox').selectOption({ label: 'Snow on all three days' });
	await expect(top).toContainText(/Snow on all three days: /);

	// by decade and the trend belong to the change over time
	const change = boxes.filter({ hasText: 'How the chance of snow has changed over time' });
	await expect(change.getByRole('heading', { level: 4 })).toHaveText([
		'By decade',
		/^Trend \d{4}–\d{4}$/
	]);

	// gone: the mean snow depth (each year's depth stays in the year details and the table)
	await expect(panel.getByRole('heading', { name: 'Snow depth' })).toHaveCount(0);
	await expect(panel).not.toContainText('averaged');
	// and the old titles
	await expect(panel).not.toContainText(/Then vs now/i);
	await expect(panel.getByRole('heading', { name: 'In a warmer world', exact: true })).toHaveCount(
		0
	);
});

test('the place panel starts with the forecast in two headlines with big numbers', async ({
	page
}) => {
	test.skip(!!process.env.E2E_REAL, 'fixture forecast');
	await page.goto(MUNICH);
	const lead = page.getByTestId('place-panel').locator('section.box').first();
	await expect(lead).toHaveAttribute('data-testid', 'panel-forecast');
	const depth = lead.getByTestId('forecast-depth');
	const snow = lead.getByTestId('forecast-snowfall');
	await expect(depth).toContainText(/chance of snow on the ground\. Historically \d+% chance\./);
	await expect(snow).toContainText(/chance of fresh snow falling Dec 24–26\. Historically \d+%\./);
	await expect(lead.getByTestId('forecast-run')).toContainText(/ECMWF forecast of \d+ Dec/);
	// the number is large, the sentence small beside it
	for (const row of [depth, snow]) {
		const num = row.locator('.hl-num');
		await expect(num).toHaveText(/^(<1|>99|\d+)%$/);
		const big = await num.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
		const small = await row.locator('p').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
		expect(big).toBeGreaterThan(2 * small);
	}
	// a thin line between snow on the ground and snow falling
	const line = await snow.evaluate((e) => getComputedStyle(e).borderTopStyle);
	expect(line).toBe('solid');
	// the historical number below is clearly smaller than the forecast numbers
	const fcSize = await depth
		.locator('.hl-num')
		.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
	const histSize = await page
		.getByTestId('headline')
		.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
	expect(histSize).toBeLessThan(0.75 * fcSize);
	// the warmer-world list marks +2 °C, the level the Future tab opens at
	await expect(page.getByTestId('place-panel').locator('li[aria-current="true"]')).toContainText(
		'+2 °C world'
	);
});

test('the place panel shows the usual odds big when there is no forecast', async ({ page }) => {
	await page.route('**/forecast/forecast.json', (route) =>
		route.fulfill({ status: 404, body: '' })
	);
	await page.goto(MUNICH);
	const lead = page.getByTestId('place-panel').locator('section.box').first();
	await expect(lead.locator('> h3')).toHaveText('Chance of snow at Christmas');
	await expect(lead.getByTestId('forecast-depth')).toContainText(
		/^\s*(<1|>99|\d+)%\s+chance of snow on the ground, historically \(1996–2025\)/
	);
	await expect(lead).toContainText('The Christmas forecast is not published yet.');
	await expect(lead).not.toContainText(/NaN|undefined/);
	await expect(lead.getByTestId('forecast-run')).toHaveCount(0);
});
