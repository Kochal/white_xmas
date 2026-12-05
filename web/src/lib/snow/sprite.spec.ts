import { describe, expect, it } from 'vitest';
import { drawSnowflake } from './sprite';

/** A 2D context that records the line segments drawn, and the stroke styles used. */
function recorder() {
	const segments: [number, number, number, number][] = [];
	const styles: string[] = [];
	let at: [number, number] = [0, 0];
	const g = {
		lineWidth: 1,
		lineCap: 'butt',
		strokeStyle: '',
		beginPath() {},
		moveTo(x: number, y: number) {
			at = [x, y];
		},
		lineTo(x: number, y: number) {
			segments.push([at[0], at[1], x, y]);
			at = [x, y];
		},
		stroke() {
			styles.push(String(g.strokeStyle));
		}
	};
	return { g: g as unknown as CanvasRenderingContext2D, segments, styles };
}

describe('a snowflake', () => {
	it('has six arms of equal length, 60° apart, within its radius', () => {
		const { g, segments } = recorder();
		drawSnowflake(g, 20, 20, 8);
		const arms = segments.filter(([x0, y0]) => x0 === 20 && y0 === 20);
		expect(arms).toHaveLength(6 * 2); // drawn twice: the edge, then the white on top
		const angles = arms
			.slice(0, 6)
			.map(([, , x, y]) => Math.atan2(y - 20, x - 20))
			.sort((a, b) => a - b);
		for (let i = 1; i < 6; i++) expect(angles[i] - angles[i - 1]).toBeCloseTo(Math.PI / 3, 6);
		for (const [, , x, y] of arms) expect(Math.hypot(x - 20, y - 20)).toBeCloseTo(8, 6);
		for (const [x0, y0, x1, y1] of segments) {
			expect(Math.hypot(x0 - 20, y0 - 20)).toBeLessThanOrEqual(8 + 1e-9);
			expect(Math.hypot(x1 - 20, y1 - 20)).toBeLessThanOrEqual(8 + 1e-9);
		}
	});

	it('has side branches when big enough to show them, and none when tiny', () => {
		const big = recorder();
		drawSnowflake(big.g, 0, 0, 8);
		const tiny = recorder();
		drawSnowflake(tiny.g, 0, 0, 2);
		expect(big.segments.length).toBeGreaterThan(tiny.segments.length);
		expect(tiny.segments).toHaveLength(12); // six arms, twice
	});

	it('is white with a faint darker edge, so it shows on the light page', () => {
		const { g, styles } = recorder();
		drawSnowflake(g, 0, 0, 6);
		expect(styles).toHaveLength(2);
		expect(styles[1]).toBe('#ffffff');
		expect(styles[0]).toMatch(/^rgba\(/);
	});
});
