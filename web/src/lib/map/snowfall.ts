/**
 * The snow overlay: a 2D canvas above the map (pointer events pass through) where light
 * flakes fall, more where the layer's chance is higher (see snow.ts).
 *
 * The chance is read from the layer's own tiles at a coarse zoom, decoded once per tile into
 * a small grid, then sampled on a screen grid of CELL px. Flakes (tiny six-armed crystals,
 * #lib/snowflake.ts) spawn in cells drawn by density, fall a short way turning slowly, fade, and
 * die over cells without snow. While the map pans they move with it; a zoom clears them.
 * Nothing runs while the tab is hidden, while the map moves (no new flakes), when the view has
 * no snow, or when zoomed out past MIN_SNOW_ZOOM (no tiles read, no frames drawn).
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { Colormap } from '#lib/data/manifest.ts';
import { snowflakeSprite, SNOWFLAKE_TURNS, type SnowflakeSprite } from '#lib/snowflake.ts';
import { densityDecoder, snowAtZoom } from './snow';

export interface SnowSource {
	/** absolute URL of the layer's PMTiles */
	url: string;
	colormap: Colormap;
	maxzoom: number;
}

/** Fetches one tile's encoded image (undefined when the archive has none). */
export type TileFetcher = (
	url: string,
	z: number,
	x: number,
	y: number
) => Promise<ArrayBuffer | Uint8Array | undefined>;

const CELL = 12; // screen grid, CSS px
const SAMPLE = 128; // decoded tile grid (of 256 px)
const MAX_TILES = 48;
/** Frame interval: about 30 fps, 20 on touch screens (phones), to save battery. */
const FRAME_MS = 30;
const FRAME_MS_TOUCH = 50;
/** Without any interaction for this long, no new flakes fall until the next one. */
const IDLE_MS = 120_000;
const INTERACTIONS = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'] as const;

interface Flake {
	x: number;
	y: number;
	vy: number;
	sway: number;
	phase: number;
	size: number;
	/** turn at birth (0–1 of 60°) and turning speed (60° turns per second, either way) */
	turn: number;
	spin: number;
	age: number;
	life: number;
}

/** Flake radii, CSS px: a few sizes. */
const RADII = [3.2, 4.2, 5.4];

/** Screen area (CSS px²) per flake where the chance is 100 %. */
const AREA_PER_FLAKE = 450;
/** Most flakes on screen at once: fewer on small screens, fewer again on touch screens. */
const flakeCap = (width: number, height: number, touch: boolean) =>
	touch
		? Math.round(Math.min(120, Math.max(40, (width * height) / 5000)))
		: Math.round(Math.min(320, Math.max(80, (width * height) / 3000)));

export class SnowOverlay {
	private ctx: CanvasRenderingContext2D;
	private source: SnowSource | null = null;
	private decode: ((r: number, g: number, b: number, a: number) => number) | null = null;
	private tiles = new Map<string, Float32Array | 'loading'>();
	private cols = 0;
	private rows = 0;
	private grid = new Float32Array(0);
	private cdf = new Float32Array(0);
	private mean = 0;
	private flakes: Flake[] = [];
	private sprites: SnowflakeSprite[] = [];
	private raf = 0;
	private last = 0;
	private moving = false;
	private anchor: { lng: number; lat: number; x: number; y: number; zoom: number } | null = null;
	private rebuildTimer: ReturnType<typeof setTimeout> | undefined;
	private dpr = 1;
	private width = 0;
	private height = 0;
	private enabled = false;
	private disposed = false;
	/** how far the map has panned since the density grid was built (CSS px) */
	private panX = 0;
	private panY = 0;
	private touch = false;
	private frameMs = FRAME_MS;
	private lastInteraction = performance.now();

	constructor(
		private map: MlMap,
		private canvas: HTMLCanvasElement,
		private fetchTile: TileFetcher
	) {
		this.ctx = canvas.getContext('2d')!;
		map.on('movestart', this.onMoveStart);
		map.on('move', this.onMove);
		map.on('moveend', this.onMoveEnd);
		map.on('resize', this.onResize);
		document.addEventListener('visibilitychange', this.onVisibility);
		for (const e of INTERACTIONS)
			window.addEventListener(e, this.onInteraction, { passive: true, capture: true });
		this.touch = window.matchMedia('(pointer: coarse)').matches;
		this.frameMs = this.touch ? FRAME_MS_TOUCH : FRAME_MS;
		this.onResize();
	}

