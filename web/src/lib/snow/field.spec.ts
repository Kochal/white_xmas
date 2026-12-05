import { describe, expect, it } from 'vitest';
import { makeFlake, step, windAt, type Flake, type Pointer } from './field';

const still = (x: number, y: number): Pointer => ({ x, y, vx: 0, vy: 0 });

describe('wind around the pointer', () => {
	it('does nothing beyond its radius or with no pointer', () => {
		const p: Pointer = { x: 100, y: 100, vx: 500, vy: 0 };
		expect(windAt(p, 100, 400)).toEqual({ ax: 0, ay: 0 });
		expect(windAt(null, 100, 100)).toEqual({ ax: 0, ay: 0 });
	});

	it('reaches 150 px, now that the flakes are bigger', () => {
		const moving: Pointer = { x: 100, y: 100, vx: 800, vy: 0 };
		expect(windAt(moving, 240, 100).ax).toBeGreaterThan(0);
		expect(windAt(moving, 251, 100)).toEqual({ ax: 0, ay: 0 });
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

	it('swirls: flakes ahead of and behind a moving pointer turn opposite ways', () => {
		// pointer moving right. Ahead of it and behind it, the push and the drag are purely
		// sideways, so any vertical push is the swirl: one way ahead, the other way behind.
		const moving: Pointer = { x: 100, y: 100, vx: 800, vy: 0 };
		const ahead = windAt(moving, 140, 100);
		const behind = windAt(moving, 60, 100);
		expect(ahead.ay).toBeGreaterThan(0);
		expect(behind.ay).toBeLessThan(0);
		// a resting pointer does not swirl
		expect(windAt(still(100, 100), 140, 100).ay).toBeCloseTo(0, 9);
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
		angle: 0,
		spin: 0.3,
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
		expect(step(f, 1 / 60, null, 800, 600, 0)).toBe(true); // tells the caller it re-entered
		expect(f.y).toBeLessThan(0);
		expect(step(flake(), 1 / 60, null, 800, 600, 0)).toBe(false);
		const g = flake({ x: 805, vx: 200, vy: 0 });
		step(g, 1 / 60, null, 800, 600, 0);
		expect(g.x).toBeLessThan(20);
	});

	it('turns slowly while falling, and faster when blown sideways', () => {
		const calm = flake();
		step(calm, 1, null, 800, 600, 0);
		expect(calm.angle).toBeCloseTo(0.3, 1);
		const blown = flake({ vx: 300 });
		step(blown, 1 / 60, null, 800, 600, 0);
		expect(blown.angle).toBeGreaterThan(0.3 / 60);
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

	it('take a size range and a starting x', () => {
		let s = 3;
		const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 200; i++) {
			const f = makeFlake(800, 600, rand, { minR: 3.5, maxR: 9, x: 50 });
			expect(f.x).toBe(50);
			expect(f.r).toBeGreaterThanOrEqual(3.5);
			expect(f.r).toBeLessThanOrEqual(9);
			expect(f.fall).toBeLessThanOrEqual(60);
			expect(Math.abs(f.spin)).toBeLessThanOrEqual(0.6);
		}
	});
});
