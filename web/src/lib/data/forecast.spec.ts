import { describe, expect, it } from 'vitest';
import {
	countsAt,
	forecastAt,
	dayLabel,
	decodeForecastGrid,
	dueText,
	isOverdue,
	forecastSummary,
	leadNote,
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

	it('calls a pending rule late once its due day has passed', () => {
		expect(isOverdue('2026-12-11', new Date('2026-12-11T23:59:00Z'))).toBe(false);
		expect(isOverdue('2026-12-11', new Date('2026-12-12T00:00:00Z'))).toBe(true);
		expect(isOverdue('', new Date('2026-12-16T12:00:00Z'))).toBe(false);
		expect(dueText('2026-12-11', new Date('2026-12-10T12:00:00Z'))).toBe('from 11 Dec');
		expect(dueText('2026-12-11', new Date('2026-12-16T12:00:00Z'))).toBe(
			'late: it was due on 11 Dec'
		);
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
	it('falls back to the nearest land node within the radius on a coast', () => {
		const f = parseForecast(okForecast())!;
		const g = decodeForecastGrid(bytes, f.grid!);
		// lon -90, lat 0 is sea; lon 0 lat 0 (one node east) is land
		const near = forecastAt(g, -80, 5, 1);
		expect(near.moved).toBe(true);
		expect(near.counts[0].count).toBe(31);
		expect(forecastAt(g, -80, 5, 0)).toEqual({
			counts: countsAt(g, -80, 5),
			moved: false
		});
		// nothing on land within reach: stays at sea, not moved
		const far = forecastAt(g, -170, 80, 1);
		expect(far.moved).toBe(false);
		expect(far.counts.every((b) => b.count === null)).toBe(true);
	});
	it('does not move when the nearest node is land', () => {
		const f = parseForecast(okForecast())!;
		const g = decodeForecastGrid(bytes, f.grid!);
		expect(forecastAt(g, 10, 20, 2).moved).toBe(false);
	});
	it('rejects a grid of the wrong size', () => {
		const f = parseForecast(okForecast())!;
		expect(() => decodeForecastGrid(new Uint8Array(5), f.grid!)).toThrow();
	});
});

describe('labels', () => {
	it('names the run', () => {
		const f = parseForecast(okForecast()) as Forecast;
		expect(runLabel(f)).toBe('Forecast of 12 Dec');
		expect(runLabel({ ...f, run: { ...f.run, time: '2026-12-12T12:00:00Z' } })).toBe(
			'Forecast of 12 Dec, midday run'
		);
	});
	it('names a day', () => {
		expect(dayLabel('2026-12-11')).toBe('11 Dec');
	});
	it('summarises a count with the share', () => {
		expect(forecastSummary(31, 50)).toBe('31 of 50 runs (62%)');
		expect(forecastSummary(0, 50)).toBe('0 of 50 runs (0%)');
	});
});

describe('leadNote', () => {
	const at = (run: string) => ({
		...parseForecast(okForecast())!,
		run: { ...parseForecast(okForecast())!.run, time: run }
	});
	const now = (t: string) => new Date(t);
	it('counts each rule to the last hour it needs on its own days', () => {
		const run = at('2026-12-12T00:00:00Z');
		const t = now('2026-12-12T10:00:00Z');
		// Christmas Day: 25 Dec 18 UTC is 13.75 days after the run
		expect(leadNote(run, 'christmas_day', t)).toBe(
			'13 days ahead, a forecast is only a little better than the usual odds.'
		);
		// three days: 24 Dec 18 UTC to 26 Dec 18 UTC
		expect(leadNote(run, 'any_day', t)).toMatch(/^12–14 days ahead/);
		// snowfall totals need 00 UTC of the next day: 25 Dec 00 UTC to 27 Dec 00 UTC
		expect(leadNote(run, 'snowfall', t)).toMatch(/^13–15 days ahead/);
	});
	it('does not say 0 days for the last runs before Christmas Eve', () => {
		const run = at('2026-12-23T12:00:00Z');
		const t = now('2026-12-23T22:00:00Z');
		expect(leadNote(run, 'all_three_days', t)).toBe(
			'1–3 days ahead, the forecast is fairly firm, though the model can still be off locally.'
		);
		expect(leadNote(run, 'christmas_day', t)).toMatch(/^2 days ahead/);
		expect(leadNote(run, 'snowfall', t)).toMatch(/^1–3 days ahead/);
	});
	it('is firmer a few days ahead', () => {
		expect(leadNote(at('2026-12-21T00:00:00Z'), 'any_day', now('2026-12-21T10:00:00Z'))).toMatch(
			/^3–5 days ahead/
		);
		expect(leadNote(at('2026-12-17T12:00:00Z'), 'any_day', now('2026-12-18T10:00:00Z'))).toMatch(
			/^7–9 days ahead/
		);
	});
	it('says final forecast once Christmas is over', () => {
		expect(leadNote(at('2026-12-24T00:00:00Z'), 'any_day', new Date('2026-12-28T10:00:00Z'))).toBe(
			'Final forecast, made on Christmas Eve; Christmas is over.'
		);
	});
	it('during Christmas, names the run as the final one', () => {
		expect(
			leadNote(at('2026-12-24T00:00:00Z'), 'any_day', new Date('2026-12-25T10:00:00Z'))
		).toMatch(/^Final forecast, made on Christmas Eve\.$/);
	});
});
