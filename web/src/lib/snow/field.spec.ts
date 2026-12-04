import { describe, expect, it } from 'vitest';
import { flakeCount, makeFlake, step, windAt, type Flake, type Pointer } from './field';

const still = (x: number, y: number): Pointer => ({ x, y, vx: 0, vy: 0 });

describe('snowflake count', () => {
	it('scales with the viewport and stays modest', () => {
		expect(flakeCount(412, 915)).toBe(30); // Pixel 7: the floor
		expect(flakeCount(1280, 720)).toBe(66);
		expect(flakeCount(1920, 1080)).toBe(120); // capped
		expect(flakeCount(3840, 2160)).toBe(120);
	});
});

describe('wind around the pointer', () => {
	it('does nothing beyond its radius or with no pointer', () => {
		const p: Pointer = { x: 100, y: 100, vx: 500, vy: 0 };
		expect(windAt(p, 100, 400)).toEqual({ ax: 0, ay: 0 });
		expect(windAt(null, 100, 100)).toEqual({ ax: 0, ay: 0 });
	});

	it('pushes nearby flakes away from a resting pointer', () => {
		const right = windAt(still(100, 100), 130, 100);
		expect(right.ax).toBeGreaterThan(0);
		expect(Math.abs(right.ay)).toBeLessThan(1e-9);
		const above = windAt(still(100, 100), 100, 70);
		expect(above.ay).toBeLessThan(0);
	});

	it('is stronger close to the pointer than near the edge of its reach', () => {
		const near = windAt(still(0, 0), 20, 0).ax;
		const far = windAt(still(0, 0), 100, 0).ax;
		expect(near).toBeGreaterThan(far);
		expect(far).toBeGreaterThan(0);
	});

	it('drags flakes along with a moving pointer', () => {
		// pointer moving right, flake right on its path just above: carried to the right
		const w = windAt({ x: 100, y: 100, vx: 800, vy: 0 }, 100, 95);
		expect(w.ax).toBeGreaterThan(0);
	});

	it('swirls: flakes on either side of a moving pointer turn opposite ways', () => {
		// pointer moving right; flakes above and below circulate in opposite directions
		const moving: Pointer = { x: 100, y: 100, vx: 800, vy: 0 };
		const above = windAt(moving, 100, 60);
		const below = windAt(moving, 100, 140);
		const restAbove = windAt(still(100, 100), 100, 60);
		const restBelow = windAt(still(100, 100), 100, 140);
		// the swirl adds a sideways component of opposite sign on each side beyond the drag
		const swirlAbove = above.ax - restAbove.ax;
		const swirlBelow = below.ax - restBelow.ax;
		expect(swirlAbove).not.toBeCloseTo(swirlBelow, 3);
	});
});

describe('a flake over time', () => {
	const flake = (over: Partial<Flake> = {}): Flake => ({
		x: 200,
		y: 100,
		vx: 0,
		vy: 30,
		r: 2,
		fall: 30,
		phase: 0,
		...over
	});

	it('falls when left alone', () => {
		const f = flake();
		step(f, 1, null, 800, 600, 0);
		expect(f.y).toBeGreaterThan(120);
		expect(f.y).toBeLessThan(140);
		expect(Math.abs(f.x - 200)).toBeLessThan(15); // gentle sway only
	});

	it('drifts back to falling after a gust', () => {
		const f = flake({ vx: 400, vy: -300 });
		for (let i = 0; i < 180; i++) step(f, 1 / 60, null, 10_000, 10_000, i / 60);
		expect(Math.abs(f.vx)).toBeLessThan(25);
		expect(f.vy).toBeGreaterThan(20);
		expect(f.vy).toBeLessThan(40);
	});

	it('re-enters at the top after leaving the bottom, and wraps sideways', () => {
		const f = flake({ y: 605 });
		step(f, 1 / 60, null, 800, 600, 0);
		expect(f.y).toBeLessThan(0);
		const g = flake({ x: 805, vx: 200, vy: 0 });
		step(g, 1 / 60, null, 800, 600, 0);
		expect(g.x).toBeLessThan(20);
	});

	it('is pushed by the pointer', () => {
		const pushed = flake({ x: 220, y: 100 });
		const calm = flake({ x: 220, y: 100 });
		for (let i = 0; i < 10; i++) {
			step(pushed, 1 / 60, still(200, 100), 800, 600, 0);
			step(calm, 1 / 60, null, 800, 600, 0);
		}
		expect(pushed.x).toBeGreaterThan(calm.x + 2);
	});
});

describe('new flakes', () => {
	it('start inside the viewport with a small size and a gentle fall', () => {
		let s = 1;
		const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 200; i++) {
			const f = makeFlake(800, 600, rand);
			expect(f.x).toBeGreaterThanOrEqual(0);
			expect(f.x).toBeLessThan(800);
			expect(f.y).toBeGreaterThanOrEqual(0);
			expect(f.y).toBeLessThan(600);
			expect(f.r).toBeGreaterThanOrEqual(1);
			expect(f.r).toBeLessThanOrEqual(3);
			expect(f.fall).toBeGreaterThanOrEqual(18);
			expect(f.fall).toBeLessThanOrEqual(55);
		}
	});
});
