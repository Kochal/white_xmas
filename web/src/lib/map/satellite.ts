/**
 * "Snow now": the latest clear view of the snow cover from satellites, from NASA GIBS's daily
 * NDSI snow cover tiles of three satellites over the last three days, composited per pixel
 * (composite.ts). Sources, licence and latency: docs/methodology.md, "Snow now".
 */

import {
	NEVER,
	NO_SNOW,
	SNOW,
	WATER,
	compositeTile,
	decodePalettedPng,
	drawComposite,
	tileClasses,
	type Composite
} from './composite.ts';

/** GIBS publishes a UTC data day as the swaths come in, ~3 h after each pass; by 06:00 UTC
 *  the day before is complete. */
const COMPLETE_AFTER_HOURS = 6;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The newest UTC day whose tiles are complete (YYYY-MM-DD). */
export function newestCompleteDay(now: Date): string {
	const d = new Date(now.getTime() - COMPLETE_AFTER_HOURS * 3600_000);
	d.setUTCDate(d.getUTCDate() - 1);
	return iso(d);
}

const dayBefore = (day: string) => {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return iso(d);
};

export const GIBS_LAYER = 'VIIRS_NOAA20_NDSI_Snow_Cover';
/**
 * The daily snow layers composited, in order of preference within a day. All use GIBS's
 * MODIS_NDSI_Snow_Cover colours. SNPP (stopped 3 Nov 2026) and Terra (stopped 2 Dec 2026) no
 * longer publish; a satellite without a day is skipped (snowDayAvailable).
 */
export const SNOW_LAYERS = [
	GIBS_LAYER,
	'VIIRS_NOAA21_NDSI_Snow_Cover',
	'MODIS_Aqua_NDSI_Snow_Cover'
] as const;
/** How many days back the composite looks, the newest day included. */
export const SNOW_DAYS = 3;
/** GoogleMapsCompatible_Level8: tiles exist for zoom 0–8; the map overzooms past that. */
export const SNOW_MAX_ZOOM = 8;
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

