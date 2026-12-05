import { expect, test } from '@playwright/test';

/** The map layer tabs: each reads as its own button, inside the controls card. */
test('layer tabs are separate buttons, with a clear selected one', async ({ page, isMobile }) => {
	await page.goto('/');
	const toggle = page.getByRole('button', { name: 'Map layers' });
	if (await toggle.isVisible()) await toggle.click(); // phones fold the controls

	const tabs = page.locator('#layer-controls .layer-tabs label');
	await expect(tabs).toHaveCount(6);
	const card = (await page.locator('.controls').boundingBox())!;
	const boxes = await tabs.evaluateAll((els) =>
		els.map((el) => {
			const r = el.getBoundingClientRect();
			const s = getComputedStyle(el);
			return {
				x: r.x,
				y: r.y,
				right: r.right,
				bottom: r.bottom,
				height: r.height,
				border: parseFloat(s.borderTopWidth),
				bg: s.backgroundColor
			};
		})
	);
	for (const b of boxes) {
		// a visible button shape, inside the card
		expect(b.border).toBeGreaterThanOrEqual(1);
		expect(b.x).toBeGreaterThanOrEqual(card.x);
		expect(b.right).toBeLessThanOrEqual(card.x + card.width);
		// touch targets on phones
		if (isMobile) expect(b.height).toBeGreaterThanOrEqual(44);
	}
	// no two tabs touch: a gap on every side
	for (let i = 0; i < boxes.length; i++)
		for (let j = i + 1; j < boxes.length; j++) {
			const [a, b] = [boxes[i], boxes[j]];
			const apart =
				a.right + 4 <= b.x || b.right + 4 <= a.x || a.bottom + 4 <= b.y || b.bottom + 4 <= a.y;
			expect(apart, `tabs ${i} and ${j} touch`).toBe(true);
		}
	// the selected tab is filled; the others are not
	const selected = await page
		.locator('.layer-tabs label.checked')
		.evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(boxes.filter((b) => b.bg === selected)).toHaveLength(1);

	// keyboard: arrows move between the tabs as before
	await page.getByRole('radio', { name: 'Probability' }).focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByRole('radio', { name: 'Change' })).toBeChecked();
	await expect(page).toHaveURL(/layer=change/);
});
