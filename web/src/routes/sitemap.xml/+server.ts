// sitemap.xml, written at build time: every page, as an absolute URL on the site URL.
import { SITE_URL } from '#lib/config.ts';
import { indexablePaths, sitemapXml } from '#lib/seo.ts';

export const prerender = true;
// a file, not a directory: no trailing slash (the layout's 'always' is for pages)
export const trailingSlash = 'never';

const pages = indexablePaths(Object.keys(import.meta.glob('/src/routes/**/+page.svelte')));

export function GET(): Response {
	const lastmod = new Date().toISOString().slice(0, 10);
	return new Response(sitemapXml(SITE_URL, pages, lastmod), {
		headers: { 'content-type': 'application/xml; charset=utf-8' }
	});
}
