import { expect, test, type Page } from '@playwright/test';

/** The schema.org types of the JSON-LD blocks in the live DOM, after the app has hydrated. */
const ldTypes = (page: Page) =>
	page
		.locator('script[type="application/ld+json"]')
		.evaluateAll((els) => els.map((e) => JSON.parse(e.textContent ?? '{}')['@type']));

test('crawlers find robots.txt, the sitemap and one JSON-LD block per page', async ({
	page,
	request,
	isMobile
}) => {
	const robots = await (await request.get('robots.txt')).text();
	expect(robots).toMatch(/^Sitemap: \S+\/sitemap\.xml$/m);
	const sitemap = await request.get('sitemap.xml');
	expect(sitemap.ok()).toBe(true);
	expect(await sitemap.text()).toContain('/downloads/</loc>');

	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
	expect(await ldTypes(page)).toEqual(['WebSite']);

	// client-side navigation swaps the page's structured data instead of adding to it (through
	// the header links, which the phone layout folds into a menu; the head works the same there)
	if (isMobile) return;
	await page.goto('/about/');
	await page.getByRole('link', { name: 'Downloads' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Downloads' })).toBeVisible();
	expect(await ldTypes(page)).toEqual(['Dataset']);
	await page.getByRole('link', { name: 'About' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'About' })).toBeVisible();
	expect(await ldTypes(page)).toEqual([]);
});