export function snowTileUrl(
	day: string,
	z: number | string,
	y: number | string,
	x: number | string,
	layer: string = GIBS_LAYER
) {
	return `${GIBS}/${layer}/default/${day}/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;
}

/** The days of the composite, newest first: `day` and the SNOW_DAYS - 1 days before it. */
export function snowDays(day: string): string[] {
	const out = [day];
	while (out.length < SNOW_DAYS) out.push(dayBefore(out[out.length - 1]));
	return out;
}

type Rgba = [number, number, number, number];

export type Scheme = 'light' | 'dark';

/** Colours of the three classes on the light map: snow white, no snow green, cloud (no view of
 *  the ground) grey. Patchy snow (a low snow index) is drawn as white as full cover: a faded
 *  white would look like the grey of cloud. The green matches the year strip's green years. */
export const SNOW_NOW_COLORS = {
	snow: [255, 255, 255, 240] as Rgba,
	// no snow and cloud stay apart for red-green colour-blind visitors too (simulated
	// deuteranopia: ΔE 15; snow vs either ≥ 31). A lighter grey would look like water here.
	noSnow: [93, 138, 91, 150] as Rgba,
	cloud: [128, 133, 140, 200] as Rgba
};

/** On the dark map cloud is a lighter grey: the dark map's place names are dark grey and would
 *  vanish on the mid grey. Simulated deuteranopia, no snow vs cloud: ΔE 31; snow vs cloud 35. */
export const SNOW_NOW_COLORS_DARK = {
	...SNOW_NOW_COLORS,
	cloud: [185, 190, 198, 191] as Rgba
};

/**
 * The day to show: the newest complete day, or the day before when its tiles aren't there
 * (GIBS answers 404 for a day it doesn't have). Asks for the one world tile (z0) per day.
 * Null when neither day is available or GIBS can't be reached.
 */
export async function pickSnowDay(
	now: Date,
	fetcher: (url: string) => Promise<{ ok: boolean }>
): Promise<string | null> {
	const newest = newestCompleteDay(now);
	for (const day of [newest, dayBefore(newest)]) {
		try {
			if ((await fetcher(snowTileUrl(day, 0, 0, 0))).ok) return day;
		} catch {
			return null;
		}
	}
	return null;
}

/** What was picked last: the newest complete day at that moment, and the day shown (null: none). */
export interface SnowPick {
	newest: string;
	day: string | null;
}

/**
 * Whether to pick the day again when the tab is opened: when nothing was picked, when the last
 * pick failed (it may have been the network), or when a newer day has become complete since.
 */
export function pickSnowDayAgain(last: SnowPick | null, now: Date): boolean {
	return !last || last.day === null || newestCompleteDay(now) !== last.newest;
}

/** The custom protocol of the snow tiles: `gibs-snow://<light|dark>/<day>/<z>/<y>/<x>`. */
export const SNOW_PROTOCOL = 'gibs-snow';

export const SNOW_ATTRIBUTION =
	'Snow cover: <a href="https://nasa-gibs.github.io/gibs-api-docs/" target="_blank" rel="noopener">NASA GIBS</a> (VIIRS NOAA-20, NOAA-21; MODIS Aqua)';

/** The raster source of the latest clear view up to `day`. */
export function snowSource(
	day: string,
	scheme: Scheme = 'light'
): import('maplibre-gl').RasterSourceSpecification {
	return {
		type: 'raster',
		tiles: [`${SNOW_PROTOCOL}://${scheme}/${day}/{z}/{y}/{x}`],
		tileSize: 256,
		maxzoom: SNOW_MAX_ZOOM,
		attribution: SNOW_ATTRIBUTION
	};
}

/** A source of the composite: one satellite's tile of one day. */
export interface SnowSource {
	layer: string;
	day: string;
}

type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/**
 * Builds and caches composites. One per page (snowCompositor); tests make their own with a
 * mocked fetch. Which satellite has which day is asked once per satellite and day (its world
 * tile, z0), so a missing day costs one request, not one per tile.
 */
export function createSnowCompositor(fetcher: Fetcher, cacheSize = 96) {
	const days = new Map<string, Promise<boolean>>();
	const tiles = new Map<string, Promise<Composite | null>>();

	function dayAvailable(layer: string, day: string): Promise<boolean> {
		const key = `${layer}/${day}`;
		let p = days.get(key);
		if (!p) {
			p = fetcher(snowTileUrl(day, 0, 0, 0, layer)).then(
				(r) => r.ok,
				() => {
					days.delete(key); // the network, not GIBS: ask again next time
					return false;
				}
			);
			days.set(key, p);
		}
		return p;
	}

	async function load(s: SnowSource, z: number, y: number, x: number, signal?: AbortSignal) {
		if (!(await dayAvailable(s.layer, s.day))) return null;
		const r = await fetcher(snowTileUrl(s.day, z, y, x, s.layer), { signal });
		// GIBS answers 404 outside a day's data
		if (!r.ok) return null;
		try {
			const img = await decodePalettedPng(new Uint8Array(await r.arrayBuffer()));
			return { cls: tileClasses(img), width: img.width, height: img.height };
		} catch {
			return null;
		}
	}

	/** The composite of tile z/y/x up to `day` (null: no satellite has data there). */
	function composite(
		day: string,
		z: number,
		y: number,
		x: number,
		signal?: AbortSignal
	): Promise<Composite | null> {
		const key = `${day}/${z}/${y}/${x}`;
		const hit = tiles.get(key);
		if (hit) {
			tiles.delete(key); // most recently used last
			tiles.set(key, hit);
			return hit;
		}
		const groups = snowDays(day).map((d) => SNOW_LAYERS.map((layer) => ({ layer, day: d })));
		// ask about every satellite day now, not a round trip later at each day
		for (const g of groups) for (const src of g) void dayAvailable(src.layer, src.day);
		const p = compositeTile(groups, (s) => load(s, z, y, x, signal));
		tiles.set(key, p);
		// an aborted or failed tile is built again next time
		p.catch(() => tiles.delete(key));
		while (tiles.size > cacheSize) tiles.delete(tiles.keys().next().value!);
		return p;
	}

	return { composite, dayAvailable };
}

export type SnowCompositor = ReturnType<typeof createSnowCompositor>;

let shared: SnowCompositor | null = null;
/** The page's compositor, shared by the map's tiles and the place panel. */
export function snowCompositor(): SnowCompositor {
	return (shared ??= createSnowCompositor((url, init) => fetch(url, init)));
}

/** MapLibre protocol handler: the composite of a tile, drawn in the map's colours. */
export async function loadSnowTile(
	params: { url: string },
	abort: AbortController,
	compositor: SnowCompositor = snowCompositor()
): Promise<{ data: ArrayBuffer }> {
	const [scheme, day, z, y, x] = params.url.slice(SNOW_PROTOCOL.length + 3).split('/');
	const c = await compositor.composite(day, +z, +y, +x, abort.signal);
	if (!c) throw new Error(`no snow data for ${day}/${z}/${y}/${x}`);
	const png = await drawComposite(c, scheme === 'dark' ? SNOW_NOW_COLORS_DARK : SNOW_NOW_COLORS);
	return { data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer };
}

/** What the satellites last saw at a place. */
export interface SnowSeen {
	/** snow, no snow, water, or unknown (cloud or darkness all SNOW_DAYS days, or no data) */
	what: 'snow' | 'no_snow' | 'water' | 'unknown';
	/** the day it was seen clear (YYYY-MM-DD), null for water and unknown */
	day: string | null;
}

/** The pixel of a place in a GoogleMapsCompatible tile of zoom z (256 px). */
export function tilePixel(lon: number, lat: number, z: number) {
	const n = 2 ** z * 256;
	const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
	const s = Math.sin((clamped * Math.PI) / 180);
	const px = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
	const py = Math.min(
		n - 1,
		Math.max(0, Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n))
	);
	return { x: px >> 8, y: py >> 8, px: px & 255, py: py & 255 };
}

