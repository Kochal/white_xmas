import { describe, expect, it } from 'vitest';
import { FAINT, flakePlan, margins, spawnX, visibility } from './margins';

// a 1280 px wide window with a 640 px text column in the middle: 320 px margins
const wide = { width: 1280, column: { left: 320, right: 960 } };
// a phone: the column fills the screen but for 16 px padding
const phone = { width: 412, column: { left: 0, right: 412 } };

describe('the margins around the text column', () => {
	it('are the free space left and right of the column', () => {
		expect(margins(wide.width, wide.column)).toEqual([
			[0, 320],
			[960, 1280]
		]);
	});

	it('leave out a side too narrow to hold a flake', () => {
		expect(margins(phone.width, phone.column)).toEqual([]);
		expect(margins(1000, { left: 30, right: 800 })).toEqual([[800, 1000]]);
	});

	it('are the whole window when there is no text column', () => {
		expect(margins(800, null)).toEqual([[0, 800]]);
	});
});

describe('how visible a flake is', () => {
	it('is fully visible in a margin and faint over the text', () => {
		expect(visibility(100, wide.width, wide.column)).toBe(1);
		expect(visibility(1200, wide.width, wide.column)).toBe(1);
		expect(visibility(640, wide.width, wide.column)).toBe(FAINT);
	});

	it('fades between the two near the column edge, never showing a hard cut', () => {
		const v = [280, 300, 310, 320].map((x) => visibility(x, wide.width, wide.column));
		for (let i = 1; i < v.length; i++) expect(v[i]).toBeLessThanOrEqual(v[i - 1]);
		expect(v[0]).toBe(1);
		expect(v[3]).toBe(FAINT);
		expect(v[2]).toBeGreaterThan(FAINT);
		expect(v[2]).toBeLessThan(1);
	});

	it('is faint as soon as any part of the flake reaches over the text', () => {
		// centre 5 px left of the column, arms 11 px long: they reach over the text
		expect(visibility(315, wide.width, wide.column, 11)).toBe(FAINT);
		expect(visibility(966, wide.width, wide.column, 11)).toBe(FAINT);
		expect(visibility(260, wide.width, wide.column, 11)).toBe(1);
	});

	it('is faint everywhere on a screen without margins', () => {
		expect(visibility(20, phone.width, phone.column)).toBe(FAINT);
		expect(visibility(206, phone.width, phone.column)).toBe(FAINT);
	});

	it('keeps text readable: faint is at most 15% opaque', () => {
		expect(FAINT).toBeLessThanOrEqual(0.15);
	});
});

describe('the flakes for a page', () => {
	it('are bigger and more numerous with wide margins', () => {
		const p = flakePlan(1280, 800, wide.column);
		expect(p.count).toBeGreaterThanOrEqual(30);
		expect(p.count).toBeLessThanOrEqual(60);
		expect(p.minR).toBeGreaterThanOrEqual(3);
		expect(p.maxR).toBeGreaterThanOrEqual(8);
	});

	it('are none on a phone, where the text fills the screen', () => {
		expect(flakePlan(412, 915, phone.column).count).toBe(0);
	});

	it('start in a margin when there is one', () => {
		let s = 7;
		const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
		const xs = Array.from({ length: 400 }, () => spawnX(wide.width, wide.column, rand));
		expect(xs.every((x) => x < 320 || x >= 960)).toBe(true);
		expect(xs.some((x) => x < 320)).toBe(true);
		expect(xs.some((x) => x >= 960)).toBe(true);
	});
});
