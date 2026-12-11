import { describe, expect, it } from 'vitest';
import {
	datasetLd,
	indexablePaths,
	jsonLdScript,
	robotsTxt,
	sitemapXml,
	websiteLd
} from './seo.ts';

const SITE = 'https://snowatchristmas.com';
const GITHUB = 'https://kochal.github.io/white_xmas';

describe('indexablePaths', () => {
	it('turns page files into trailing-slash paths, home first, skipping dynamic routes', () => {
		expect(
			indexablePaths([
				'/src/routes/rankings/+page.svelte',
				'/src/routes/+page.svelte',
				'/src/routes/about/+page.svelte',
				'/src/routes/(legal)/imprint/+page.svelte',
				'/src/routes/place/[id]/+page.svelte'
			])
		).toEqual(['/', '/about/', '/imprint/', '/rankings/']);
	});
});

describe('sitemapXml', () => {
	it('lists absolute URLs on the site URL, with the base path, and a lastmod', () => {
		const xml = sitemapXml(GITHUB, ['/', '/about/'], '2026-12-10');
		expect(xml).toBe(
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
				'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
				'\t<url><loc>https://kochal.github.io/white_xmas/</loc><lastmod>2026-12-10</lastmod></url>\n' +
				'\t<url><loc>https://kochal.github.io/white_xmas/about/</loc><lastmod>2026-12-10</lastmod></url>\n' +
				'</urlset>\n'
		);
	});
});

describe('robotsTxt', () => {
	it('allows everything and names the sitemap on the site URL', () => {
		expect(robotsTxt(SITE)).toBe(
			'# allow crawling everything by default\nUser-agent: *\nDisallow:\n\nSitemap: https://snowatchristmas.com/sitemap.xml\n'
		);
	});
});

describe('structured data', () => {
	it('describes the site as a schema.org WebSite', () => {
		expect(websiteLd(SITE)).toEqual({
			'@context': 'https://schema.org',
			'@type': 'WebSite',
			name: 'White Christmas',
			url: 'https://snowatchristmas.com/',
			description: expect.any(String),
			inLanguage: 'en'
		});
	});

	it('describes the data as a schema.org Dataset Google can read', () => {
		const ld = datasetLd(SITE, 'https://github.com/Kochal/white_xmas/releases');
		// required and recommended properties of Google's Dataset rich result
		expect(ld).toMatchObject({
			'@context': 'https://schema.org',
			'@type': 'Dataset',
			url: 'https://snowatchristmas.com/downloads/',
			license: 'https://creativecommons.org/licenses/by/4.0/',
			isAccessibleForFree: true,
			creator: { '@type': 'Person', name: 'Alexander Koch' },
			temporalCoverage: '1950/..',
			spatialCoverage: {
				'@type': 'Place',
				geo: { '@type': 'GeoShape', box: '-90 -180 90 180' }
			},
			isBasedOn: 'https://doi.org/10.24381/cds.e2161bac',
			sameAs: 'https://github.com/Kochal/white_xmas/releases'
		});
		expect(ld.name.length).toBeGreaterThan(10);
		// Google: description between 50 and 5000 characters
		expect(ld.description.length).toBeGreaterThanOrEqual(50);
		expect(ld.description.length).toBeLessThanOrEqual(5000);
		expect(ld.distribution).toEqual([
			{
				'@type': 'DataDownload',
				name: expect.any(String),
				encodingFormat: 'application/json',
				contentUrl: 'https://snowatchristmas.com/data/places.json'
			},
			{
				'@type': 'DataDownload',
				name: expect.any(String),
				encodingFormat: 'application/json',
				contentUrl: 'https://snowatchristmas.com/data/regions.json'
			}
		]);
	});
});

describe('jsonLdScript', () => {
	it('writes a script tag that parses back, and cannot be closed early by the data', () => {
		const tag = jsonLdScript({ name: 'a </script><b>' });
		expect(tag.startsWith('<script type="application/ld+json">')).toBe(true);
		expect(tag.match(/<\/script>/g)).toHaveLength(1);
		const body = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));
		expect(JSON.parse(body)).toEqual({ name: 'a </script><b>' });
	});
});