	setEnabled(on: boolean) {
		if (on === this.enabled) return;
		this.enabled = on;
		this.canvas.hidden = !on;
		if (on) {
			this.rebuild();
		} else {
			this.flakes = [];
			this.stop();
			this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		}
	}

	setSource(src: SnowSource | null) {
		if (src?.url === this.source?.url) return;
		this.source = src;
		this.decode = src ? densityDecoder(src.colormap) : null;
		this.tiles.clear();
		this.rebuild();
	}

	destroy() {
		this.disposed = true;
		this.stop();
		clearTimeout(this.rebuildTimer);
		this.map.off('movestart', this.onMoveStart);
		this.map.off('move', this.onMove);
		this.map.off('moveend', this.onMoveEnd);
		this.map.off('resize', this.onResize);
		document.removeEventListener('visibilitychange', this.onVisibility);
		for (const e of INTERACTIONS)
			window.removeEventListener(e, this.onInteraction, { capture: true });
	}

	// --- map events

	private onMoveStart = () => {
		this.moving = true;
		this.setAnchor();
	};

	private onMove = () => {
		if (!this.enabled) return;
		const a = this.anchor;
		if (!a) return this.setAnchor();
		if (
			Math.abs(this.map.getZoom() - a.zoom) > 1e-3 ||
			this.map.getBearing() ||
			this.map.getPitch()
		) {
			// zooming (or rotating) moves flakes in ways a shift can't follow: start over
			this.flakes = [];
		} else {
			const p = this.map.project([a.lng, a.lat]);
			const dx = p.x - a.x;
			const dy = p.y - a.y;
			for (const f of this.flakes) {
				f.x += dx;
				f.y += dy;
			}
			this.panX += dx;
			this.panY += dy;
		}
		this.setAnchor();
		// the density grid waits for moveend; the animation frame draws the shifted flakes
		if (!this.raf) this.draw();
	};

	private onMoveEnd = () => {
		this.moving = false;
		this.rebuild();
	};

	private onResize = () => {
		const el = this.map.getContainer();
		this.width = el.clientWidth;
		this.height = el.clientHeight;
		// 1.5× keeps the crystals crisp enough on phones; 2× cost about twice as much to paint
		// (4× CPU phone: +45 ms/s over 1.5×), 1× blurs them into dots
		const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
		if (dpr !== this.dpr || !this.sprites.length) {
			this.dpr = dpr;
			this.sprites = RADII.map((r) => snowflakeSprite(r, dpr));
		}
		this.canvas.width = Math.round(this.width * this.dpr);
		this.canvas.height = Math.round(this.height * this.dpr);
		this.rebuild();
	};

	private onInteraction = () => {
		const wasIdle = this.idle(performance.now());
		this.lastInteraction = performance.now();
		if (wasIdle) this.start();
	};

	private idle(now: number): boolean {
		return now - this.lastInteraction > IDLE_MS;
	}

	private onVisibility = () => {
		if (document.hidden) this.stop();
		else this.start();
	};

	private setAnchor() {
		const c = this.map.getCenter();
		const p = this.map.project(c);
		this.anchor = { lng: c.lng, lat: c.lat, x: p.x, y: p.y, zoom: this.map.getZoom() };
	}

	// --- density

	private tileZoom(): number {
		const max = this.source?.maxzoom ?? 4;
		return Math.max(0, Math.min(max, Math.floor(this.map.getZoom())));
	}

