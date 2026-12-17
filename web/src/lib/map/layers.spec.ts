import { describe, expect, it } from 'vitest';
import { parseManifest, withForecast } from '#lib/data/manifest.ts';
import { parseForecast } from '#lib/data/forecast.ts';
import {
	thresholdHasLayers,
	availableKinds,
	forecastModes,
	futureModes,
	normalizeSelection,
	periodOptions,
	resolveLayer,
	warmingLevelNote,
	FUTURE_MODE_LABELS,
	KIND_LABELS
} from './layers';

const layer = (o: Record<string, unknown>) => ({
	url: `tiles/${o.id}.pmtiles`,
	colormap: 'probability',
	...o
});

function manifest(projections = true) {
	return parseManifest({
		schema_version: 1,
		data_version: 't',
		built: '',
		build_hash: '',
		years: { first: 1950, last: 2025 },
		threshold_cm: 1,
		attribution: '',
		definitions: [
			{ id: 'christmas_day', label: 'Dec 25', short: 'Dec 25', description: '', default: true },
			{ id: 'all_three_days', label: 'DWD', short: 'Dec 24–26', description: '' }
		],
		windows: [
			{ id: '1950_2025', label: '1950–2025', start: 1950, end: 2025, kind: 'full' },
			{ id: '1961_1990', label: '1961–1990', start: 1961, end: 1990, kind: 'normal' },
			{ id: '1996_2025', label: '1996–2025', start: 1996, end: 2025, kind: 'normal' },
			{ id: '2006_2015', label: '2006–2015', start: 2006, end: 2015, kind: 'decade' },
			{ id: '2016_2025', label: '2016–2025', start: 2016, end: 2025, kind: 'decade' }
		],
		layers: [
			layer({ id: 'p1', kind: 'probability', definition: 'christmas_day', window: '2006_2015' }),
			layer({ id: 'p2', kind: 'probability', definition: 'christmas_day', window: '1996_2025' }),
			layer({ id: 'p3', kind: 'probability', definition: 'christmas_day', window: '1950_2025' }),
			layer({ id: 'p4', kind: 'probability', definition: 'christmas_day', window: '2016_2025' }),
			layer({ id: 'p5', kind: 'probability', definition: 'all_three_days', window: '1996_2025' }),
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
			layer({ id: 'f2', kind: 'projection', definition: 'christmas_day', warming_level: 2.0 }),
			layer({ id: 'f15', kind: 'projection', definition: 'christmas_day', warming_level: 1.5 }),
			layer({
				id: 'fc2',
				kind: 'projection_change',
				definition: 'christmas_day',
				warming_level: 2.0,
				colormap: 'change',
				hatch_disagreement: true
			})
		],
		colormaps: {},
		points: { index: 'points/index.json', tile_deg: 5, format: 'wx-points-v1' },
		projections: projections
			? {
					available: true,
					warming_levels: [
						{ gwl: 1.5, label: '+1.5 °C', approx: '2030s' },
						{ gwl: 2.0, label: '+2 °C', approx: '2050s' },
						{
							gwl: 3.0,
							label: '+3 °C',
							approx: 'not reached under SSP2-4.5 by most models'
						}
					]
				}
			: { available: false },
		places: 'places.json',
		regions: 'regions.json'
	});
}

describe('availableKinds', () => {
	it('offers Future only when the manifest says projections are available', () => {
		expect(availableKinds(manifest(true))).toEqual([
			'probability',
			'change',
			'trend',
			'projection',
			'snow_now'
		]);
		expect(availableKinds(manifest(false))).toEqual(['probability', 'change', 'trend', 'snow_now']);
	});
});

describe('Snow now (satellite snow cover)', () => {
	it('is always offered, last, whatever the data has', () => {
		expect(availableKinds(manifest(true)).at(-1)).toBe('snow_now');
		expect(availableKinds(manifest(false), 'all_three_days')).toContain('snow_now');
	});

	it('is kept as the selection, with no period and no data layer', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'snow_now', period: '1996_2025' });
		expect(sel.kind).toBe('snow_now');
		expect(sel.period).toBe('');
		expect(sel.definition).toBe('christmas_day');
		expect(periodOptions(m, 'snow_now', 'christmas_day')).toEqual([]);
		expect(resolveLayer(m, sel)).toBeNull();
	});

	it('keeps the definition, so the place panel still follows it', () => {
		const sel = normalizeSelection(manifest(), { kind: 'snow_now', definition: 'all_three_days' });
		expect(sel).toMatchObject({ kind: 'snow_now', definition: 'all_three_days' });
	});
});

