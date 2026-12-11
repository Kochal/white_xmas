// robots.txt, written at build time so its Sitemap line follows PUBLIC_SITE_URL.
import { SITE_URL } from '#lib/config.ts';
import { robotsTxt } from '#lib/seo.ts';

export const prerender = true;
export const trailingSlash = 'never';

export function GET(): Response {
	return new Response(robotsTxt(SITE_URL), {
		headers: { 'content-type': 'text/plain; charset=utf-8' }
	});
}
