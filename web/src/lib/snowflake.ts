/**
 * A tiny six-armed snowflake: three crossing lines with small side branches, fine white lines with
 * a narrow, faint blue-grey rim so it reads on pale colours too (on the light text pages the line
 * itself is blue-grey, as white disappears there). Shared by the falling snow on the map
 * (map/snowfall.ts) and the snow in the margins of the text pages (components/Snowfall.svelte).
 *
 * Flakes are pre-rendered: a few turns of each size, so a frame only copies images. A six-armed
 * flake looks the same after 60°, so the turns cover 0–60° and repeat.
 */

/** Line segments [x1, y1, x2, y2] of a flake of radius r around (0, 0), arm 0 pointing up. */
export function snowflakeSegments(r: number): [number, number, number, number][] {
	const segs: [number, number, number, number][] = [];
	// one pair of side branches on small flakes, two on larger ones
	const branches = r >= 5 ? [0.42, 0.7] : [0.55];
	for (let k = 0; k < 6; k++) {
		const a = (k * Math.PI) / 3;
		const [dx, dy] = [Math.sin(a), -Math.cos(a)];
		segs.push([0, 0, dx * r, dy * r]);
		for (const at of branches) {
			const [bx, by] = [dx * r * at, dy * r * at];
			// side branches at ±60° from the arm, as long as fits in the radius
			const len = Math.min(r * 0.36, r * (1 - at));
			for (const side of [-1, 1]) {
				const b = a + (side * Math.PI) / 3;
				segs.push([bx, by, bx + Math.sin(b) * len, by - Math.cos(b) * len]);
			}
		}
	}
	return segs;
}

/** Turns pre-rendered per size, over 0–60°. */
export const SNOWFLAKE_TURNS = 10;

/**
 * Where a flake is drawn: `map` over the snow map, `light` / `dark` over the text pages in that
 * theme.
 */
export type SnowflakeTone = 'map' | 'light' | 'dark';

/** How the arms are stroked: a line over a slightly wider rim, widths in CSS px. */
export interface SnowflakeStroke {
	line: string;
	lineWidth: number;
	rim: string;
	rimWidth: number;
}

/** Fine arms: under a pixel wide on the map flakes, about one on the biggest margin flakes. */
export function snowflakeStroke(r: number, tone: SnowflakeTone = 'map'): SnowflakeStroke {
	const lineWidth = Math.min(1, Math.max(0.6, 0.5 + 0.055 * r));
	if (tone === 'light')
		// white vanishes on the pale page: a single blue-grey line (the snow edge colour), no rim
		return { line: '#8ea6c4', lineWidth, rim: 'rgba(0,0,0,0)', rimWidth: lineWidth };
	// a narrow rim, firm enough to hold the white line on pale yellow and the light basemap
	return { line: '#ffffff', lineWidth, rim: 'rgba(55,80,115,0.55)', rimWidth: lineWidth + 0.7 };
}

export interface SnowflakeSprite {
	/** one image per turn, SNOWFLAKE_TURNS of them, each `size` CSS px square */
	turns: HTMLCanvasElement[];
	size: number;
}

/**
 * Pre-rendered turns of a flake of radius r (CSS px), drawn for a canvas at `scale` device
 * pixels per CSS px, in the given tone. Draw them at `size` × `size` CSS px.
 */
export function snowflakeSprite(
	r: number,
	scale = 1,
	tone: SnowflakeTone = 'map'
): SnowflakeSprite {
	const stroke = snowflakeStroke(r, tone);
	const size = Math.ceil(r * 2 + 4);
	const px = Math.ceil(size * scale);
	const segs = snowflakeSegments(r);
	const turns: HTMLCanvasElement[] = [];
	for (let t = 0; t < SNOWFLAKE_TURNS; t++) {
		const c = document.createElement('canvas');
		c.width = c.height = px;
		const g = c.getContext('2d')!;
		g.scale(px / size, px / size);
		g.translate(size / 2, size / 2);
		g.rotate((t / SNOWFLAKE_TURNS) * (Math.PI / 3));
		g.lineCap = 'round';
		const path = new Path2D();
		for (const [x1, y1, x2, y2] of segs) {
			path.moveTo(x1, y1);
			path.lineTo(x2, y2);
		}
		// a narrow soft rim under fine lines
		g.strokeStyle = stroke.rim;
		g.lineWidth = stroke.rimWidth;
		g.stroke(path);
		g.strokeStyle = stroke.line;
		g.lineWidth = stroke.lineWidth;
		g.stroke(path);
		turns.push(c);
	}
	return { turns, size };
}
