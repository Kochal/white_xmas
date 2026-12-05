import { describe, expect, it } from 'vitest';
import { parseManifest, type Colormap } from '#lib/data/manifest.ts';
import { densityDecoder, snowAtZoom, snowLayer } from './snow';

// the pipeline's probability colour map (export/colors.py: YlGnBu over 0–100 %)
const PROBABILITY: Colormap = {
	unit: '%',
	domain: [0, 100],
	stops: [
		[0, '#ffffd9'],
		[12.5, '#edf8b1'],
		[25, '#c7e9b4'],
		[37.5, '#7fcdbb'],
		[50, '#41b6c4'],
		[62.5, '#1d91c0'],
		[75, '#225ea8'],
		[87.5, '#253494'],
		[100, '#081d58']
	]
};

describe('densityDecoder: a tile pixel → flake density (0–1)', () => {
	const density = densityDecoder(PROBABILITY);

	it('follows the chance: 50 % → 0.5, 100 % → 1', () => {
		expect(density(0x41, 0xb6, 0xc4, 255)).toBeCloseTo(0.5, 2);
		expect(density(0x08, 0x1d, 0x58, 255)).toBeCloseTo(1, 2);
	});

	it('reads colours between stops (56.25 % halfway between 50 and 62.5)', () => {
		// halfway between #41b6c4 and #1d91c0, rounded as the tile renderer does
		expect(density(47, 164, 194, 255)).toBeCloseTo(0.5625, 2);
	});

	it('has no snow at 0 % and at a few percent', () => {
		expect(density(0xff, 0xff, 0xd9, 255)).toBe(0);
		// 2 % : nearly the 0 % colour
		expect(density(254, 255, 214, 255)).toBe(0);
	});

	it('has no snow over sea or missing data (transparent pixels)', () => {
		expect(density(0, 0, 0, 0)).toBe(0);
		// a half-covered coastal pixel at a low zoom
		expect(density(0x08, 0x1d, 0x58, 90)).toBe(0);
	});

	it('has no snow on glaciers (grey fill and hatch lines)', () => {
		expect(density(224, 224, 224, 255)).toBe(0);
		expect(density(150, 150, 150, 255)).toBe(0);
	});

	it('ignores colours that are not on the colour map', () => {
		expect(density(255, 0, 0, 255)).toBe(0);
	});

	it('has no snow for colour maps that are not a chance in %', () => {
		const change = densityDecoder({ ...PROBABILITY, unit: 'pp', domain: [-50, 50] });
		expect(change(0x08, 0x1d, 0x58, 255)).toBe(0);
	});
});

describe('snowLayer: which layer drives the snow', () => {
	const layer = (o: Record<string, unknown>) => ({
		url: `tiles/${o.id}.pmtiles`,
		colormap: 'probability',
		...o
	});
	const m = parseManifest({
		schema_version: 1,
		data_version: 't',
		built: '',
		build_hash: '',
		years: { first: 1950, last: 2025 },
		threshold_cm: 5,
		attribution: '',
		definitions: [
			{ id: 'christmas_day', label: 'Dec 25', short: 'Dec 25', description: '', default: true },
			{ id: 'any_day', label: 'Any', short: 'Dec 24–26', description: '' }
		],
		windows: [
			{ id: '1950_2025', label: '1950–2025', start: 1950, end: 2025, kind: 'full' },
			{ id: '1961_1990', label: '1961–1990', start: 1961, end: 1990, kind: 'normal' },
			{ id: '1996_2025', label: '1996–2025', start: 1996, end: 2025, kind: 'normal' }
		],
		layers: [
			layer({ id: 'p61', kind: 'probability', definition: 'christmas_day', window: '1961_1990' }),
			layer({ id: 'p96', kind: 'probability', definition: 'christmas_day', window: '1996_2025' }),
			layer({ id: 'pany', kind: 'probability', definition: 'any_day', window: '1996_2025' }),
			layer({
				id: 'c1',
				kind: 'change',
				definition: 'christmas_day',
				from: '1961_1990',
				to: '1996_2025',
				colormap: 'change'
			}),
			layer({
				id: 't1',
				kind: 'trend',
				definition: 'christmas_day',
				window: '1950_2025',
				colormap: 'trend'
			}),
			layer({ id: 'f2', kind: 'projection', definition: 'christmas_day', warming_level: 2 }),
			layer({
				id: 'fc2',
				kind: 'projection_change',
				definition: 'christmas_day',
				warming_level: 2,
				colormap: 'change'
			}),
			layer({
				id: 'fc3',
				kind: 'projection_change',
				definition: 'christmas_day',
				warming_level: 3,
				colormap: 'change'
			})
		],
		colormaps: {
			probability: PROBABILITY,
			change: { unit: 'pp', domain: [-50, 50], stops: [] },
			trend: { unit: 'pp/decade', domain: [-15, 15], stops: [] }
		},
		points: { index: 'points/index.json', tile_deg: 5, format: 'wx-points-v1' },
		projections: { available: true, warming_levels: [{ gwl: 2, label: '+2 °C', approx: '' }] },
		places: 'places.json',
		regions: 'regions.json'
	});
	const byId = (id: string) => m.layers.find((l) => l.id === id)!;

	it('a chance layer drives its own snow', () => {
		expect(snowLayer(m, byId('p96'))?.id).toBe('p96');
		expect(snowLayer(m, byId('f2'))?.id).toBe('f2');
	});

	it('a change between normals snows like the later normal', () => {
		expect(snowLayer(m, byId('c1'))?.id).toBe('p96');
	});

	it('a future change snows like the future chance at the same warming level', () => {
		expect(snowLayer(m, byId('fc2'))?.id).toBe('f2');
	});

	it('no snow when the matching chance layer is missing', () => {
		// trend over 1950–2025: no 1950–2025 chance layer in this manifest
		expect(snowLayer(m, byId('t1'))).toBeNull();
		expect(snowLayer(m, byId('fc3'))).toBeNull();
		expect(snowLayer(m, null)).toBeNull();
	});

	it('a forecast in % drives its own snow', () => {
		const fc = layer({
			id: 'fc',
			kind: 'forecast',
			variable: 'depth',
			definition: 'christmas_day',
			threshold: 'calibrated'
		});
		expect(snowLayer(m, fc as never)?.id).toBe('fc');
	});
});

describe('snowAtZoom: flakes fall only once zoomed in to about a country', () => {
	it('no snow over continents and the world', () => {
		expect(snowAtZoom(1)).toBe(false);
		expect(snowAtZoom(3)).toBe(false); // the starting view
		expect(snowAtZoom(4.99)).toBe(false);
	});

	it('snow from zoom 5 in', () => {
		expect(snowAtZoom(5)).toBe(true);
		expect(snowAtZoom(7.5)).toBe(true);
		expect(snowAtZoom(10)).toBe(true);
	});
});
