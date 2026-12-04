/**
 * Falling snowflakes behind the text pages, and a soft wind field around the pointer.
 * Pure maths (no DOM), so the component only draws. Units: CSS pixels and seconds.
 */

export interface Flake {
	x: number;
	y: number;
	vx: number;
	vy: number;
	/** radius, px */
	r: number;
	/** the speed it settles back to when nothing pushes it, px/s */
	fall: number;
	/** offset of its sideways sway */
	phase: number;
}

/** Where the pointer is and how fast it moves (px/s). */
export interface Pointer {
	x: number;
	y: number;
	vx: number;
	vy: number;
}

/** How far the pointer's wind reaches, px. */
export const REACH = 120;
/** Outward push at the pointer, px/s². */
const PUSH = 900;
/** How strongly flakes are carried along with the pointer's motion, 1/s. */
const DRAG = 4;
/** Sideways (circling) push per unit of pointer speed, 1/s. */
const SWIRL = 3;
/** How quickly a flake settles back to falling, s. */
const SETTLE = 0.6;
/** Sideways sway while falling, px/s. */
const SWAY = 10;

/** One flake per ~14 000 px² of viewport, at least 30 and at most 120. */
export function flakeCount(width: number, height: number): number {
	return Math.min(120, Math.max(30, Math.round((width * height) / 14_000)));
}

export function makeFlake(width: number, height: number, rand: () => number = Math.random): Flake {
	const r = 1 + rand() * rand() * 2; // mostly small
	const fall = 18 + ((r - 1) / 2) * 25 + rand() * 12; // bigger falls a little faster
	return { x: rand() * width, y: rand() * height, vx: 0, vy: fall, r, fall, phase: rand() * 6.283 };
}

/**
 * Acceleration the pointer's wind gives a flake at (x, y): pushed outward, carried along with
 * the pointer's motion, and turned around it (a swirl that grows with the pointer's speed).
 * All three fade to nothing at REACH.
 */
export function windAt(p: Pointer | null, x: number, y: number): { ax: number; ay: number } {
	if (!p) return { ax: 0, ay: 0 };
	const dx = x - p.x;
	const dy = y - p.y;
	const d = Math.hypot(dx, dy);
	if (d >= REACH) return { ax: 0, ay: 0 };
	const fade = (1 - d / REACH) ** 2;
	const ux = d > 0 ? dx / d : 0;
	const uy = d > 0 ? dy / d : 0;
	const speed = Math.hypot(p.vx, p.vy);
	const swirl = SWIRL * speed * fade;
	return {
		ax: fade * (PUSH * ux + DRAG * p.vx) - swirl * uy,
		ay: fade * (PUSH * uy + DRAG * p.vy) + swirl * ux
	};
}

/**
 * Moves a flake on by dt seconds at time t: wind, then a smooth return to its own fall with a
 * gentle sway. Leaving the bottom brings it back at the top; the sides wrap.
 */
export function step(
	f: Flake,
	dt: number,
	p: Pointer | null,
	width: number,
	height: number,
	t: number
): void {
	const w = windAt(p, f.x, f.y);
	f.vx += w.ax * dt;
	f.vy += w.ay * dt;
	const settle = 1 - Math.exp(-dt / SETTLE);
	f.vx += (SWAY * Math.sin(t * 0.7 + f.phase) - f.vx) * settle;
	f.vy += (f.fall - f.vy) * settle;
	f.x += f.vx * dt;
	f.y += f.vy * dt;
	if (f.y > height + f.r) f.y = -f.r;
	else if (f.y < -f.r - REACH) f.y = height + f.r; // blown far up: come back from below
	if (f.x > width + f.r) f.x -= width + 2 * f.r;
	else if (f.x < -f.r) f.x += width + 2 * f.r;
}
