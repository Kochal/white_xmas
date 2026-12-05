/**
 * "Snow now": today's snow cover seen from satellites, from NASA GIBS's daily VIIRS NOAA-20
 * NDSI snow cover tiles. Sources, licence and latency: docs/methodology.md, "Snow now".
 */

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
/** GoogleMapsCompatible_Level8: tiles exist for zoom 0–8; the map overzooms past that. */
export const SNOW_MAX_ZOOM = 8;
const GIBS = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${GIBS_LAYER}/default`;

export function snowTileUrl(
	day: string,
	z: number | string,
	y: number | string,
	x: number | string
) {
	return `${GIBS}/${day}/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;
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

/** GIBS colours (colormap MODIS_NDSI_Snow_Cover) of the classes that aren't snow. In the tile
 *  they are transparent, but each keeps its own RGB in the palette. */
const NO_SNOW = '0,255,0';
const WATER = new Set(['0,0,255', '35,35,117']); // inland water, ocean

/** The colour of one GIBS palette entry: opaque entries are snow (any snow index). */
function classColor(r: number, g: number, b: number, a: number, scheme: Scheme): Rgba {
	const colors = scheme === 'dark' ? SNOW_NOW_COLORS_DARK : SNOW_NOW_COLORS;
	if (a > 0) return colors.snow;
	const key = `${r},${g},${b}`;
	if (key === NO_SNOW) return colors.noSnow;
	if (WATER.has(key)) return [0, 0, 0, 0];
	// cloud, night, no decision, missing, fill: no view of the ground
	return colors.cloud;
}

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

function crc32(b: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * Recolours a GIBS snow tile by rewriting its palette (PLTE) and transparency (tRNS) in place.
 * The pixels (IDAT) are not touched, so this costs a few microseconds per tile, no decoding.
 * Anything that isn't a paletted PNG with both chunks comes back unchanged.
 */
export function recolorSnowTile(png: Uint8Array, scheme: Scheme = 'light'): Uint8Array {
	if (png.length < 8 || PNG_SIGNATURE.some((x, i) => png[i] !== x)) return png;
	const out = png.slice();
	const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
	let plte = -1;
	let plteLen = 0;
	let trns = -1;
	let trnsLen = 0;
	for (let p = 8; p + 12 <= out.length;) {
		const n = v.getUint32(p);
		const type = String.fromCharCode(out[p + 4], out[p + 5], out[p + 6], out[p + 7]);
		if (type === 'PLTE') [plte, plteLen] = [p, n];
		if (type === 'tRNS') [trns, trnsLen] = [p, n];
		if (type === 'IDAT') break;
		p += 12 + n;
	}
	if (plte < 0 || trns < 0) return png;
	const count = plteLen / 3;
	for (let i = 0; i < count; i++) {
		const o = plte + 8 + 3 * i;
		const a = i < trnsLen ? out[trns + 8 + i] : 255;
		const c = classColor(out[o], out[o + 1], out[o + 2], a, scheme);
		out[o] = c[0];
		out[o + 1] = c[1];
		out[o + 2] = c[2];
		if (i < trnsLen) out[trns + 8 + i] = c[3];
	}
	for (const [p, n] of [
		[plte, plteLen],
		[trns, trnsLen]
	])
		v.setUint32(p + 8 + n, crc32(out.subarray(p + 4, p + 8 + n)));
	return out;
}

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
	'Snow cover: <a href="https://nasa-gibs.github.io/gibs-api-docs/" target="_blank" rel="noopener">NASA GIBS</a> (VIIRS, NOAA-20)';

/** The raster source of the snow cover of a day. */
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

/** MapLibre protocol handler: fetches a GIBS tile and recolours it (recolorSnowTile). */
export async function loadSnowTile(
	params: { url: string },
	abort: AbortController
): Promise<{ data: ArrayBuffer }> {
	const [scheme, day, z, y, x] = params.url.slice(SNOW_PROTOCOL.length + 3).split('/');
	const r = await fetch(snowTileUrl(day, z, y, x), { signal: abort.signal });
	// GIBS answers 404 outside the day's data; the map shows nothing there
	if (!r.ok) throw new Error(`${r.status} ${snowTileUrl(day, z, y, x)}`);
	const png = recolorSnowTile(
		new Uint8Array(await r.arrayBuffer()),
		scheme === 'dark' ? 'dark' : 'light'
	);
	return { data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer };
}