describe('periodOptions', () => {
	it('lists probability windows as full period, normals, then decades newest first', () => {
		const opts = periodOptions(manifest(), 'probability', 'christmas_day');
		expect(opts.map((o) => o.value)).toEqual(['1950_2025', '1996_2025', '2016_2025', '2006_2015']);
		expect(opts[0].label).toBe('1950–2025');
	});

	it('labels change layers as "then vs now"', () => {
		const opts = periodOptions(manifest(), 'change', 'christmas_day');
		expect(opts).toEqual([{ value: '1961_1990__1996_2025', label: '1961–1990 → 1996–2025' }]);
	});

	it('lists warming levels that have a layer, in manifest order', () => {
		const opts = periodOptions(manifest(), 'projection', 'christmas_day');
		// contract v1.3: approx may be long, so the option shows the label only
		expect(opts).toEqual([
			{ value: '1.5', label: '+1.5 °C' },
			{ value: '2', label: '+2 °C' }
		]);
		expect(warmingLevelNote(manifest(), '2')).toBe('2050s');
		expect(warmingLevelNote(manifest(), '3')).toBe('not reached under SSP2-4.5 by most models');
	});

	it('is empty when a definition has no layer of that kind', () => {
		expect(periodOptions(manifest(), 'trend', 'all_three_days')).toEqual([]);
	});
});

describe('normalizeSelection + resolveLayer', () => {
	it('defaults to the default definition, probability and the latest 30-year normal', () => {
		const m = manifest();
		const sel = normalizeSelection(m, {});
		expect(sel).toEqual({
			definition: 'christmas_day',
			kind: 'probability',
			period: '1996_2025',
			threshold: 'default'
		});
		expect(resolveLayer(m, sel)?.id).toBe('p2');
	});

	it('snaps an unavailable period to the first available one', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'change', period: '1950_2025' });
		expect(sel.period).toBe('1961_1990__1996_2025');
		expect(resolveLayer(m, sel)?.id).toBe('c1');
	});

	it('keeps a definition without map layers but resolves no layer (the panel still works)', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { definition: 'all_three_days', kind: 'trend' });
		expect(sel.definition).toBe('all_three_days');
		expect(resolveLayer(m, sel)).toBeNull();
	});

	it('drops unknown definitions and kinds, and Future when projections are off', () => {
		const sel = normalizeSelection(manifest(false), { definition: 'nope', kind: 'projection' });
		expect(sel.definition).toBe('christmas_day');
		expect(sel.kind).toBe('probability');
	});

	it('opens the Future tab at +2 °C, and keeps another level that is picked', () => {
		const m = manifest();
		expect(normalizeSelection(m, { kind: 'projection' }).period).toBe('2');
		expect(normalizeSelection(m, { kind: 'projection', period: 'nope' }).period).toBe('2');
		expect(normalizeSelection(m, { kind: 'projection', period: '1.5' }).period).toBe('1.5');
	});

	it('names the tabs Historical, Future and This Christmas, and the Future views Projected chance and Change vs today', () => {
		expect(KIND_LABELS.probability).toBe('Historical');
		expect(KIND_LABELS.projection).toBe('Future');
		expect(KIND_LABELS.forecast).toBe('This Christmas');
		expect(KIND_LABELS.forecast_normal).toBe('This Christmas');
		expect(FUTURE_MODE_LABELS).toEqual({
			projection: 'Projected chance',
			projection_change: 'Change vs today'
		});
	});

	it('resolves a projection layer by warming level', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'projection', period: '2' });
		expect(resolveLayer(m, sel)?.id).toBe('f2');
	});
});

