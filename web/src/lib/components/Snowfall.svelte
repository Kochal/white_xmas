<!--
	D-14: small snowflakes fall behind the text pages. Moving the pointer (or dragging a finger)
	pushes and swirls nearby flakes; they then settle back to falling. Not shown at all with
	prefers-reduced-motion or when "Snow animation" is switched off on the map; paused while the
	tab is hidden. Decorative: aria-hidden, no events.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { flakeCount, makeFlake, step, type Flake, type Pointer } from '#lib/snow/field.ts';
	import { SNOW_STORAGE_KEY, snowAnimationOn } from '#lib/snow/preference.ts';

	/** The pointer stops stirring the snow this long after it last moved, ms. */
	const IDLE_MS = 250;
	/** On touch screens (phones, tablets) the snow is drawn at most 30 times a second, to save battery. */
	const COARSE_FRAME_MS = 1000 / 30;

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
		let flakes: Flake[] = [];
		let color = '';
		let pointer: Pointer | null = null;
		let lastMove = 0;
		let frame = 0;
		let last = 0;

		const readColor = () => {
			color = getComputedStyle(el).getPropertyValue('--snow').trim() || '#8ea6c4';
		};
		const resize = () => {
			width = el.clientWidth;
			height = el.clientHeight;
			// one backing pixel per CSS pixel: soft dots need no sharper canvas, and it keeps the
			// raster cost low on high-density phone screens
			el.width = Math.round(width);
			el.height = Math.round(height);
			const n = flakeCount(width, height);
			while (flakes.length < n) flakes.push(makeFlake(width, height));
			flakes.length = n;
			for (const f of flakes) {
				if (f.x > width) f.x = Math.random() * width;
				if (f.y > height) f.y = Math.random() * height;
			}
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

		const coarse = matchMedia('(pointer: coarse)');
		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			// 30 fps on touch screens; the 4 ms slack keeps a 60 Hz display at every other frame
			if (last && coarse.matches && now - last < COARSE_FRAME_MS - 4) return;
			const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
			last = now;
			if (pointer && now - lastMove > IDLE_MS) pointer = null;
			const t = now / 1000;
			ctx.clearRect(0, 0, width, height);
			ctx.fillStyle = color;
			for (const f of flakes) {
				step(f, dt, pointer, width, height, t);
				ctx.globalAlpha = 0.6 + f.r * 0.05; // at most 0.75: the contrast check in app.css assumes it
				ctx.beginPath();
				ctx.arc(f.x, f.y, f.r, 0, 6.283);
				ctx.fill();
			}
		};
		const start = () => {
			if (frame || document.hidden) return;
			last = 0;
			frame = requestAnimationFrame(draw);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			frame = 0;
		};
		const onVisibility = () => (document.hidden ? stop() : start());
		const scheme = matchMedia('(prefers-color-scheme: dark)');

		readColor();
		resize();
		start();
		addEventListener('resize', resize);
		addEventListener('pointermove', onPointer, { passive: true });
		addEventListener('touchmove', onTouch, { passive: true });
		document.addEventListener('visibilitychange', onVisibility);
		scheme.addEventListener('change', readColor);
		return () => {
			stop();
			removeEventListener('resize', resize);
			removeEventListener('pointermove', onPointer);
			removeEventListener('touchmove', onTouch);
			document.removeEventListener('visibilitychange', onVisibility);
			scheme.removeEventListener('change', readColor);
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
