import { describe, expect, it } from 'vitest';
import type { Forecast, ForecastCount } from '#lib/data/forecast.ts';
import { headlinePct, headlines, runLine, type HeadlineInput } from './headlines';

const NOW = new Date('2026-12-17T10:00:00Z');

function fc(over: Partial<Forecast> = {}): Forecast {
	return {
		status: 'ok',
		season: 2026,
		days: ['2026-12-24', '2026-12-25', '2026-12-26'],
		run: {
			model: 'ECMWF IFS ENS',
			time: '2026-12-16T12:00:00Z',
			reaches: '2026-12-31T12:00:00Z',
			members: 50
		},
		normal_window: '1996_2025',
		available_from: {},
		attribution: '',
		layers: [],
		...over
	};
}

const band = (definition: string, count: number | null): ForecastCount => ({
	definition,
	threshold: definition === 'snowfall' ? null : 'calibrated',
	count
});

function input(over: Partial<HeadlineInput> = {}): HeadlineInput {
	return {
		forecast: fc(),
		rule: 'christmas_day',
		depth: band('christmas_day', 31),
		snowfall: band('snowfall', 12),
		glacier: false,
		depthNormal: 46.666,
		snowfallNormal: 37,
		now: NOW,
		...over
	};
}

describe('headlinePct', () => {
	it('rounds to whole numbers', () => {
		expect(headlinePct(62)).toBe('62%');
		expect(headlinePct(46.666)).toBe('47%');
		expect(headlinePct(2.5)).toBe('3%');
	});
	it('says <1% and >99% at the ends rather than 0 or 100', () => {
		expect(headlinePct(0)).toBe('<1%');
		expect(headlinePct(0.4)).toBe('<1%');
		expect(headlinePct(99.6)).toBe('>99%');
		expect(headlinePct(100)).toBe('>99%');
		expect(headlinePct(1)).toBe('1%');
		expect(headlinePct(99)).toBe('99%');
	});
	it('has no number for missing or invalid values, never NaN%', () => {
		expect(headlinePct(null)).toBeNull();
		expect(headlinePct(undefined)).toBeNull();
		expect(headlinePct(Number.NaN)).toBeNull();
	});
});

describe('headlines', () => {
	it('puts the forecast share of the members first, the normal beside it', () => {
		const h = headlines(input());
		expect(h.depth).toEqual({ big: '62%', forecast: true, normal: '47%', why: null });
		expect(h.snowfall).toEqual({ big: '24%', forecast: true, normal: '37%', why: null });
	});

	it('uses <1% and >99% for no or all members', () => {
		const h = headlines(input({ depth: band('christmas_day', 0), snowfall: band('snowfall', 50) }));
		expect(h.depth?.big).toBe('<1%');
		expect(h.snowfall?.big).toBe('>99%');
	});

	it('leaves out the normal when there is none, keeping the forecast', () => {
		const h = headlines(input({ depthNormal: null, snowfallNormal: null }));
		expect(h.depth).toEqual({ big: '62%', forecast: true, normal: null, why: null });
		expect(h.snowfall?.normal).toBeNull();
	});

	it('shows the normal big when no forecast is published', () => {
		const h = headlines(input({ forecast: null }));
		expect(h.depth).toEqual({
			big: '47%',
			forecast: false,
			normal: null,
			why: 'The Christmas forecast is not published yet.'
		});
		expect(h.snowfall?.big).toBe('37%');
		expect(h.snowfall?.forecast).toBe(false);
	});

	it('says when a rule comes into range, or that it is late', () => {
		const due = headlines(
			input({
				forecast: fc({ status: 'pending', available_from: { christmas_day: '2026-12-18' } })
			})
		);
		expect(due.depth?.forecast).toBe(false);
		expect(due.depth?.why).toBe(
			'The forecast comes on 18 Dec: forecasts reach only 15 days ahead.'
		);
		// pending with no date for snowfall: not published yet
		expect(due.snowfall?.why).toBe('The Christmas forecast is not published yet.');

		const late = headlines(input({ forecast: fc({ available_from: { snowfall: '2026-12-15' } }) }));
		expect(late.depth?.forecast).toBe(true);
		expect(late.snowfall).toEqual({
			big: '37%',
			forecast: false,
			normal: null,
			why: 'The forecast is late: it was due on 15 Dec.'
		});
	});

	it('falls back at sea in the forecast model', () => {
		const h = headlines(
			input({ depth: band('christmas_day', null), snowfall: band('snowfall', null) })
		);
		expect(h.depth?.why).toBe('No forecast here: the forecast model sees only sea.');
		expect(h.depth?.big).toBe('47%');
		expect(h.snowfall?.why).toBe('No forecast here: the forecast model sees only sea.');
	});

	it('falls back when the place has no forecast band at all', () => {
		const h = headlines(input({ depth: null, snowfall: null }));
		expect(h.depth?.forecast).toBe(false);
		expect(h.snowfall?.forecast).toBe(false);
	});

	it('ignores the forecast snow depth on a glacier, but not its snowfall', () => {
		const h = headlines(input({ glacier: true }));
		expect(h.depth?.forecast).toBe(false);
		expect(h.depth?.why).toMatch(/^Glacier/);
		expect(h.snowfall?.forecast).toBe(true);
	});

	it('treats a run without members as no forecast, never NaN%', () => {
		const h = headlines(input({ forecast: fc({ run: { ...fc().run, members: 0 } }) }));
		expect(h.depth?.forecast).toBe(false);
		expect(h.depth?.big).toBe('47%');
	});

	it('has no headline when there is neither a forecast nor a normal', () => {
		const h = headlines(input({ forecast: null, depthNormal: null, snowfallNormal: null }));
		expect(h.depth).toBeNull();
		expect(h.snowfall).toBeNull();
	});
});

describe('runLine', () => {
	it('names the model and the day of the run', () => {
		expect(runLine(fc())).toBe('ECMWF forecast of 16 Dec');
	});
});
