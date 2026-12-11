import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
	FILL,
	MIN_BLOCK_EDGE,
	NEVER,
	NO_SNOW,
	SNOW,
	UNKNOWN,
	WATER,
	compositeTile,
	decodePalettedPng,
	drawComposite,
	dropFillBlocks,
	encodePalettedPng,
	paletteClasses,
	tileClasses
} from './composite';

type Rgba = [number, number, number, number];

// GIBS's colours for MODIS_NDSI_Snow_Cover (transparent entries keep their RGB)
const NO_SNOW_C: Rgba = [0, 255, 0, 0];
const SNOW_LOW: Rgba = [240, 240, 128, 255];
const SNOW_FULL: Rgba = [255, 0, 0, 255];
const CLOUD: Rgba = [0, 191, 255, 0];
const NIGHT: Rgba = [189, 0, 189, 0];
const OCEAN: Rgba = [35, 35, 117, 0];
const LAKE: Rgba = [0, 0, 255, 0];
const FILL_C: Rgba = [255, 255, 255, 0];
const VIIRS_GREY: Rgba = [60, 60, 60, 0]; // VIIRS-only entries (L1B problems)

/** A PNG chunk with its CRC (zlib's crc32 is not exported by node:zlib in every version). */
function crc32(b: Uint8Array) {
	let c = ~0;
	for (const x of b) {
		c ^= x;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array) {
	const out = new Uint8Array(12 + data.length);
	const v = new DataView(out.buffer);
	v.setUint32(0, data.length);
	out.set(new TextEncoder().encode(type), 4);
	out.set(data, 8);
	v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** A paletted PNG like GIBS's, with the given rows already filtered (filter byte first). */
function png(w: number, h: number, palette: Rgba[], filtered: number[]): Uint8Array {
	const ihdr = new Uint8Array(13);
	new DataView(ihdr.buffer).setUint32(0, w);
	new DataView(ihdr.buffer).setUint32(4, h);
	ihdr.set([8, 3, 0, 0, 0], 8);
	const parts = [
		Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('PLTE', Uint8Array.from(palette.flatMap(([r, g, b]) => [r, g, b]))),
		chunk('tRNS', Uint8Array.from(palette.map((p) => p[3]))),
		chunk('IDAT', deflateSync(Uint8Array.from(filtered))),
		chunk('IEND', new Uint8Array())
	];
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
	return out;
}

describe('decodePalettedPng', () => {
	it('reads the palette, transparency and indices of an unfiltered tile', async () => {
		const img = await decodePalettedPng(
			png(3, 2, [NO_SNOW_C, SNOW_FULL, CLOUD], [0, 0, 1, 2, 0, 2, 1, 0])
		);
		expect([img.width, img.height]).toEqual([3, 2]);
		expect([...img.indices]).toEqual([0, 1, 2, 2, 1, 0]);
		expect([...img.rgb.subarray(0, 6)]).toEqual([0, 255, 0, 255, 0, 0]);
		expect([...img.alpha.subarray(0, 3)]).toEqual([0, 255, 0]);
		expect(img.alpha[200]).toBe(255); // past the end of tRNS: opaque
	});

	it('undoes every PNG row filter (sub, up, average, Paeth)', async () => {
		// target indices per row: [3, 5, 7, 9]
		const want = [3, 5, 7, 9];
		const rows = [
			[1, 3, 2, 2, 2], // sub: differences from the left
			[2, 0, 0, 0, 0], // up: same as the row above
			[3, 2, 1, 1, 1], // average of left and up: 3-1, 5-4, 7-6, 9-8
			[4, 0, 0, 0, 0] // Paeth: predicts up here
		];
		const pal: Rgba[] = Array.from({ length: 10 }, () => CLOUD);
		const img = await decodePalettedPng(png(4, 4, pal, rows.flat()));
		for (let y = 0; y < 4; y++) expect([...img.indices.subarray(y * 4, y * 4 + 4)]).toEqual(want);
	});

	it('refuses what it cannot read', async () => {
		await expect(decodePalettedPng(new TextEncoder().encode('<html>404</html>'))).rejects.toThrow();
	});

	it('reads back what encodePalettedPng writes', async () => {
		const idx = Uint8Array.from([0, 1, 2, 3, 3, 2, 1, 0]);
		const pal: Rgba[] = [
			[0, 0, 0, 0],
			[255, 255, 255, 240],
			[93, 138, 91, 150],
			[128, 133, 140, 200]
		];
		const img = await decodePalettedPng(await encodePalettedPng(4, 2, idx, pal));
		expect([...img.indices]).toEqual([...idx]);
		expect([...img.alpha.subarray(0, 4)]).toEqual([0, 240, 150, 200]);
	});
});

describe('paletteClasses', () => {
	it('tells snow, no snow, water and fill apart by colour, and the rest is unknown', () => {
		const pal = [NO_SNOW_C, SNOW_LOW, SNOW_FULL, CLOUD, NIGHT, OCEAN, LAKE, FILL_C, VIIRS_GREY];
		const rgb = Uint8Array.from(pal.flatMap(([r, g, b]) => [r, g, b]));
		const alpha = Uint8Array.from([...pal.map((p) => p[3]), ...Array(256 - pal.length).fill(255)]);
		expect([...paletteClasses(rgb, alpha).subarray(0, pal.length)]).toEqual([
			NO_SNOW,
			SNOW,
			SNOW,
			UNKNOWN,
			UNKNOWN,
			WATER,
			WATER,
			FILL,
			UNKNOWN
		]);
	});

	it('reads GIBS empty tiles (an all-black palette) as fill, not no snow', () => {
		const rgb = new Uint8Array(768);
		const alpha = new Uint8Array(256).fill(255);
		alpha[0] = 0;
		expect(paletteClasses(rgb, alpha)[0]).toBe(FILL);
	});
});

describe('dropFillBlocks (GIBS no-snow rectangles in place of fill)', () => {
	const W = 64;
	const grid = (f: (x: number, y: number) => number) =>
		Uint8Array.from({ length: W * W }, (_, i) => f(i % W, Math.floor(i / W)));

	it('drops a no-snow block that meets fill along a straight column', () => {
		const cls = grid((x) => (x < 20 ? NO_SNOW : FILL));
		dropFillBlocks(cls, W, W);
		expect(cls.every((c) => c !== NO_SNOW)).toBe(true);
		expect(cls[30]).toBe(FILL);
	});

	it('drops a block that meets fill along a straight row, but not no snow elsewhere', () => {
		// rows 0–9 fill, rows 10–39 a no-snow block, a separate no-snow area below cloud
		const cls = grid((_, y) => (y < 10 ? FILL : y < 40 ? NO_SNOW : y < 45 ? UNKNOWN : NO_SNOW));
		dropFillBlocks(cls, W, W);
		expect(cls[20 * W + 5]).toBe(UNKNOWN);
		expect(cls[50 * W + 5]).toBe(NO_SNOW);
	});

	it('keeps no snow along a curved (stepped) swath edge', () => {
		// the edge moves one column every 8 rows: no straight run reaches MIN_BLOCK_EDGE
		const cls = grid((x, y) => (x < 10 + Math.floor(y / 8) ? NO_SNOW : FILL));
		dropFillBlocks(cls, W, W);
		expect(cls.filter((c) => c === NO_SNOW).length).toBeGreaterThan(0);
		expect(cls[0]).toBe(NO_SNOW);
	});

	it('keeps no snow next to cloud or snow, however straight the edge', () => {
		const cls = grid((x) => (x < 20 ? NO_SNOW : x < 40 ? UNKNOWN : SNOW));
		dropFillBlocks(cls, W, W);
		expect(cls[0]).toBe(NO_SNOW);
	});

	it(`needs ${MIN_BLOCK_EDGE} pixels of straight edge`, () => {
		const short = grid((x, y) => (y < MIN_BLOCK_EDGE - 1 && x >= 20 ? FILL : NO_SNOW));
		dropFillBlocks(short, W, W);
		// the vertical edge is MIN-1 long; the horizontal one (row MIN-1, x 20–63) is 44 long
		expect(short[63 * W]).toBe(UNKNOWN);
		const tiny = grid((x, y) => (y < 8 && x >= 40 && x < 50 ? FILL : NO_SNOW));
		dropFillBlocks(tiny, W, W);
		expect(tiny[63 * W]).toBe(NO_SNOW);
	});
});

describe('tileClasses', () => {
	it('maps every pixel through the palette', async () => {
		const img = await decodePalettedPng(
			png(4, 1, [CLOUD, NO_SNOW_C, SNOW_FULL, OCEAN], [0, 0, 1, 2, 3])
		);
		expect([...tileClasses(img)]).toEqual([UNKNOWN, NO_SNOW, SNOW, WATER]);
	});
});

describe('compositeTile', () => {
	/** A 1-row source: one class per pixel. */
	const src = (...cls: number[]) => ({ cls: Uint8Array.from(cls), width: cls.length, height: 1 });
	type Src = keyof typeof SOURCES;
	const SOURCES = {
		'd0-a': src(UNKNOWN, SNOW, UNKNOWN, WATER, FILL),
		'd0-b': src(NO_SNOW, NO_SNOW, UNKNOWN, WATER, FILL),
		'd1-a': src(SNOW, SNOW, UNKNOWN, WATER, FILL),
		'd2-a': src(SNOW, SNOW, SNOW, WATER, UNKNOWN),
		clear: src(SNOW, NO_SNOW, SNOW, WATER, NO_SNOW)
	};
	const loader = (missing: string[] = []) => {
		const asked: string[] = [];
		const load = async (s: Src) => {
			asked.push(s);
			return missing.includes(s) ? null : SOURCES[s];
		};
		return { asked, load };
	};

	it('takes the newest clear view per pixel: satellites of a day in order, then older days', async () => {
		const l = loader();
		const c = (await compositeTile<Src>([['d0-a', 'd0-b'], ['d1-a'], ['d2-a']], l.load))!;
		// px0: d0-b (no snow, day 0) beats d1-a's snow; px1: d0-a first; px2: only d2-a
		expect([...c.cls]).toEqual([NO_SNOW, SNOW, SNOW, WATER, UNKNOWN]);
		expect([...c.age]).toEqual([0, 0, 2, NEVER, NEVER]);
		expect(c.requests).toBe(4);
	});

	it('keeps pixels no source saw as unknown, never as no snow', async () => {
		const c = (await compositeTile<Src>([['d0-a'], ['d1-a']], loader().load))!;
		expect(c.cls[2]).toBe(UNKNOWN);
		expect(c.cls[4]).toBe(FILL);
		expect(c.age[2]).toBe(NEVER);
	});

	it('stops going back once every pixel is known: a clear tile costs one day', async () => {
		const l = loader();
		const c = (await compositeTile<Src>([['clear', 'd0-a'], ['d1-a'], ['d2-a']], l.load))!;
		expect(l.asked).toEqual(['clear', 'd0-a']);
		expect(c.requests).toBe(2);
		expect([...c.age]).toEqual([0, 0, 0, NEVER, 0]);
	});

	it('skips sources that have no tile (404) and is null when none has', async () => {
		const l = loader(['d0-a']);
		const c = (await compositeTile<Src>([['d0-a', 'd0-b']], l.load))!;
		expect([...c.cls]).toEqual([NO_SNOW, NO_SNOW, UNKNOWN, WATER, FILL]);
		expect(await compositeTile<Src>([['d0-a']], loader(['d0-a']).load)).toBeNull();
	});
});

describe('drawComposite', () => {
	it('draws snow, no snow and cloud in the given colours, water clear', async () => {
		const colors = {
			snow: [255, 255, 255, 240],
			noSnow: [93, 138, 91, 150],
			cloud: [128, 133, 140, 200]
		} as const;
		const c = {
			width: 5,
			height: 1,
			cls: Uint8Array.from([SNOW, NO_SNOW, UNKNOWN, WATER, FILL]),
			age: new Uint8Array(5),
			requests: 1
		};
		const img = await decodePalettedPng(await drawComposite(c, colors));
		const rgba = [...img.indices].map((i) => [...img.rgb.subarray(3 * i, 3 * i + 3), img.alpha[i]]);
		expect(rgba).toEqual([
			[...colors.snow],
			[...colors.noSnow],
			[...colors.cloud],
			[0, 0, 0, 0],
			[...colors.cloud]
		]);
	});
});
