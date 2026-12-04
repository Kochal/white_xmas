import { describe, expect, it } from 'vitest';
import { SNOW_STORAGE_KEY, snowAnimationOn } from './preference';

const storage = (items: Record<string, string>) => ({
	getItem: (k: string) => (k in items ? items[k] : null)
});

describe('the Snow animation switch', () => {
	it('shares its key with the map switch', () => {
		expect(SNOW_STORAGE_KEY).toBe('wx-snow-animation');
	});

	it('is on unless it was switched off', () => {
		expect(snowAnimationOn(storage({}))).toBe(true);
		expect(snowAnimationOn(storage({ 'wx-snow-animation': 'off' }))).toBe(false);
		expect(snowAnimationOn(storage({ 'wx-snow-animation': 'on' }))).toBe(true);
	});

	it('is on when storage is unavailable', () => {
		const blocked = {
			getItem: () => {
				throw new Error('SecurityError');
			}
		};
		expect(snowAnimationOn(blocked)).toBe(true);
		expect(snowAnimationOn(undefined)).toBe(true);
	});
});
