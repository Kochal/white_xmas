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

	it('keeps a position from "Use my location" out of the shareable URL', () => {
		const view = { zoom: 8, lat: 48.1, lon: 11.5 };
		const at = { lat: 48.1374, lon: 11.5755 };
		const qs = serializeUrlState({
			view,
			selection: {},
			at,
			place: 'Your location',
			hideAt: true,
			hideView: true
		});
		// the map centre would give the position away too (the map flies there)
		expect(qs).toBe('');
		// locate, then a map click elsewhere: the clicked point is shared, the flown centre is not
		const click = { lat: 47.0824, lon: 8.9827 };
		expect(serializeUrlState({ view, selection: {}, at: click, hideView: true })).toBe(
			'?at=47.0824%2C8.9827'
		);
		// locate, then close: nothing
		expect(serializeUrlState({ view, selection: {}, hideView: true })).toBe('');
	});

	it('leaves out what is not set', () => {
		expect(serializeUrlState({ selection: {} })).toBe('');
	});
});