/** What the composite up to `day` saw at a place (the finest tiles, zoom SNOW_MAX_ZOOM). */
export async function snowSeenAt(
	lon: number,
	lat: number,
	day: string,
	compositor: SnowCompositor = snowCompositor()
): Promise<SnowSeen> {
	const t = tilePixel(((((lon + 180) % 360) + 360) % 360) - 180, lat, SNOW_MAX_ZOOM);
	const c = await compositor.composite(day, SNOW_MAX_ZOOM, t.y, t.x);
	if (!c) return { what: 'unknown', day: null };
	const i = t.py * c.width + t.px;
	const cls = c.cls[i];
	const age = c.age[i];
	if (cls === WATER) return { what: 'water', day: null };
	if ((cls !== SNOW && cls !== NO_SNOW) || age === NEVER) return { what: 'unknown', day: null };
	return { what: cls === SNOW ? 'snow' : 'no_snow', day: snowDays(day)[age] ?? null };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dm = (iso: string) => {
	const [, m, d] = iso.split('-').map(Number);
	return { d, m: MONTHS[m - 1] };
};

/** The days of the composite up to `day`: "7–9 Dec", "30 Nov–2 Dec". */
export function snowRangeLabel(day: string): string {
	const days = snowDays(day);
	const a = dm(days[days.length - 1]);
	const b = dm(day);
	return a.m === b.m ? `${a.d}–${b.d} ${b.m}` : `${a.d} ${a.m}–${b.d} ${b.m}`;
}

/** "today", "yesterday", "3 days ago": a UTC day relative to `now`'s UTC day. */
export function daysAgoLabel(day: string, now: Date): string {
	const n = Math.round((Date.parse(iso(now)) - Date.parse(day)) / 86_400_000);
	return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
}

/** The place panel's line: "Seen clear 2 days ago, 8 Dec." and the like. */
export function snowSeenLine(seen: SnowSeen, newest: string, now: Date): string {
	if (seen.what === 'water') return 'Water: no snow cover is shown on water.';
	if (!seen.day) return `Clouds or darkness hid the ground on all of ${snowRangeLabel(newest)}.`;
	const { d, m } = dm(seen.day);
	return `Seen clear ${daysAgoLabel(seen.day, now)}, ${d} ${m}.`;
}
