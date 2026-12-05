/**
 * Snow falling on the map: how many flakes fall where. The map tiles are pre-coloured, so
 * the chance at a pixel is read back from its colour through the layer's colour map.
 *
 * - Layers in % (probability, future probability, forecast) drive the snow directly.
 * - Change and trend layers have no chance of their own: they snow like the matching chance
 *   layer (the later normal of a change, the trend's window, the future chance at the same
 *   warming level), and not at all when the data has none.
 * - Transparent pixels (sea, missing data), glacier greys and colours off the colour map
 *   get no snow.
 */
import type { Colormap, Layer, Manifest } from '#lib/data/manifest.ts';
import { resolveLayer } from './layers.ts';

/** Flakes fall only from this zoom in (about one country on screen): over a continent they
 *  are too small to read and cost the most to draw. */
export const MIN_SNOW_ZOOM = 5;

/** Whether flakes fall at this map zoom. */
export const snowAtZoom = (zoom: number) => zoom >= MIN_SNOW_ZOOM;

/** Below this chance (in %) no flakes fall: "almost never" should look bare. */
export const MIN_CHANCE = 5;
/** Pixels less opaque than this are mostly sea or missing data (coasts at low zooms). */
const MIN_ALPHA = 128;
/** Largest squared RGB distance from the colour ramp still read as a value. */
const MAX_DIST2 = 3 * 12 * 12;
/** Glacier fill and hatch lines (export/colors.py GLACIER_FILL, GLACIER_LINE, HATCH_LINE). */
const GREYS = [224, 150, 90];

/** The layer whose chance drives the snow for the layer shown, or null for none. */
export function snowLayer(m: Manifest, layer: Layer | null): Layer | null {
	if (!layer) return null;
	if (m.colormaps[layer.colormap]?.unit === '%' || layer.colormap === 'probability') return layer;
	// the chance view the tabs would show for the same rule, threshold and period
	const chance = (kind: 'probability' | 'projection', period: string) =>
		resolveLayer(m, { definition: layer.definition, threshold: layer.threshold, kind, period });
	switch (layer.kind) {
		case 'change':
			return chance('probability', layer.to);
		case 'trend':
			return chance('probability', layer.window);
		case 'projection_change':
			return chance('projection', String(layer.warming_level));
		default:
			return null;
	}
}

function hexRgb(h: string): [number, number, number] {
	const n = parseInt(h.replace('#', ''), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * A function from a tile pixel (RGBA) to flake density, 0–1 (the chance / 100). Colour maps
 * not in % give 0 everywhere.
 */
export function densityDecoder(
	cm: Colormap
): (r: number, g: number, b: number, a: number) => number {
	if (cm.unit !== '%' || cm.stops.length < 2) return () => 0;
	const [lo, hi] = cm.domain;
	// the ramp sampled every 0.25 % of the domain, interpolated linearly in sRGB like the tiles
	const xs = cm.stops.map((s) => s[0]);
	const cs = cm.stops.map((s) => hexRgb(s[1]));
	const N = 400;
	const ramp = new Float32Array((N + 1) * 4);
	for (let k = 0; k <= N; k++) {
		const v = lo + ((hi - lo) * k) / N;
		let i = 0;
		while (i < xs.length - 2 && v > xs[i + 1]) i++;
		const t = Math.min(1, Math.max(0, (v - xs[i]) / (xs[i + 1] - xs[i] || 1)));
		for (let c = 0; c < 3; c++) ramp[k * 4 + c] = cs[i][c] + (cs[i + 1][c] - cs[i][c]) * t;
		ramp[k * 4 + 3] = v;
	}
	const cache = new Map<number, number>();
	return (r, g, b, a) => {
		if (a < MIN_ALPHA) return 0;
		const key = (r << 16) | (g << 8) | b;
		const hit = cache.get(key);
		if (hit !== undefined) return hit;
		let d = 0;
		if (!(r === g && g === b && GREYS.some((x) => Math.abs(x - r) <= 3))) {
			let best = Infinity;
			let value = 0;
			for (let k = 0; k < ramp.length; k += 4) {
				const dr = ramp[k] - r;
				const dg = ramp[k + 1] - g;
				const db = ramp[k + 2] - b;
				const dist = dr * dr + dg * dg + db * db;
				if (dist < best) {
					best = dist;
					value = ramp[k + 3];
				}
			}
			const pct = ((value - lo) / (hi - lo)) * 100;
			d = best <= MAX_DIST2 && pct >= MIN_CHANCE ? Math.min(1, pct / 100) : 0;
		}
		if (cache.size < 50_000) cache.set(key, d);
		return d;
	};
}

/** localStorage key of the "Snow animation" switch: 'off' when switched off. */
export const SNOW_STORAGE_KEY = 'wx-snow-animation';
