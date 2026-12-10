/**
 * "Snow now" as the latest clear view of each place: the GIBS daily snow tiles of several
 * satellites over the last few days, composited per pixel in the browser. A pixel takes the
 * newest source that saw the ground (snow or no snow); cloud, night and missing data fall
 * through to older sources. Sources, latency and caveats: docs/methodology.md, "Snow now".
 */

/** The class of a pixel. Unknown: cloud, night, no decision, missing, saturated. */
export const UNKNOWN = 0;
export const SNOW = 1;
export const NO_SNOW = 2;
export const WATER = 3;
/** GIBS fill (outside the swaths, or no data at all): unknown, but kept apart for the guard. */
export const FILL = 4;
export type PixelClass = typeof UNKNOWN | typeof SNOW | typeof NO_SNOW | typeof WATER | typeof FILL;

/** Age of a pixel that no source saw clear (or water, which has no age). */
export const NEVER = 255;

/** A decoded paletted PNG. */
export interface PalettedImage {
	width: number;
	height: number;
	/** palette index per pixel, row by row */
	indices: Uint8Array;
	/** RGB per palette entry */
	rgb: Uint8Array;
	/** alpha per palette entry (255 past the end of tRNS) */
	alpha: Uint8Array;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

async function inflate(data: Uint8Array): Promise<Uint8Array> {
	// PNG's IDAT is a zlib stream, which is what DecompressionStream calls 'deflate'
	const stream = new Blob([data as BlobPart])
		.stream()
		.pipeThrough(new DecompressionStream('deflate'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([data as BlobPart])
		.stream()
		.pipeThrough(new CompressionStream('deflate'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Decodes an 8-bit paletted, non-interlaced PNG (what GIBS serves) to palette indices.
 * Throws for anything else.
 */
export async function decodePalettedPng(png: Uint8Array): Promise<PalettedImage> {
	if (png.length < 8 || PNG_SIGNATURE.some((x, i) => png[i] !== x)) throw new Error('not a PNG');
	const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
	let width = 0;
	let height = 0;
	let rgb = new Uint8Array(0);
	const alpha = new Uint8Array(256).fill(255);
	const idat: Uint8Array[] = [];
	for (let p = 8; p + 12 <= png.length;) {
		const n = v.getUint32(p);
		const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
		const body = png.subarray(p + 8, p + 8 + n);
		if (type === 'IHDR') {
			width = v.getUint32(p + 8);
			height = v.getUint32(p + 12);
			const [depth, colorType, , , interlace] = body.subarray(8, 13);
			if (depth !== 8 || colorType !== 3 || interlace !== 0)
				throw new Error(`unsupported PNG (depth ${depth}, colour type ${colorType})`);
		} else if (type === 'PLTE') rgb = body.slice();
		else if (type === 'tRNS') alpha.set(body.subarray(0, 256));
		else if (type === 'IDAT') idat.push(body);
		else if (type === 'IEND') break;
		p += 12 + n;
	}
	if (!width || !height || !rgb.length || !idat.length) throw new Error('incomplete PNG');
	const joined = new Uint8Array(idat.reduce((s, c) => s + c.length, 0));
	idat.reduce((o, c) => (joined.set(c, o), o + c.length), 0);
	const raw = await inflate(joined);
	if (raw.length < (width + 1) * height) throw new Error('short PNG data');
	return { width, height, indices: unfilter(raw, width, height), rgb, alpha };
}

/** Undoes the PNG row filters for 1 byte per pixel. */
function unfilter(raw: Uint8Array, width: number, height: number): Uint8Array {
	const out = new Uint8Array(width * height);
	for (let y = 0; y < height; y++) {
		const f = raw[y * (width + 1)];
		const src = y * (width + 1) + 1;
		const row = y * width;
		const up = row - width;
		for (let x = 0; x < width; x++) {
			const a = x > 0 ? out[row + x - 1] : 0;
			const b = y > 0 ? out[up + x] : 0;
			const c = x > 0 && y > 0 ? out[up + x - 1] : 0;
			let pred = 0;
			if (f === 1) pred = a;
			else if (f === 2) pred = b;
			else if (f === 3) pred = (a + b) >> 1;
			else if (f === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			out[row + x] = (raw[src + x] + pred) & 0xff;
		}
	}
	return out;
}

/**
 * The class of each palette entry, from GIBS's MODIS_NDSI_Snow_Cover colours (VIIRS and MODIS
 * order the entries differently, so the colour decides, not the index). Opaque entries are snow
 * (any snow index), (0,255,0) is no snow, the two blues are water, white is fill; black is what
 * GIBS's empty tiles use for every entry, so it is fill too. Everything else is unknown.
 */
export function paletteClasses(rgb: Uint8Array, alpha: Uint8Array): Uint8Array {
	const out = new Uint8Array(256).fill(UNKNOWN);
	for (let i = 0; i < rgb.length / 3 && i < 256; i++) {
		const key = `${rgb[3 * i]},${rgb[3 * i + 1]},${rgb[3 * i + 2]}`;
		if (alpha[i] > 0) out[i] = SNOW;
		else if (key === '0,255,0') out[i] = NO_SNOW;
		else if (key === '0,0,255' || key === '35,35,117') out[i] = WATER;
		else if (key === '255,255,255' || key === '0,0,0') out[i] = FILL;
	}
	return out;
}

/** Pixel classes of a decoded tile, with GIBS's no-snow blocks taken out (dropFillBlocks). */
export function tileClasses(img: PalettedImage): Uint8Array {
	const lut = paletteClasses(img.rgb, img.alpha);
	const cls = new Uint8Array(img.indices.length);
	for (let i = 0; i < cls.length; i++) cls[i] = lut[img.indices[i]];
	dropFillBlocks(cls, img.width, img.height);
	return cls;
}

/** The shortest straight edge between no snow and fill that counts as a GIBS block. */
export const MIN_BLOCK_EDGE = 32;

/**
 * GIBS fault (seen Dec 2026): where a swath ends, some tiles carry rectangles of value 0 ("no
 * snow") in place of fill. Real swath edges are curved; these meet the fill along a perfectly
 * straight row or column. Every no-snow area touching fill along a straight edge of at least
 * MIN_BLOCK_EDGE pixels is made unknown, so the composite looks further back there instead of
 * keeping a false "no snow". Changes `cls` in place.
 */
export function dropFillBlocks(cls: Uint8Array, w: number, h: number): void {
	const seeds: number[] = [];
	const edge = (a: number, b: number) =>
		(cls[a] === NO_SNOW && cls[b] === FILL) || (cls[a] === FILL && cls[b] === NO_SNOW);
	const noSnowOf = (a: number, b: number) => (cls[a] === NO_SNOW ? a : b);
	// vertical edges: between column x-1 and x, runs down the rows
	for (let x = 1; x < w; x++) {
		let run = 0;
		for (let y = 0; y <= h; y++) {
			if (y < h && edge(y * w + x - 1, y * w + x)) run++;
			else {
				if (run >= MIN_BLOCK_EDGE)
					for (let k = y - run; k < y; k++) seeds.push(noSnowOf(k * w + x - 1, k * w + x));
				run = 0;
			}
		}
	}
	// horizontal edges: between row y-1 and y, runs along the columns
	for (let y = 1; y < h; y++) {
		let run = 0;
		for (let x = 0; x <= w; x++) {
			if (x < w && edge((y - 1) * w + x, y * w + x)) run++;
			else {
				if (run >= MIN_BLOCK_EDGE)
					for (let k = x - run; k < x; k++) seeds.push(noSnowOf((y - 1) * w + k, y * w + k));
				run = 0;
			}
		}
	}
	// flood the no-snow areas from the seeds
	while (seeds.length) {
		const i = seeds.pop()!;
		if (cls[i] !== NO_SNOW) continue;
		cls[i] = UNKNOWN;
		const x = i % w;
		if (x > 0) seeds.push(i - 1);
		if (x < w - 1) seeds.push(i + 1);
		if (i >= w) seeds.push(i - w);
		if (i + w < cls.length) seeds.push(i + w);
	}
}

/** A composited tile: the class of each pixel and how many days old its view is. */
export interface Composite {
	width: number;
	height: number;
	cls: Uint8Array;
	/** days before the newest day per pixel (0: newest day); NEVER for unknown and water */
	age: Uint8Array;
	/** tile requests made */
	requests: number;
}

const unresolved = (c: number) => c === UNKNOWN || c === FILL;

/**
 * Composites the sources, newest day first: `days[0]` is the newest day's sources (one per
 * satellite), `days[1]` the day before, and so on. A day's sources are fetched together; a
 * pixel takes the first source (in that order) that saw the ground or water. Stops going back
 * once no pixel is left unknown, so a clear tile costs one day of requests. `load` answers the
 * pixel classes of a source, or null where it has none (404).
 */
export async function compositeTile<S>(
	days: S[][],
	load: (source: S) => Promise<{ cls: Uint8Array; width: number; height: number } | null>
): Promise<Composite | null> {
	let out: Composite | null = null;
	let requests = 0;
	for (let d = 0; d < days.length; d++) {
		const tiles = await Promise.all(days[d].map(load));
		requests += days[d].length;
		for (const t of tiles) {
			if (!t) continue;
			if (!out) {
				out = {
					width: t.width,
					height: t.height,
					cls: new Uint8Array(t.cls.length).fill(FILL),
					age: new Uint8Array(t.cls.length).fill(NEVER),
					requests: 0
				};
			}
			if (t.cls.length !== out.cls.length) continue;
			for (let i = 0; i < out.cls.length; i++) {
				const c = t.cls[i];
				if (!unresolved(out.cls[i])) continue;
				if (c === SNOW || c === NO_SNOW) {
					out.cls[i] = c;
					out.age[i] = d;
				} else if (c === WATER) out.cls[i] = WATER;
				else if (c === UNKNOWN) out.cls[i] = UNKNOWN;
			}
		}
		if (out && !out.cls.some(unresolved)) break;
	}
	if (out) out.requests = requests;
	return out;
}

type Rgba = readonly [number, number, number, number];

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

export function crc32(b: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const v = new DataView(out.buffer);
	v.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** Encodes palette indices as an 8-bit paletted PNG (filter 0 on every row). */
export async function encodePalettedPng(
	width: number,
	height: number,
	indices: Uint8Array,
	palette: readonly Rgba[]
): Promise<Uint8Array> {
	const ihdr = new Uint8Array(13);
	const v = new DataView(ihdr.buffer);
	v.setUint32(0, width);
	v.setUint32(4, height);
	ihdr.set([8, 3, 0, 0, 0], 8);
	const raw = new Uint8Array((width + 1) * height);
	for (let y = 0; y < height; y++)
		raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
	const parts = [
		Uint8Array.from(PNG_SIGNATURE),
		chunk('IHDR', ihdr),
		chunk('PLTE', Uint8Array.from(palette.flatMap((c) => [c[0], c[1], c[2]]))),
		chunk('tRNS', Uint8Array.from(palette.map((c) => c[3]))),
		chunk('IDAT', await deflate(raw)),
		chunk('IEND', new Uint8Array(0))
	];
	const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
	parts.reduce((o, p) => (png.set(p, o), o + p.length), 0);
	return png;
}

/** The colours to draw each class with. */
export interface ClassColors {
	snow: Rgba;
	noSnow: Rgba;
	cloud: Rgba;
}

/** Draws a composite as a small paletted PNG: water clear, unknown and fill as cloud. */
export function drawComposite(c: Composite, colors: ClassColors): Promise<Uint8Array> {
	// palette index per class: UNKNOWN, SNOW, NO_SNOW, WATER, FILL
	const index = [3, 1, 2, 0, 3];
	const idx = new Uint8Array(c.cls.length);
	for (let i = 0; i < idx.length; i++) idx[i] = index[c.cls[i]];
	return encodePalettedPng(c.width, c.height, idx, [
		[0, 0, 0, 0],
		colors.snow,
		colors.noSnow,
		colors.cloud
	]);
}