	private requestTile(z: number, x: number, y: number) {
		const src = this.source;
		const key = `${z}/${x}/${y}`;
		if (!src || this.tiles.has(key)) return;
		this.tiles.set(key, 'loading');
		this.fetchTile(src.url, z, x, y)
			.then(async (data) => {
				const out = new Float32Array(SAMPLE * SAMPLE);
				if (data && this.decode) {
					const bmp = await createImageBitmap(new Blob([data as BlobPart]));
					const c = new OffscreenCanvas(SAMPLE, SAMPLE);
					const g = c.getContext('2d', { willReadFrequently: true })!;
					g.imageSmoothingEnabled = false;
					g.drawImage(bmp, 0, 0, SAMPLE, SAMPLE);
					bmp.close();
					const px = g.getImageData(0, 0, SAMPLE, SAMPLE).data;
					for (let k = 0; k < out.length; k++)
						out[k] = this.decode(px[k * 4], px[k * 4 + 1], px[k * 4 + 2], px[k * 4 + 3]);
				}
				return out;
			})
			.catch(() => new Float32Array(SAMPLE * SAMPLE))
			.then((grid) => {
				if (this.disposed || this.source !== src) return;
				if (this.tiles.size > MAX_TILES) {
					// forget the oldest decoded tiles
					for (const k of this.tiles.keys()) {
						if (this.tiles.size <= MAX_TILES / 2) break;
						if (this.tiles.get(k) !== 'loading') this.tiles.delete(k);
					}
				}
				this.tiles.set(key, grid);
				this.scheduleRebuild();
			});
	}

	private scheduleRebuild() {
		if (this.rebuildTimer) return;
		this.rebuildTimer = setTimeout(() => {
			this.rebuildTimer = undefined;
			this.rebuild();
		}, 60);
	}

