import { describe, expect, it } from 'vitest';
import { canLocate, locateErrorText } from './geolocate';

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
