import { describe, expect, it } from 'vitest';
import { snowflakeSegments } from './snowflake';

type Seg = [number, number, number, number];
const rotate = ([x1, y1, x2, y2]: Seg, a: number): Seg => {
	const [c, s] = [Math.cos(a), Math.sin(a)];
	return [x1 * c - y1 * s, x1 * s + y1 * c, x2 * c - y2 * s, x2 * s + y2 * c];
};
const key = (s: Seg) => {
	// a segment regardless of direction, rounded
	const a = s
		.slice(0, 2)
		.map((v) => v.toFixed(3))
		.join();
	const b = s
		.slice(2)
		.map((v) => v.toFixed(3))
		.join();
	return [a, b].sort().join('|').replaceAll('-0.000', '0.000');
};

describe('snowflakeSegments: a six-armed crystal', () => {
	for (const r of [3, 6]) {
		const segs = snowflakeSegments(r);

		it(`has six arms from the centre to the radius (r ${r})`, () => {
			const arms = segs.filter(([x1, y1]) => x1 === 0 && y1 === 0);
			expect(arms).toHaveLength(6);
			for (const [, , x, y] of arms) expect(Math.hypot(x, y)).toBeCloseTo(r, 6);
		});

		it(`has side branches on every arm, in pairs (r ${r})`, () => {
			const arms = segs.filter(([x1, y1]) => x1 === 0 && y1 === 0);
			for (const [, , ax, ay] of arms) {
				// branches that start on this arm, between the centre and the tip
				const onArm = segs.filter(([x1, y1]) => {
					if (x1 === 0 && y1 === 0) return false;
					const t = (x1 * ax + y1 * ay) / (r * r);
					return t > 0 && t < 1 && Math.abs(x1 * ay - y1 * ax) < 1e-9;
				});
				expect(onArm.length).toBeGreaterThanOrEqual(2);
				expect(onArm.length % 2).toBe(0);
			}
		});

		it(`looks the same turned by 60° (r ${r})`, () => {
			const turned = segs.map((s) => key(rotate(s, Math.PI / 3)));
			expect(new Set(turned)).toEqual(new Set(segs.map(key)));
		});

		it(`stays within its radius (r ${r})`, () => {
			for (const [x1, y1, x2, y2] of segs) {
				expect(Math.hypot(x1, y1)).toBeLessThanOrEqual(r + 1e-9);
				expect(Math.hypot(x2, y2)).toBeLessThanOrEqual(r + 1e-9);
			}
		});
	}
});