describe('Future: change vs today (contract v1.2)', () => {
	it('offers both Future views when both layer kinds exist, none when projections are off', () => {
		expect(futureModes(manifest(true))).toEqual(['projection', 'projection_change']);
		expect(futureModes(manifest(false))).toEqual([]);
		// projection_change is a view under the Future tab, not a tab of its own
		expect(availableKinds(manifest(true))).not.toContain('projection_change');
	});

	it('offers the Future tab only for definitions with projection layers', () => {
		expect(availableKinds(manifest(true), 'christmas_day')).toContain('projection');
		expect(availableKinds(manifest(true), 'all_three_days')).not.toContain('projection');
	});

	it('resolves the change-vs-today layer for the same warming level', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'projection_change', period: '2' });
		expect(sel.kind).toBe('projection_change');
		expect(resolveLayer(m, sel)?.id).toBe('fc2');
	});

	it('snaps to a warming level that has a change layer', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'projection_change', period: '1.5' });
		expect(sel.period).toBe('2');
		expect(periodOptions(m, 'projection_change', 'christmas_day')).toEqual([
			{ value: '2', label: '+2 °C' }
		]);
	});

	it('falls back to the projected probability for a definition without change layers', () => {
		const m = manifest();
		const sel = normalizeSelection(m, { kind: 'projection_change', definition: 'all_three_days' });
		expect(sel.kind).toBe('probability');
	});

	it('ignores projection_change when projections are not available', () => {
		const sel = normalizeSelection(manifest(false), { kind: 'projection_change' });
		expect(sel.kind).toBe('probability');
	});
});

describe('thresholds (contract v1.5)', () => {
	function v15() {
		const base = manifest(true) as unknown as Record<string, unknown>;
		const raw = (o: Record<string, unknown>) => ({
			url: `tiles/${o.id}.pmtiles`,
			colormap: 'probability',
			threshold: 'raw',
			definition: 'christmas_day',
			...o
		});
		return parseManifest({
			...base,
			threshold_cm: 5,
			thresholds: [
				{
					id: 'calibrated',
					cm: 5,
					default: true,
					station_equivalent_cm: 1,
					label: 'c',
					description: ''
				},
				{ id: 'raw', cm: 1, label: 'r', description: '' }
			],
			layers: [
				...(base.layers as Record<string, unknown>[]).map((l) => ({
					...l,
					threshold: 'calibrated'
				})),
				raw({ id: 'p2r', kind: 'probability', window: '1996_2025' }),
				raw({ id: 'p3r', kind: 'probability', window: '1950_2025' }),
				raw({ id: 'c1r', kind: 'change', from: '1961_1990', to: '1996_2025', colormap: 'change' }),
				raw({ id: 't1r', kind: 'trend', window: '1950_2025', colormap: 'trend' })
			]
		});
	}

	it('defaults to the calibrated threshold and picks layers by threshold', () => {
		const m = v15();
		const cal = normalizeSelection(m, {});
		expect(cal.threshold).toBe('calibrated');
		expect(resolveLayer(m, cal)?.id).toBe('p2');
		const raw = normalizeSelection(m, { threshold: 'raw' });
		expect(resolveLayer(m, raw)?.id).toBe('p2r');
	});

	it('offers only the periods the raw threshold has, snapping a missing one', () => {
		const m = v15();
		expect(periodOptions(m, 'probability', 'christmas_day', 'raw').map((o) => o.value)).toEqual([
			'1950_2025',
			'1996_2025'
		]);
		const sel = normalizeSelection(m, { threshold: 'raw', period: '2016_2025' });
		expect(sel.period).toBe('1996_2025');
		expect(resolveLayer(m, sel)?.id).toBe('p2r');
	});

	it('has no Future for the raw threshold (projections are calibrated only)', () => {
		const m = v15();
		expect(availableKinds(m, 'christmas_day', 'raw')).toEqual([
			'probability',
			'change',
			'trend',
			'snow_now'
		]);
		expect(availableKinds(m, 'christmas_day', 'calibrated')).toContain('projection');
		const sel = normalizeSelection(m, { threshold: 'raw', kind: 'projection', period: '2' });
		expect(sel.kind).toBe('probability');
	});

	it('falls back to calibrated for a definition without raw layers', () => {
		const m = v15();
		expect(thresholdHasLayers(m, 'raw', 'all_three_days')).toBe(false);
		const sel = normalizeSelection(m, { threshold: 'raw', definition: 'all_three_days' });
		expect(sel.threshold).toBe('calibrated');
	});
});

