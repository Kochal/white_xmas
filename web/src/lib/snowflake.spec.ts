import { describe, expect, it } from 'vitest';
import { snowflakeSegments, snowflakeStroke } from './snowflake';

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

/** WCAG contrast ratio of two #rrggbb colours. */
const contrast = (a: string, b: string) => {
	const lum = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => {
			const c = parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
	return (x + 0.05) / (y + 0.05);
};

describe('snowflakeStroke: fine arms', () => {
	it('draws the map flakes (radius 3.2–5.4) with a white line well under a pixel', () => {
		for (const r of [3.2, 4.2, 5.4]) {
			const s = snowflakeStroke(r);
			expect(s.line).toBe('#ffffff');
			expect(s.lineWidth).toBeGreaterThanOrEqual(0.6);
			expect(s.lineWidth).toBeLessThanOrEqual(0.8);
		}
	});

	it('keeps the bigger margin flakes (radius up to 9) thin too', () => {
		expect(snowflakeStroke(9, 'dark').lineWidth).toBeLessThanOrEqual(1.1);
		expect(snowflakeStroke(9, 'light').lineWidth).toBeLessThanOrEqual(1.1);
	});

	it('gives each line only a narrow rim, half a pixel or less either side', () => {
		for (const r of [3.2, 5.4, 9]) {
			for (const tone of ['map', 'light', 'dark'] as const) {
				const s = snowflakeStroke(r, tone);
				expect(s.rimWidth - s.lineWidth).toBeLessThanOrEqual(1);
				expect(s.rimWidth).toBeLessThan(2);
			}
		}
	});

	it('stands out on the light page with a pale blue-grey body, white on the dark page', () => {
		const light = snowflakeStroke(7, 'light');
		expect(light.line).not.toBe('#ffffff');
		expect(contrast(light.line, '#f6f8fb')).toBeGreaterThanOrEqual(1.8);
		expect(snowflakeStroke(7, 'dark').line).toBe('#ffffff');
	});
});
