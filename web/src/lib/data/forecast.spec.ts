import { describe, expect, it } from 'vitest';
import {
	countsAt,
	dayLabel,
	decodeForecastGrid,
	forecastSummary,
	loadForecast,
	parseForecast,
	runLabel,
	type Forecast
} from './forecast';

function okForecast(): Record<string, unknown> {
	return {
		format: 'wx-forecast-v1',
		status: 'ok',
		season: 2026,
		days: ['2026-12-24', '2026-12-25', '2026-12-26'],
		instants_utc: [0, 6, 12, 18],
		built: '2026-12-12T09:10:00Z',
		run: {
			model: 'ECMWF IFS ENS',
			time: '2026-12-12T00:00:00Z',
			reaches: '2026-12-27T00:00:00Z',
			resolution_deg: 0.25,
			members: 50
		},
		normal_window: '1996_2025',
		available_from: {},
		attribution: 'Forecast: ECMWF open data (IFS ensemble), CC BY 4.0.',
		layers: [
			{
				id: 'forecast__christmas_day',
				kind: 'forecast',
				definition: 'christmas_day',
				threshold: 'calibrated',
				url: 'forecast/tiles/forecast__christmas_day.pmtiles',
				colormap: 'probability'
			}
		],
		snowfall: {
			rule: 'any_day',
			amount_mm_we: 1,
			layer: {
				id: 'forecast__snowfall',
				kind: 'forecast',
				definition: 'snowfall',
				threshold: null,
				url: 'forecast/tiles/forecast__snowfall.pmtiles',
				colormap: 'probability'
			}
		},
		grid: {
			url: 'forecast/grid.bin.gz',
			format: 'wx-fcgrid-v1',
			res: 90,
			nx: 4,
			ny: 3,
			lon0: -180,
			lat0: 90,
			nodata: 255,
			bands: [
				{ definition: 'christmas_day', threshold: 'calibrated' },
				{ definition: 'snowfall', threshold: null }
			]
		}
	};
}

describe('parseForecast', () => {
	it('reads an ok forecast and marks its layers by variable', () => {
		const f = parseForecast(okForecast())!;
		expect(f.status).toBe('ok');
		expect(f.run.members).toBe(50);
		expect(f.layers[0].url).toBe(
			'forecast/tiles/forecast__christmas_day.pmtiles?v=2026-12-12T00%3A00%3A00Z'
		);
		expect(f.grid?.url).toBe('forecast/grid.bin.gz?v=2026-12-12T00%3A00%3A00Z');
		expect(f.layers.map((l) => [l.kind, l.variable, l.definition])).toEqual([
			['forecast', 'depth', 'christmas_day'],
			['forecast', 'snowfall', 'snowfall']
		]);
	});

	it('reads a pending forecast without layers or grid', () => {
		const raw = okForecast();
		Object.assign(raw, {
			status: 'pending',
			layers: [],
			available_from: { christmas_day: '2026-12-11' }
		});
		delete raw.snowfall;
		delete raw.grid;
		const f = parseForecast(raw)!;
		expect(f.status).toBe('pending');
		expect(f.layers).toEqual([]);
		expect(f.available_from.christmas_day).toBe('2026-12-11');
	});

	it('ignores anything that is not a wx-forecast-v1 document', () => {
		expect(parseForecast({ format: 'other' })).toBeNull();
		expect(parseForecast(null)).toBeNull();
	});
});

describe('loadForecast', () => {
	it('is null when the file is missing, so the site works without a forecast', async () => {
		const fetch404 = (async () => new Response('', { status: 404 })) as typeof fetch;
		expect(await loadForecast('/data', fetch404)).toBeNull();
	});
	it('is null when the network fails', async () => {
		const broken = (async () => {
			throw new Error('offline');
		}) as typeof fetch;
		expect(await loadForecast('/data', broken)).toBeNull();
	});
});

describe('grid lookup', () => {
	// 90° grid: 3 rows (90, 0, -90) × 4 columns (-180, -90, 0, 90), two bands
	const bytes = new Uint8Array(2 * 3 * 4).fill(255);
	bytes[1 * 4 + 2] = 31; // band 0, row lat 0, column lon 0
	bytes[12 + 1 * 4 + 2] = 7; // band 1
	it('gives every band at the nearest cell', () => {
		const f = parseForecast(okForecast())!;
		const g = decodeForecastGrid(bytes, f.grid!);
		expect(countsAt(g, 10, 20)).toEqual([
			{ definition: 'christmas_day', threshold: 'calibrated', count: 31 },
			{ definition: 'snowfall', threshold: null, count: 7 }
		]);
	});
	it('gives null counts at sea', () => {
		const f = parseForecast(okForecast())!;
		const g = decodeForecastGrid(bytes, f.grid!);
		expect(countsAt(g, -170, 80).every((b) => b.count === null)).toBe(true);
	});
	it('rejects a grid of the wrong size', () => {
		const f = parseForecast(okForecast())!;
		expect(() => decodeForecastGrid(new Uint8Array(5), f.grid!)).toThrow();
	});
});

describe('labels', () => {
	it('names the run', () => {
		expect(runLabel(parseForecast(okForecast()) as Forecast)).toBe('ECMWF run 12 Dec, 00 UTC');
	});
	it('names a day', () => {
		expect(dayLabel('2026-12-11')).toBe('11 Dec');
	});
	it('summarises a count with the share', () => {
		expect(forecastSummary(31, 50)).toBe('31 of 50 runs (62%)');
		expect(forecastSummary(0, 50)).toBe('0 of 50 runs (0%)');
	});
});
