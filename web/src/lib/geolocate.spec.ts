import { describe, expect, it } from 'vitest';
import { NOT_LOCATED, canLocate, locateErrorText, nextPrivacy, shareableView } from './geolocate';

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
	const home = { lat: 47.0712, lon: 8.6531 };
	const located = nextPrivacy(NOT_LOCATED, { kind: 'located', point: home });
	const view = (lat: number, lon: number, zoom = 8) => ({ lat, lon, zoom });

	it('hides the selected point until another selection or a close', () => {
		expect(located.hideAt).toBe(true);
		for (const kind of ['map-click', 'search-pick', 'close'] as const)
			expect(nextPrivacy(located, { kind })).toEqual({ point: home, hideAt: false });
	});

	it('leaves map= out while the centre is near the position, however the camera got there', () => {
		// the flight, a close, a zoom button, keys or the wheel: the centre stays on the position
		expect(shareableView(located, view(47.0712, 8.6531))).toBeUndefined();
		expect(shareableView(located, view(47.0712, 8.6531, 10))).toBeUndefined();
		expect(shareableView(located, view(47.0712, 8.6531, 1))).toBeUndefined();
		// a small drag (about 3 km) or a few km more
		expect(shareableView(located, view(47.0899, 8.6119))).toBeUndefined();
		expect(shareableView(located, view(47.25, 8.85))).toBeUndefined();
		// also after the panel was closed: the point stays known for the visit
		expect(
			shareableView(nextPrivacy(located, { kind: 'close' }), view(47.07, 8.65))
		).toBeUndefined();
	});

	it('writes a centre further away at one decimal only', () => {
		expect(shareableView(located, view(48.1374, 11.5755, 7.25))).toEqual(view(48.1, 11.6, 7.3));
		expect(shareableView(located, view(47.6, 8.6531))).toEqual(view(47.6, 8.7));
	});

	it('works across the date line', () => {
		const p = nextPrivacy(NOT_LOCATED, { kind: 'located', point: { lat: 65, lon: 179.95 } });
		expect(shareableView(p, view(65, -179.95))).toBeUndefined();
	});

	it('without a locate the view is shared as it is', () => {
		const v = view(47.0712, 8.6531);
		expect(shareableView(NOT_LOCATED, v)).toBe(v);
		expect(nextPrivacy(NOT_LOCATED, { kind: 'close' })).toEqual(NOT_LOCATED);
	});
});
