import { expect, test } from '@playwright/test';

// The map keeps its state in the URL with a short debounce. Leaving the map (Back, or a link)
// must not let a pending sync write the map's query onto the page being navigated to. Back
// changes window.location at once, while the map stays mounted until the next page's data
// has loaded; a slow load (here: delayed on purpose) leaves that window open.
test('going Back from the map does not carry the map state onto the previous page', async ({
	page
}) => {
	await page.goto('/methodology');
	await page.locator('header a').first().click(); // the site name links to the map
	await expect(page).toHaveURL(/[?&]layer=/); // the map has written its first view
	// hold the methodology page's data so the map stays mounted after Back
	await page.route('**/methodology/__data.json*', async (route) => {
		await new Promise((r) => setTimeout(r, 3000));
		await route.continue();
	});
	// change the view, so a URL sync is pending, and leave straight away
	const search = page.getByRole('combobox', { name: 'Search for a place' });
	await search.fill('Munich');
	await expect(page.getByRole('option').first()).toContainText('Munich');
	await search.press('Enter');
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toContainText(/method/i, {
		timeout: 10_000
	});
	await page.waitForTimeout(500); // anything still pending would have fired by now
	expect(new URL(page.url()).pathname).toMatch(/\/methodology\/?$/);
	expect(new URL(page.url()).search).toBe('');
});
