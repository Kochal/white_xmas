<!--
	D-14, D-18: snowflakes fall behind the text pages, in the margins beside the text column, where
	they are big and clearly visible; over the text only faintly (phones, without margins, get a few
	small faint ones). Moving the pointer (or dragging a finger) pushes and swirls nearby flakes;
	they then settle back to falling. Not shown at all with
	prefers-reduced-motion or when "Snow animation" is switched off on the map; paused while the
	tab is hidden. Decorative: aria-hidden, no events.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { makeFlake, step, type Flake, type Pointer } from '#lib/snow/field.ts';
	import { flakePlan, spawnX, visibility, type Column } from '#lib/snow/margins.ts';
	import {
		snowflakeSprite,
		SNOWFLAKE_TURNS,
		type SnowflakeSprite,
		type SnowflakeTone
	} from '#lib/snowflake.ts';
	import { SNOW_STORAGE_KEY, snowAnimationOn } from '#lib/snow/preference.ts';

	/** The pointer stops stirring the snow this long after it last moved, ms. */
	const IDLE_MS = 250;
	/** On touch screens (phones, tablets) the snow is drawn at most 30 times a second, to save battery. */
	const COARSE_FRAME_MS = 1000 / 30;
	/** Sizes of the shared snowflake pre-rendered per page layout, smallest to biggest. */
	const SPRITES = 5;
	/** Opacity of a flake in a margin. */
	const OPACITY = 0.95;
	const SIXTH = Math.PI / 3;

	/** Re-measures the text column; set while the snow runs (a new page has a new column). */
	let relayout: (() => void) | null = null;
	afterNavigate(() => relayout?.());

	let enabled = $state(false);
	let canvas: HTMLCanvasElement | undefined = $state();

	onMount(() => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)');
		const storage = () => {
			try {
				return localStorage; // reading it can throw where site data is blocked
			} catch {
				return undefined;
			}
		};
		const sync = () => (enabled = !reduce.matches && snowAnimationOn(storage()));
		// the switch flipped on the map in another tab
		const onStorage = (e: StorageEvent) => {
			if (e.key === SNOW_STORAGE_KEY || e.key === null) sync();
		};
		sync();
		reduce.addEventListener('change', sync);
		addEventListener('storage', onStorage);
		return () => {
			reduce.removeEventListener('change', sync);
			removeEventListener('storage', onStorage);
		};
	});

	$effect(() => {
		if (!enabled || !canvas) return;
		const el = canvas;
		const ctx = el.getContext('2d');
		if (!ctx) return;

		let width = 0;
		let height = 0;
		let dpr = 1;
		let column: Column = null;
		let flakes: Flake[] = [];
		let sprites: SnowflakeSprite[] = [];
		let radii: number[] = [];
		let pointer: Pointer | null = null;
		let lastMove = 0;
		let frame = 0;
		let last = 0;

		const coarse = matchMedia('(pointer: coarse)');
		const darkScheme = matchMedia('(prefers-color-scheme: dark)');
		// white flakes vanish on the light page: they are drawn blue-grey there (app.css themes)
		const tone = (): SnowflakeTone =>
			darkScheme.matches && document.documentElement.dataset.theme !== 'light' ? 'dark' : 'light';
		const measureColumn = (): Column => {
			const prose = document.querySelector('main .prose');
			if (!prose) return null;
			const r = prose.getBoundingClientRect();
			return { left: r.left, right: r.right };
		};
		const layout = () => {
			width = el.clientWidth;
			height = el.clientHeight;
			// touch screens: one backing pixel per CSS pixel (with 30 fps) to save battery
			dpr = coarse.matches ? 1 : Math.min(devicePixelRatio || 1, 2);
			el.width = Math.round(width * dpr);
			el.height = Math.round(height * dpr);
			column = measureColumn();
			const plan = flakePlan(width, height, column);
			radii = Array.from(
				{ length: SPRITES },
				(_, i) => plan.minR + ((plan.maxR - plan.minR) * i) / (SPRITES - 1)
			);
			sprites = radii.map((r) => snowflakeSprite(r, dpr, tone()));
			flakes = Array.from({ length: plan.count }, () =>
				makeFlake(width, height, Math.random, {
					minR: plan.minR,
					maxR: plan.maxR,
					x: spawnX(width, column)
				})
			);
		};
		const spriteFor = (r: number) => {
			let best = 0;
			for (let i = 1; i < radii.length; i++)
				if (Math.abs(radii[i] - r) < Math.abs(radii[best] - r)) best = i;
			return sprites[best];
		};
		const move = (x: number, y: number, t: number) => {
			const dt = (t - lastMove) / 1000;
			if (pointer && dt > 0 && dt < IDLE_MS / 1000) {
				// smoothed pointer velocity, px/s
				const k = Math.min(1, dt / 0.05);
				pointer.vx += ((x - pointer.x) / dt - pointer.vx) * k;
				pointer.vy += ((y - pointer.y) / dt - pointer.vy) * k;
				pointer.x = x;
				pointer.y = y;
			} else {
				pointer = { x, y, vx: 0, vy: 0 };
			}
			lastMove = t;
		};
		const onPointer = (e: PointerEvent) => move(e.clientX, e.clientY, e.timeStamp);
		// a finger dragging the page scrolls it, which ends pointer events: follow the touch too
		const onTouch = (e: TouchEvent) => {
			const t = e.touches[0];
			if (t) move(t.clientX, t.clientY, e.timeStamp);
		};

		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			// 30 fps on touch screens; the 4 ms slack keeps a 60 Hz display at every other frame
			if (last && coarse.matches && now - last < COARSE_FRAME_MS - 4) return;
			const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
			last = now;
			if (pointer && now - lastMove > IDLE_MS) pointer = null;
			const t = now / 1000;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, el.width, el.height);
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			for (const f of flakes) {
				if (step(f, dt, pointer, width, height, t)) f.x = spawnX(width, column);
				// full in a margin, faint (at most 15%) over the text, so reading is never disturbed
				const { turns, size } = spriteFor(f.r);
				ctx.globalAlpha = OPACITY * visibility(f.x, width, column, size / 2);
				// the shared flake comes pre-rendered in turns over 0-60° (six arms repeat after that)
				const sixth = ((f.angle % SIXTH) + SIXTH) % SIXTH;
				const turn = turns[Math.floor((sixth / SIXTH) * SNOWFLAKE_TURNS) % SNOWFLAKE_TURNS];
				ctx.drawImage(turn, f.x - size / 2, f.y - size / 2, size, size);
			}
		};
		const start = () => {
			if (frame || document.hidden || flakes.length === 0) return; // nothing to draw: no loop
			last = 0;
			frame = requestAnimationFrame(draw);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			frame = 0;
		};
		const onVisibility = () => (document.hidden ? stop() : start());

		// (re)measure the page, then run the loop only if it has flakes
		const refresh = () => {
			layout();
			stop();
			start();
		};
		refresh();
		relayout = refresh;
		addEventListener('resize', refresh);
		darkScheme.addEventListener('change', refresh);
		addEventListener('pointermove', onPointer, { passive: true });
		addEventListener('touchmove', onTouch, { passive: true });
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			stop();
			relayout = null;
			removeEventListener('resize', refresh);
			darkScheme.removeEventListener('change', refresh);
			removeEventListener('pointermove', onPointer);
			removeEventListener('touchmove', onTouch);
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});
</script>

{#if enabled}
	<canvas bind:this={canvas} class="snowfall" data-testid="snowfall" aria-hidden="true"></canvas>
{/if}

<style>
	.snowfall {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		z-index: -1; /* behind the page content, above the page background (on html) */
		pointer-events: none;
	}
</style>
