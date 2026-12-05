/**
 * Where the snow goes on a text page: in the free space left and right of the text column,
 * where it can be big and clearly visible, and only faintly over the text itself.
 * Pure geometry in CSS pixels; the component measures the column.
 */

/** The text column's horizontal extent, or null when the page has none. */
export type Column = { left: number; right: number } | null;

/** Opacity factor of a flake over the text. At 15% muted text keeps 4.5:1 over a white flake. */
export const FAINT = 0.15;
/** A side narrower than this is not a margin. */
const MIN_MARGIN = 40;
/** Over this distance outside the column, flakes fade from full to faint. */
const FADE = 40;

/** The margins as [from, to] x ranges. */
export function margins(width: number, column: Column): [number, number][] {
	if (!column) return [[0, width]];
	const out: [number, number][] = [];
	if (column.left >= MIN_MARGIN) out.push([0, column.left]);
	if (width - column.right >= MIN_MARGIN) out.push([column.right, width]);
	return out;
}

/** Opacity factor (FAINT to 1) of a flake centred at x, reaching r px to each side. */
export function visibility(x: number, width: number, column: Column, r = 0): number {
	if (!column) return 1;
	if (margins(width, column).length === 0) return FAINT;
	// distance from the column to the flake's nearest edge; <= 0 once it reaches over the text
	const outside = Math.max(column.left - (x + r), x - r - column.right);
	if (outside <= 0) return FAINT;
	if (outside >= FADE) return 1;
	return FAINT + (1 - FAINT) * (outside / FADE);
}

/** How many flakes, and how big (radius range, px). */
export function flakePlan(
	width: number,
	height: number,
	column: Column
): { count: number; minR: number; maxR: number } {
	const free = margins(width, column).reduce((sum, [a, b]) => sum + (b - a), 0);
	// a phone: the text fills the screen, and faint flakes over it would cost battery for
	// next to nothing to see
	if (free === 0) return { count: 0, minR: 2, maxR: 3.5 };
	return {
		count: Math.min(60, Math.max(8, Math.round((free * height) / 9_000))),
		minR: 3.5,
		maxR: 9
	};
}

/** A random x for a new flake: in a margin (picked by width) when there is one. */
export function spawnX(width: number, column: Column, rand: () => number = Math.random): number {
	const m = margins(width, column);
	if (m.length === 0) return rand() * width;
	const total = m.reduce((sum, [a, b]) => sum + (b - a), 0);
	let at = rand() * total;
	for (const [a, b] of m) {
		if (at < b - a) return a + at;
		at -= b - a;
	}
	return m[m.length - 1][1] - 1;
}
