import { describe, expect, it } from 'vitest';
import { parseUrlState, serializeUrlState } from './url-state';

describe('URL state', () => {
	it('round-trips view, selection and the selected place', () => {
		const state = {
			view: { zoom: 5.25, lat: 48.1, lon: 11.5 },
			selection: {
				definition: 'christmas_day',
				kind: 'change' as const,
				period: '1961_1990__1996_2025'
			},
			at: { lat: 48.14, lon: 11.58 },
			place: 'Munich'
		};
		const qs = serializeUrlState(state);
		expect(qs).toBe(
			'?def=christmas_day&layer=change&period=1961_1990__1996_2025&map=5.25%2F48.1000%2F11.5000&at=48.1400%2C11.5800&place=Munich'
		);
		expect(parseUrlState(new URLSearchParams(qs))).toEqual(state);
	});

	it('keeps the forecast views', () => {
		const p = (q: string) => parseUrlState(new URLSearchParams(q)).selection.kind;
		expect(p('layer=forecast&period=snowfall')).toBe('forecast');
		expect(p('layer=forecast_normal')).toBe('forecast_normal');
	});

	it('keeps the Snow now view', () => {
		expect(parseUrlState(new URLSearchParams('layer=snow_now')).selection.kind).toBe('snow_now');
	});

	it('ignores malformed values instead of failing', () => {
		const s = parseUrlState(new URLSearchParams('map=abc&at=95,10&layer=bogus&def=x'));
		expect(s.view).toBeUndefined();
		expect(s.at).toBeUndefined();
		expect(s.selection.kind).toBeUndefined();
		expect(s.selection.definition).toBe('x'); // validated later against the manifest
	});

	it('opens old links with th=raw, and new links never carry th (calibrated only)', () => {
		const s = parseUrlState(new URLSearchParams('def=christmas_day&th=raw&layer=probability'));
		expect(s.selection.threshold).toBeUndefined();
		expect(s.selection.kind).toBe('probability');
		expect(
			serializeUrlState({ selection: { definition: 'christmas_day', threshold: 'raw' } })
		).toBe('?def=christmas_day');
	});

	it('leaves out the selected point when asked (Use my location)', () => {
		const at = { lat: 47.0712, lon: 8.6531 };
		expect(serializeUrlState({ selection: {}, at, place: 'Your location', hideAt: true })).toBe('');
		// the map view is filtered before (shareableView in geolocate.ts)
		expect(
			serializeUrlState({
				view: { zoom: 7.3, lat: 48.1, lon: 11.6 },
				selection: {},
				at,
				hideAt: true
			})
		).toBe('?map=7.3%2F48.1000%2F11.6000');
	});

	it('leaves out what is not set', () => {
		expect(serializeUrlState({ selection: {} })).toBe('');
	});
});
