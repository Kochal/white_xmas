import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkBuild } from './check-build.mjs';

const dirs = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Writes a fake build: files maps a relative path to its content. */
function build(files) {
	const dir = mkdtempSync(path.join(tmpdir(), 'check-build-'));
	dirs.push(dir);
	for (const [rel, content] of Object.entries(files)) {
		const full = path.join(dir, rel);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, content);
	}
	return dir;
}

const page = (site, extra = '') => `<!doctype html><head>
<link rel="canonical" href="${site}/about/" />
<meta property="og:url" content="${site}/about/" />
<meta property="og:image" content="${site}/og-image.png" />
<meta name="twitter:image" content="${site}/og-image.png" />
</head><body>${extra}</body>`;

/** sitemap.xml and robots.txt as the build writes them, for the given site URL and pages. */
const seo = (site, paths = ['/']) => ({
	'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `<url><loc>${site}${p}</loc><lastmod>2026-12-10</lastmod></url>`).join('\n')}
</urlset>`,
	'robots.txt': `User-agent: *\nDisallow:\n\nSitemap: ${site}/sitemap.xml\n`
});

describe('checkBuild', () => {
	it('accepts a clean root build for a custom domain', () => {
		const site = 'https://snowatchristmas.com';
		const dir = build({
			...seo(site),
			'index.html': page(
				site,
				'<a href="/about/">about</a> <a href="https://github.com/Kochal/white_xmas">repo</a>'
			),
			'_app/immutable/a.js': 'fetch("/data/manifest.json")'
		});
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([]);
	});

	it('flags a hard-coded /white_xmas in a root build, but not the repo link', () => {
		const site = 'https://snowatchristmas.com';
		const dir = build({
			...seo(site),
			'index.html': page(site),
			'_app/immutable/a.js':
				'const u="/white_xmas/data/x"; const r="https://github.com/Kochal/white_xmas";'
		});
		const problems = checkBuild({ dir, base: '', siteUrl: site });
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain('a.js');
		expect(problems[0]).toContain('/white_xmas/data/x');
	});

	it('flags a github.io URL when the site URL is a custom domain', () => {
		const site = 'https://snowatchristmas.com';
		const dir = build({
			'index.html': page(site),
			'_app/immutable/a.js': 'const s="https://kochal.github.io/white_xmas"'
		});
		const problems = checkBuild({ dir, base: '', siteUrl: site });
		expect(problems.some((p) => p.includes('kochal.github.io'))).toBe(true);
	});

	it('flags canonical and og tags that are not on the site URL', () => {
		const dir = build({ 'index.html': page('https://kochal.github.io/white_xmas') });
		const problems = checkBuild({ dir, base: '', siteUrl: 'https://snowatchristmas.com' });
		expect(problems.filter((p) => p.includes('not under the site URL'))).toHaveLength(4);
	});

	it('accepts a github.io build under its base and flags links outside it', () => {
		const site = 'https://kochal.github.io/white_xmas';
		const ok = build({
			...seo(site),
			'index.html': page(site, '<a href="/white_xmas/about/">x</a>')
		});
		expect(checkBuild({ dir: ok, base: '/white_xmas', siteUrl: site })).toEqual([]);
		const bad = build({ ...seo(site), 'index.html': page(site, '<a href="/about/">x</a>') });
		expect(checkBuild({ dir: bad, base: '/white_xmas', siteUrl: site })).toEqual([
			expect.stringContaining('root-absolute URL outside base')
		]);
	});

	it('ignores the data tree and reports an empty build', () => {
		const site = 'https://snowatchristmas.com';
		const dir = build({
			...seo(site),
			'index.html': page(site),
			'data/manifest.json': '{"u":"/white_xmas/"}'
		});
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([]);
		const empty = build({ 'data/x.json': '{}' });
		expect(checkBuild({ dir: empty, base: '' })).toEqual([
			expect.stringContaining('no text files')
		]);
	});
	it('allows other github.io links on a custom domain, but not kochal.github.io', () => {
		const site = 'https://snowatchristmas.com';
		const ok = build({
			...seo(site),
			'index.html': page(site, '<a href="https://maplibre.github.io/maplibre-gl-js/docs/">docs</a>')
		});
		expect(checkBuild({ dir: ok, base: '', siteUrl: site })).toEqual([]);
		const bad = build({
			...seo(site),
			'index.html': page(site, '<a href="https://Kochal.github.io/x/">old</a>')
		});
		expect(checkBuild({ dir: bad, base: '', siteUrl: site })).toEqual([
			expect.stringContaining('kochal.github.io')
		]);
	});

	it('flags root-absolute data and asset URLs in scripts of a base-path build', () => {
		const site = 'https://kochal.github.io/white_xmas';
		const html = page(site, '<a href="/white_xmas/">x</a>');
		const ok = build({
			...seo(site),
			'index.html': html,
			'_app/a.js': 'const d=`/white_xmas/data`; const x=a+"data/"+b; const y="data/x"'
		});
		expect(checkBuild({ dir: ok, base: '/white_xmas', siteUrl: site })).toEqual([]);
		for (const literal of ['"/data/x.json"', "'/_app/immutable/y.js'", '`/data/${p}`']) {
			const bad = build({
				...seo(site),
				'index.html': html,
				'_app/a.js': `fetch(${literal})`
			});
			expect(checkBuild({ dir: bad, base: '/white_xmas', siteUrl: site })).toEqual([
				expect.stringContaining('root-absolute URL in a base-path build')
			]);
		}
	});
});

describe('checkBuild: sitemap, robots.txt and structured data', () => {
	const site = 'https://snowatchristmas.com';
	const ld = (json) => `<script type="application/ld+json">${json}</script>`;

	it('accepts a sitemap of the built pages, a robots.txt that names it and valid JSON-LD', () => {
		const dir = build({
			...seo(site, ['/', '/about/']),
			'index.html': page(site, ld('{"@context":"https://schema.org","@type":"WebSite"}')),
			'about/index.html': page(site)
		});
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([]);
	});

	it('fails without sitemap.xml, without robots.txt or without its Sitemap line', () => {
		const { 'robots.txt': robots, 'sitemap.xml': sitemap } = seo(site);
		const noSitemap = build({ 'robots.txt': robots, 'index.html': page(site) });
		expect(checkBuild({ dir: noSitemap, base: '', siteUrl: site })).toEqual([
			expect.stringContaining('sitemap.xml is missing')
		]);
		const noRobots = build({ 'sitemap.xml': sitemap, 'index.html': page(site) });
		expect(checkBuild({ dir: noRobots, base: '', siteUrl: site })).toEqual([
			expect.stringContaining('robots.txt is missing')
		]);
		const noLine = build({
			'sitemap.xml': sitemap,
			'robots.txt': 'User-agent: *\nDisallow:\nSitemap: https://www.example.org/sitemap.xml\n',
			'index.html': page(site)
		});
		expect(checkBuild({ dir: noLine, base: '', siteUrl: site })).toEqual([
			expect.stringContaining(`robots.txt has no "Sitemap: ${site}/sitemap.xml" line`)
		]);
	});

	it('flags sitemap URLs off the site URL, and URLs with no built page', () => {
		const other = 'https://www.example.org';
		const dir = build({
			...seo(site),
			'sitemap.xml': `<urlset><url><loc>${site}/</loc></url><url><loc>${other}/about/</loc></url><url><loc>${site}/rankings/</loc></url></urlset>`,
			'index.html': page(site)
		});
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([
			expect.stringContaining(`sitemap.xml: ${other}/about/ is not under the site URL`),
			expect.stringContaining(`sitemap.xml: ${site}/rankings/ has no page in the build`)
		]);
	});

	it('flags an empty sitemap', () => {
		const dir = build({
			...seo(site),
			'sitemap.xml': '<urlset></urlset>',
			'index.html': page(site)
		});
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([
			expect.stringContaining('sitemap.xml lists no URLs')
		]);
	});

	it('flags JSON-LD that does not parse', () => {
		const dir = build({ ...seo(site), 'index.html': page(site, ld('{"@type":"WebSite",}')) });
		expect(checkBuild({ dir, base: '', siteUrl: site })).toEqual([
			expect.stringContaining('index.html: JSON-LD does not parse')
		]);
	});
});

describe('check-build CLI', () => {
	const cli = path.join(import.meta.dirname, '..', 'check-build.mjs');
	const run = (args, env = {}) =>
		spawnSync(process.execPath, [cli, ...args], {
			encoding: 'utf8',
			env: { ...process.env, BASE_PATH: '', PUBLIC_SITE_URL: '', ...env }
		});

	it('fails when no site URL is given, instead of skipping the tag checks', () => {
		const dir = build({ 'index.html': page('https://snowatchristmas.com') });
		const r = run(['--dir', dir]);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('no site URL');
	});

	it('takes the site URL from PUBLIC_SITE_URL and passes a clean build', () => {
		const site = 'https://snowatchristmas.com';
		const dir = build({ ...seo(site), 'index.html': page(site) });
		const r = run(['--dir', dir], { PUBLIC_SITE_URL: site });
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('build check ok');
	});
});