describe('forecast (contract v1.7)', () => {
	const fcLayer = (definition: string, threshold: string | null) => ({
		id: `fc_${definition}`,
		kind: 'forecast',
		definition,
		threshold,
		url: `forecast/tiles/fc_${definition}.pmtiles`,
		colormap: 'probability'
	});
	function forecast(status: 'ok' | 'pending') {
		return parseForecast({
			format: 'wx-forecast-v1',
			status,
			season: 2026,
			days: ['2026-12-24', '2026-12-25', '2026-12-26'],
			run: { model: 'ECMWF IFS ENS', time: '2026-12-12T00:00:00Z', reaches: '', members: 50 },
			normal_window: '1996_2025',
			available_from: status === 'ok' ? {} : { christmas_day: '2026-12-11' },
			layers: [fcLayer('christmas_day', 'default')],
			snowfall: { rule: 'any_day', amount_mm_we: 1, layer: fcLayer('snowfall', null) }
		});
	}

	it('has no This Christmas tab without a forecast', () => {
		expect(availableKinds(withForecast(manifest(), null))).not.toContain('forecast');
	});

	it('offers the This Christmas tab, with snow on the ground and snow falling', () => {
		const m = withForecast(manifest(), forecast('ok'));
		expect(availableKinds(m)).toContain('forecast');
		expect(periodOptions(m, 'forecast', 'christmas_day').map((o) => o.value)).toEqual([
			'depth',
			'snowfall'
		]);
		expect(forecastModes(m, 'depth', 'christmas_day', 'default')).toEqual([
			'forecast',
			'forecast_normal'
		]);
	});

	it('resolves the forecast layer of the rule and threshold, and snowfall for any rule', () => {
		const m = withForecast(manifest(), forecast('ok'));
		const sel = normalizeSelection(m, { kind: 'forecast', definition: 'christmas_day' });
		expect(sel.period).toBe('depth');
		expect(resolveLayer(m, sel)?.id).toBe('fc_christmas_day');
		expect(resolveLayer(m, { ...sel, definition: 'all_three_days' })).toBeNull();
		expect(resolveLayer(m, { ...sel, definition: 'all_three_days', period: 'snowfall' })?.id).toBe(
			'fc_snowfall'
		);
	});

	it('shows the normal of the same rule and threshold beside the forecast', () => {
		const m = withForecast(manifest(), forecast('ok'));
		const sel = normalizeSelection(m, { kind: 'forecast_normal', period: 'depth' });
		expect(sel.kind).toBe('forecast_normal');
		expect(resolveLayer(m, sel)?.id).toBe('p2'); // probability, christmas_day, 1996_2025
		// no snowfall normal in this manifest
		expect(forecastModes(m, 'snowfall', 'christmas_day', 'default')).toEqual(['forecast']);
	});

	it('offers the normal only where the rule and threshold have a normal layer', () => {
		const m = withForecast(manifest(), forecast('ok'));
		// e.g. the raw 1 cm threshold has a normal map for Christmas Day only
		expect(forecastModes(m, 'depth', 'all_three_days', 'raw')).toEqual(['forecast']);
		expect(forecastModes(m, 'depth', 'all_three_days', 'default')).toEqual([
			'forecast',
			'forecast_normal'
		]);
	});

	it('keeps the This Christmas tab while it is pending, with no layer to draw', () => {
		const m = withForecast(manifest(), forecast('pending'));
		const sel = normalizeSelection(m, { kind: 'forecast' });
		expect(sel.kind).toBe('forecast');
		expect(resolveLayer(m, sel)).toBeNull();
	});
});

describe('forecast layers and the threshold switch', () => {
	it('do not make a threshold look available on the ERA5-Land tabs', () => {
		const fc = parseForecast({
			format: 'wx-forecast-v1',
			status: 'ok',
			season: 2026,
			run: { model: 'x', time: '2026-12-12T00:00:00Z', reaches: '', members: 50 },
			layers: [
				{
					id: 'fr',
					kind: 'forecast',
					definition: 'all_three_days',
					threshold: 'raw',
					url: 'forecast/tiles/fr.pmtiles',
					colormap: 'probability'
				}
			]
		});
		const m = withForecast(manifest(), fc);
		expect(thresholdHasLayers(m, 'raw', 'all_three_days')).toBe(false);
		expect(thresholdHasLayers(m, 'raw', 'all_three_days', 'forecast')).toBe(true);
	});
});
