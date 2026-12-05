/**
 * The snowflake the text pages draw: a simple six-armed crystal, white with a faint darker
 * edge so it also shows on the light page. drawSnowflake is the one drawing function; swap it
 * for the shared map snowflake (lib/snowflake.ts) once that exists.
 */

/** The faint edge under the white strokes. */
const EDGE = 'rgba(60, 86, 120, 0.7)';

/** Draws a snowflake of radius r centred on (cx, cy). */
export function drawSnowflake(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
	const w = Math.max(0.8, r * 0.14);
	const branches = r >= 5; // below that the branches blur into the arms
	g.lineCap = 'round';
	for (const [style, width] of [
		[EDGE, w + 1.2],
		['#ffffff', w]
	] as const) {
		g.strokeStyle = style;
		g.lineWidth = width;
		g.beginPath();
		for (let k = 0; k < 6; k++) {
			const a = (k * Math.PI) / 3;
			const ux = Math.cos(a);
			const uy = Math.sin(a);
			g.moveTo(cx, cy);
			g.lineTo(cx + ux * r, cy + uy * r);
			if (!branches) continue;
			// two side branches, pointing outwards at 45° from the arm, at 55% of its length
			const bx = cx + ux * r * 0.55;
			const by = cy + uy * r * 0.55;
			for (const side of [-1, 1]) {
				const b = a + side * (Math.PI / 4);
				g.moveTo(bx, by);
				g.lineTo(bx + Math.cos(b) * r * 0.32, by + Math.sin(b) * r * 0.32);
			}
		}
		g.stroke();
	}
}

/**
 * A pre-rendered snowflake of radius r at the given pixel density, with room for its edge.
 * Drawn once per size, then stamped with drawImage each frame.
 */
export function snowflakeSprite(r: number, dpr: number): HTMLCanvasElement {
	const pad = 2;
	const css = Math.ceil(2 * (r + pad));
	const c = document.createElement('canvas');
	c.width = c.height = Math.ceil(css * dpr);
	const g = c.getContext('2d');
	if (g) {
		g.scale(dpr, dpr);
		drawSnowflake(g, css / 2, css / 2, r);
	}
	return c;
}
