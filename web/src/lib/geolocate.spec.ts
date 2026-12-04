import { describe, expect, it } from 'vitest';
import {
	NOT_LOCATED,
	canLocate,
	locateErrorText,
	nextPrivacy,
	type PrivacyEvent
} from './geolocate';

describe('Use my location', () => {
	it('is offered only in a secure context with the Geolocation API', () => {
		const geo = { geolocation: {} };
		expect(canLocate({ isSecureContext: true, navigator: geo })).toBe(true);
		expect(canLocate({ isSecureContext: false, navigator: geo })).toBe(false);
		expect(canLocate({ isSecureContext: true, navigator: {} })).toBe(false);
		expect(canLocate(undefined)).toBe(false);
	});

	it('names the reason a position is not available', () => {
		expect(locateErrorText({ code: 1 })).toBe('permission was denied.');
		expect(locateErrorText({ code: 2 })).toBe('the browser could not determine your position.');
		expect(locateErrorText({ code: 3 })).toBe('the browser took too long to answer.');
		expect(locateErrorText(new Error('x'))).toBe('the browser could not determine your position.');
	});
});

describe('Use my location keeps the position out of the URL', () => {
	const run = (...events: PrivacyEvent[]) =>
		events.reduce((p, e) => nextPrivacy(p, e), NOT_LOCATED);

	it('hides the point and the map centre right after locating', () => {
		expect(run('located', 'move')).toEqual({ hideAt: true, hideView: true, flyingAway: false });
	});
	it('locate, then close: the map centre is still the position', () => {
		expect(run('located', 'move', 'close')).toMatchObject({ hideAt: false, hideView: true });
	});
	it('locate, then a map click: the clicked point is shared, the centre is not', () => {
		expect(run('located', 'move', 'map-click')).toMatchObject({ hideAt: false, hideView: true });
		expect(run('located', 'move', 'map-click', 'close')).toMatchObject({ hideView: true });
	});
	it('a pan or zoom by the visitor ends it', () => {
		expect(run('located', 'move', 'user-move')).toMatchObject({ hideView: false });
		expect(run('located', 'move', 'map-click', 'user-move')).toEqual(NOT_LOCATED);
	});
	it('a search pick ends it once its flight has arrived, not before', () => {
		const picked = run('located', 'move', 'search-pick');
		expect(picked).toMatchObject({ hideAt: false, hideView: true });
		expect(nextPrivacy(picked, 'move')).toEqual(NOT_LOCATED);
	});
	it('without a locate nothing is hidden', () => {
		expect(run('map-click', 'search-pick', 'move', 'close')).toEqual(NOT_LOCATED);
	});
});
