/**
 * A tiny six-armed snowflake: three crossing lines with small side branches, white with a faint
 * blue-grey rim so it reads on pale colours too. Shared by the falling snow on the map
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

export interface SnowflakeSprite {
	/** one image per turn, SNOWFLAKE_TURNS of them, each `size` CSS px square */
	turns: HTMLCanvasElement[];
	size: number;
}

/**
 * Pre-rendered turns of a flake of radius r (CSS px), drawn for a canvas at `scale` device
 * pixels per CSS px. Draw them at `size` × `size` CSS px.
 */
export function snowflakeSprite(r: number, scale = 1): SnowflakeSprite {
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
		// a soft rim under white lines
		g.strokeStyle = 'rgba(55,80,115,0.45)';
		g.lineWidth = 2.4;
		g.stroke(path);
		g.strokeStyle = '#fff';
		g.lineWidth = r >= 5 ? 1.3 : 1.1;
		g.stroke(path);
		turns.push(c);
	}
	return { turns, size };
}
