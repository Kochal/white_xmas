// What search engines read besides the pages: sitemap.xml, robots.txt and schema.org
// structured data (JSON-LD). Pure functions of the site URL, so they work for the github.io
// base path and the custom domain alike; the routes and Seo.svelte pass SITE_URL in.

export const SITE_NAME = 'White Christmas';

/**
 * The URL path of every prerendered page, from the `+page.svelte` file names
 * (`import.meta.glob('/src/routes/**\/+page.svelte')`), in the trailing-slash form of the
 * canonical tags. Dynamic routes have no fixed URL and are left out; groups `(name)` don't
 * show in URLs.
 */
export function indexablePaths(pageFiles: string[]): string[] {
	return pageFiles
		.map((f) => f.replace(/^\/src\/routes/, '').replace(/\/\+page\.svelte$/, ''))
		.filter((p) => !p.includes('['))
		.map((p) => p.replace(/\/\([^/)]+\)/g, ''))
		.map((p) => (p === '' ? '/' : `${p}/`))
		.sort((a, b) => (a === '/' ? -1 : b === '/' ? 1 : a.localeCompare(b)));
}

/** sitemap.xml (sitemaps.org protocol) for paths under siteUrl, all with the same lastmod. */
export function sitemapXml(siteUrl: string, paths: string[], lastmod: string): string {
	const urls = paths.map(
		(p) => `\t<url><loc>${escapeXml(siteUrl + p)}</loc><lastmod>${lastmod}</lastmod></url>\n`
	);
	return (
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
		urls.join('') +
		'</urlset>\n'
	);
}

/** robots.txt: crawl everything, and here is the sitemap. */
export function robotsTxt(siteUrl: string): string {
	return `# allow crawling everything by default\nUser-agent: *\nDisallow:\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

/** schema.org WebSite for the home page: gives Google the site's name. */
export function websiteLd(siteUrl: string) {
	return {
		'@context': 'https://schema.org',
		'@type': 'WebSite',
		name: SITE_NAME,
		url: `${siteUrl}/`,
		description:
			'How often there has been snow on the ground at Christmas anywhere on Earth since 1950, how that has changed, and how it changes in a warmer world.',
		inLanguage: 'en'
	};
}

/**
 * schema.org Dataset for the downloads page (Google Dataset Search). Only files that exist on
 * every deployment are listed as downloads: the site's own places.json and regions.json. The
 * release files on GitHub carry the data version in their names, which the build doesn't know,
 * so the releases page is linked as sameAs instead.
 */
export function datasetLd(siteUrl: string, releasesUrl: string) {
	return {
		'@context': 'https://schema.org',
		'@type': 'Dataset',
		name: 'White Christmas: snow on the ground at Christmas since 1950',
		description:
			'How often there has been snow on the ground on 24, 25 and 26 December, for every land grid cell of about 9 km on Earth, from 1950 to the latest December. Computed from the daily-mean snow depth of the ERA5-Land reanalysis, with the change between climate normal periods, trends, and projections at +1.5, +2 and +3 °C of global warming from CMIP6 climate models. Includes values for cities (GeoNames) and countries (Natural Earth).',
		url: `${siteUrl}/downloads/`,
		sameAs: releasesUrl,
		keywords: [
			'white Christmas',
			'snow depth',
			'snow cover',
			'climate change',
			'ERA5-Land',
			'reanalysis',
			'CMIP6'
		],
		license: 'https://creativecommons.org/licenses/by/4.0/',
		isAccessibleForFree: true,
		creator: { '@type': 'Person', name: 'Alexander Koch' },
		isBasedOn: 'https://doi.org/10.24381/cds.e2161bac',
		temporalCoverage: '1950/..',
		spatialCoverage: {
			'@type': 'Place',
			name: 'Global (land)',
			geo: { '@type': 'GeoShape', box: '-90 -180 90 180' }
		},
		variableMeasured: 'Probability of snow on the ground at Christmas',
		distribution: [
			{
				'@type': 'DataDownload',
				name: 'Values per city',
				encodingFormat: 'application/json',
				contentUrl: `${siteUrl}/data/places.json`
			},
			{
				'@type': 'DataDownload',
				name: 'Values per country',
				encodingFormat: 'application/json',
				contentUrl: `${siteUrl}/data/regions.json`
			}
		]
	};
}

/**
 * A `<script type="application/ld+json">` tag for `{@html}`. `<` is escaped as < so data
 * containing `</script>` cannot end the tag early; JSON.parse reads it back unchanged.
 */
export function jsonLdScript(data: unknown): string {
	const json = JSON.stringify(data).replace(/</g, '\\u003c');
	return `<script type="application/ld+json">${json}</script>`;
}

function escapeXml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