	/** Recomputes the screen density grid from the decoded tiles. */
	private rebuild() {
		if (!this.enabled || !this.source || !this.width || !snowAtZoom(this.map.getZoom())) {
			this.mean = 0;
			this.grid = new Float32Array(0);
			this.cdf = new Float32Array(0);
			// zoomed out: no flakes and no frames (the tiles stay cached for zooming back in)
			if (this.flakes.length) {
				this.flakes = [];
				this.stop();
				this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
			}
			return;
		}
		const cols = Math.ceil(this.width / CELL);
		const rows = Math.ceil(this.height / CELL);
		const grid = new Float32Array(cols * rows);
		const z = this.tileZoom();
		const n = 2 ** z;
		const world = n * 256;
		/** Mercator pixels at the tile zoom → tile index and sample index, -1 off the map */
		const split = (w: number, tile: Int32Array, sample: Int32Array, k: number) => {
			if (!(w >= 0 && w < world)) {
				tile[k] = -1;
				return;
			}
			tile[k] = Math.floor(w / 256);
			sample[k] = Math.floor((w / 256 - tile[k]) * SAMPLE);
		};
		const mercY = (lat: number) => {
			const sin = Math.sin((Math.max(-89.9, Math.min(89.9, lat)) * Math.PI) / 180);
			return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
		};
		const wrapX = (lng: number) => (((((lng + 180) / 360) * world) % world) + world) % world;
		// North up and flat (the usual case): x depends on the column only and y on the row only,
		// so the grid is placed per column and per row. Otherwise, cell by cell.
		const flat = !this.map.getBearing() && !this.map.getPitch();
		const nx = flat ? cols : cols * rows;
		const ny = flat ? rows : cols * rows;
		const txs = new Int32Array(nx);
		const sxs = new Int32Array(nx);
		const tys = new Int32Array(ny);
		const sys = new Int32Array(ny);
		if (flat) {
			const ll0 = this.map.unproject([0, 0]);
			const ll1 = this.map.unproject([this.width, this.height]);
			const y0 = mercY(ll0.lat);
			const ky = (mercY(ll1.lat) - y0) / this.height;
			const kx = (ll1.lng - ll0.lng) / this.width;
			for (let c = 0; c < cols; c++) split(wrapX(ll0.lng + (c + 0.5) * CELL * kx), txs, sxs, c);
			for (let r = 0; r < rows; r++) split(y0 + (r + 0.5) * CELL * ky, tys, sys, r);
		} else {
			for (let k = 0; k < cols * rows; k++) {
				const ll = this.map.unproject([
					((k % cols) + 0.5) * CELL,
					(Math.floor(k / cols) + 0.5) * CELL
				]);
				split(wrapX(ll.lng), txs, sxs, k);
				split(mercY(ll.lat), tys, sys, k);
			}
		}
		let sum = 0;
		let ltx = -1;
		let lty = -1;
		let t: Float32Array | 'loading' | undefined;
		for (let r = 0, k = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++, k++) {
				const ix = flat ? c : k;
				const iy = flat ? r : k;
				const ty = tys[iy];
				if (ty < 0) continue;
				const tx = txs[ix];
				if (tx !== ltx || ty !== lty) {
					ltx = tx;
					lty = ty;
					t = this.tiles.get(`${z}/${tx}/${ty}`);
					if (!t) this.requestTile(z, tx, ty);
				}
				if (!t || t === 'loading') continue;
				const d = t[sys[iy] * SAMPLE + sxs[ix]];
				grid[k] = d;
				sum += d;
			}
		}
		const cdf = new Float32Array(grid.length);
		let acc = 0;
		for (let k = 0; k < grid.length; k++) cdf[k] = acc += grid[k];
		this.cols = cols;
		this.rows = rows;
		this.grid = grid;
		this.cdf = cdf;
		this.mean = grid.length ? sum / grid.length : 0;
		this.panX = 0;
		this.panY = 0;
		this.start();
	}

	/** Density under a screen point now: the grid was built before the latest pan. */
	private densityAt(x: number, y: number): number {
		const c = Math.floor((x - this.panX) / CELL);
		const r = Math.floor((y - this.panY) / CELL);
		if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return 0;
		return this.grid[r * this.cols + c];
	}

	// --- animation

	private start() {
		if (this.raf || !this.enabled || document.hidden || this.disposed) return;
		if (!this.flakes.length && (this.mean <= 0 || this.idle(performance.now()))) return;
		this.last = performance.now();
		this.raf = requestAnimationFrame(this.frame);
	}

	private stop() {
		if (this.raf) cancelAnimationFrame(this.raf);
		this.raf = 0;
	}

	private spawn(count: number) {
		const total = this.cdf[this.cdf.length - 1];
		if (!(total > 0)) return;
		for (let i = 0; i < count; i++) {
			const u = Math.random() * total;
			let lo = 0;
			let hi = this.cdf.length - 1;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (this.cdf[mid] < u) lo = mid + 1;
				else hi = mid;
			}
			const r = Math.floor(lo / this.cols);
			const c = lo - r * this.cols;
			this.flakes.push({
				x: (c + Math.random()) * CELL + this.panX,
				y: (r + Math.random()) * CELL + this.panY,
				vy: 14 + Math.random() * 22,
				sway: 4 + Math.random() * 8,
				phase: Math.random() * Math.PI * 2,
				size: Math.floor(Math.random() * this.sprites.length),
				turn: Math.random(),
				spin: (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.17),
				age: 0,
				life: 2.5 + Math.random() * 3
			});
		}
	}

	private frame = (now: number) => {
		this.raf = 0;
		// 20–30 frames a second: flakes move about a pixel a frame, and it halves the cost or more
		if (now - this.last < this.frameMs) {
			this.raf = requestAnimationFrame(this.frame);
			return;
		}
		const dt = Math.min(0.1, (now - this.last) / 1000);
		this.last = now;
		// after two idle minutes the flakes run out and drawing stops until the next interaction
		const target = this.idle(now)
			? 0
			: Math.round(
					Math.min(
						flakeCap(this.width, this.height, this.touch),
						(this.mean * this.width * this.height) / AREA_PER_FLAKE
					)
				);
		const alive: Flake[] = [];
		for (const f of this.flakes) {
			f.age += dt;
			f.y += f.vy * dt;
			// over cells without snow (sea, glacier, bare land) a flake ends early
			if (f.age < f.life && this.densityAt(f.x, f.y) > 0) alive.push(f);
		}
		this.flakes = alive;
		if (!this.moving && alive.length < target) {
			// trickle in, so a new view fills over a second or two
			this.spawn(Math.min(target - alive.length, Math.max(1, Math.ceil(target / 60))));
		}
		this.draw();
		if (this.flakes.length || target > 0) this.raf = requestAnimationFrame(this.frame);
	};

	private draw() {
		const g = this.ctx;
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.clearRect(0, 0, this.canvas.width, this.canvas.height);
		g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		for (const f of this.flakes) {
			const fade = Math.min(1, f.age / 0.5, (f.life - f.age) / 0.8);
			if (fade <= 0) continue;
			const s = this.sprites[f.size];
			const turn = (((f.turn + f.age * f.spin) % 1) + 1) % 1;
			g.globalAlpha = 0.95 * fade;
			g.drawImage(
				s.turns[Math.floor(turn * SNOWFLAKE_TURNS)],
				f.x + Math.sin(f.phase + f.age * 1.3) * f.sway - s.size / 2,
				f.y - s.size / 2,
				s.size,
				s.size
			);
		}
		g.globalAlpha = 1;
	}
}
