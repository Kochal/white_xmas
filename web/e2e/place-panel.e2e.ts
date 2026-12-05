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
		'Chance of a white Christmas',
		/^Christmas \d{4} forecast$/,
		/^Every Christmas since \d{4}$/,
		'How the chance of snow has changed over time',
		'White Christmas in a warmer world'
	]);
	const bg = await boxes.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
	expect(new Set(bg).size).toBe(1);
	expect(bg[0]).not.toBe('rgba(0, 0, 0, 0)');

	// the big number says what it is: a chance, then how often in plain words
	const top = boxes.first();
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
