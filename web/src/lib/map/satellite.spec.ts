import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
	SNOW_NOW_COLORS,
	SNOW_NOW_COLORS_DARK,
	newestCompleteDay,
	pickSnowDay,
	pickSnowDayAgain,
	recolorSnowTile,
	snowSource,
	snowTileUrl
} from './satellite';

describe('newestCompleteDay', () => {
	it('is yesterday (UTC) once the late swaths are in', () => {
		expect(newestCompleteDay(new Date('2026-12-04T16:24:00Z'))).toBe('2026-12-03');
	});

	it('is the day before yesterday early in the UTC morning', () => {
		expect(newestCompleteDay(new Date('2026-12-04T03:00:00Z'))).toBe('2026-12-02');
	});

	it('crosses month and year ends', () => {
		expect(newestCompleteDay(new Date('2027-01-01T12:00:00Z'))).toBe('2026-12-31');
		expect(newestCompleteDay(new Date('2026-03-01T02:00:00Z'))).toBe('2026-02-27');
	});
});

describe('pickSnowDay', () => {
	const now = new Date('2026-12-04T16:24:00Z');
	/** A fetch that answers 200 for tiles of the given days and 404 for the rest. */
	const gibs = (days: string[]) => {
		const asked: string[] = [];
		const fetcher = async (url: string) => {
			asked.push(url);
			return { ok: days.some((d) => url.includes(`/${d}/`)) };
		};
		return { asked, fetcher };
	};

	it('uses the newest complete day when its tiles are there', async () => {
		const g = gibs(['2026-12-03', '2026-12-02']);
		expect(await pickSnowDay(now, g.fetcher)).toBe('2026-12-03');
		expect(g.asked).toEqual([snowTileUrl('2026-12-03', 0, 0, 0)]);
	});

	it('falls back to the day before when the tile is 404', async () => {
		const g = gibs(['2026-12-02']);
		expect(await pickSnowDay(now, g.fetcher)).toBe('2026-12-02');
	});

	it('is null when neither day has tiles', async () => {
		expect(await pickSnowDay(now, gibs([]).fetcher)).toBeNull();
	});

	it('is null when the network fails', async () => {
		const down = async (): Promise<{ ok: boolean }> => {
			throw new TypeError('Failed to fetch');
		};
		expect(await pickSnowDay(now, down)).toBeNull();
	});
});

/** A 1×n paletted PNG as GIBS serves them: PLTE and tRNS, every class colour kept even
 *  where it is transparent. */
function gibsPng(palette: [number, number, number, number][]): Uint8Array {
	const chunk = (type: string, data: Uint8Array) => {
		const out = new Uint8Array(12 + data.length);
		const v = new DataView(out.buffer);
		v.setUint32(0, data.length);
		out.set(new TextEncoder().encode(type), 4);
		out.set(data, 8);
		v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
		return out;
	};
	const ihdr = new Uint8Array(13);
	new DataView(ihdr.buffer).setUint32(0, palette.length);
	new DataView(ihdr.buffer).setUint32(4, 1);
	ihdr.set([8, 3, 0, 0, 0], 8);
	const row = Uint8Array.from([0, ...palette.map((_, i) => i)]);
	const parts = [
		Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('PLTE', Uint8Array.from(palette.flatMap(([r, g, b]) => [r, g, b]))),
		chunk('tRNS', Uint8Array.from(palette.map((p) => p[3]))),
		chunk('IDAT', deflateSync(row)),
		chunk('IEND', new Uint8Array())
	];
	const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) png.set(p, (o += p.length) - p.length);
	return png;
}

function crc32(b: Uint8Array) {
	let c = ~0;
	for (const x of b) {
		c ^= x;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return ~c >>> 0;
}

/** The palette (RGBA per index) of a PNG, checking every chunk's CRC on the way. */
function paletteOf(png: Uint8Array): [number, number, number, number][] {
	const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
	let rgb: number[] = [];
	let alpha: number[] = [];
	for (let p = 8; p < png.length;) {
		const n = v.getUint32(p);
		const type = new TextDecoder().decode(png.subarray(p + 4, p + 8));
		expect(v.getUint32(p + 8 + n), `${type} CRC`).toBe(crc32(png.subarray(p + 4, p + 8 + n)));
		const body = [...png.subarray(p + 8, p + 8 + n)];
		if (type === 'PLTE') rgb = body;
		if (type === 'tRNS') alpha = body;
		p += 12 + n;
	}
	return Array.from({ length: rgb.length / 3 }, (_, i) => [
		rgb[3 * i],
		rgb[3 * i + 1],
		rgb[3 * i + 2],
		alpha[i] ?? 255
	]);
}

describe('recolorSnowTile', () => {
	// GIBS's colours for MODIS_NDSI_Snow_Cover (transparent ones still carry their RGB)
	const NO_SNOW: [number, number, number, number] = [0, 255, 0, 0];
	const SNOW_LOW: [number, number, number, number] = [240, 240, 128, 255]; // NDSI 1
	const SNOW_FULL: [number, number, number, number] = [255, 0, 0, 255]; // NDSI 100
	const CLOUD: [number, number, number, number] = [0, 191, 255, 0];
	const NIGHT: [number, number, number, number] = [189, 0, 189, 0];
	const OCEAN: [number, number, number, number] = [35, 35, 117, 0];
	const LAKE: [number, number, number, number] = [0, 0, 255, 0];
	const FILL: [number, number, number, number] = [255, 255, 255, 0];

	it('gives no snow, cloud and no data their own colours, and leaves water clear', () => {
		const out = paletteOf(
			recolorSnowTile(gibsPng([NO_SNOW, SNOW_FULL, CLOUD, NIGHT, OCEAN, LAKE, FILL]))
		);
		const [noSnow, snow, cloud, night, ocean, lake, fill] = out;
		expect(noSnow).toEqual(SNOW_NOW_COLORS.noSnow);
		expect(snow).toEqual(SNOW_NOW_COLORS.snow);
		expect(cloud).toEqual(SNOW_NOW_COLORS.cloud);
		expect(night).toEqual(SNOW_NOW_COLORS.cloud);
		expect(fill).toEqual(SNOW_NOW_COLORS.cloud);
		expect(ocean[3]).toBe(0);
		expect(lake[3]).toBe(0);
		// the three classes can be told apart
		expect(new Set([noSnow, snow, cloud].map(String)).size).toBe(3);
	});

	it('draws snow white, no snow green and cloud grey', () => {
		const [snow, noSnow, cloud] = paletteOf(recolorSnowTile(gibsPng([SNOW_FULL, NO_SNOW, CLOUD])));
		expect(snow.slice(0, 3)).toEqual([255, 255, 255]);
		const [r, g, b] = noSnow;
		expect(g).toBeGreaterThan(r);
		expect(g).toBeGreaterThan(b);
		// a neutral grey, clearly darker than the white snow
		expect(Math.max(...cloud.slice(0, 3)) - Math.min(...cloud.slice(0, 3))).toBeLessThanOrEqual(12);
		expect(cloud[0]).toBeLessThan(200);
	});

	it('draws patchy snow (low snow index) as white as full cover, so it is never read as cloud', () => {
		const [low, full] = paletteOf(recolorSnowTile(gibsPng([SNOW_LOW, SNOW_FULL])));
		expect(low).toEqual(full);
	});

	it('uses a lighter cloud grey on the dark map, so dark place names stay readable on it', () => {
		const [snow, noSnow, cloud] = paletteOf(
			recolorSnowTile(gibsPng([SNOW_FULL, NO_SNOW, CLOUD]), 'dark')
		);
		expect(snow).toEqual(SNOW_NOW_COLORS.snow);
		expect(noSnow).toEqual(SNOW_NOW_COLORS.noSnow);
		expect(cloud).toEqual(SNOW_NOW_COLORS_DARK.cloud);
		expect(cloud[0]).toBeGreaterThan(SNOW_NOW_COLORS.cloud[0] + 30);
		// still clearly darker than the white snow
		expect(cloud[0]).toBeLessThan(200);
	});

	it('leaves the pixels alone: same image data', () => {
		const src = gibsPng([NO_SNOW, SNOW_FULL, CLOUD]);
		const out = recolorSnowTile(src);
		expect(out.length).toBe(src.length);
		const idat = (b: Uint8Array) => b.subarray(b.length - 12 - 20, b.length - 12);
		expect([...idat(out)]).toEqual([...idat(src)]);
	});

	it('returns anything that is not a paletted PNG unchanged', () => {
		const junk = new TextEncoder().encode('<html>404</html>');
		expect(recolorSnowTile(junk)).toBe(junk);
	});
});

describe('pickSnowDayAgain (the tab is opened again)', () => {
	const at = (t: string) => new Date(t);

	it('picks when nothing was picked yet', () => {
		expect(pickSnowDayAgain(null, at('2026-12-04T16:00:00Z'))).toBe(true);
	});

	it('keeps a good pick while the newest complete day is the same', () => {
		const last = { newest: '2026-12-03', day: '2026-12-03' };
		expect(pickSnowDayAgain(last, at('2026-12-04T23:59:00Z'))).toBe(false);
		// a fallback day is kept too: the newest day was missing a moment ago
		expect(
			pickSnowDayAgain({ newest: '2026-12-03', day: '2026-12-02' }, at('2026-12-04T20:00:00Z'))
		).toBe(false);
	});

	it('picks again after a failure', () => {
		const last = { newest: '2026-12-03', day: null };
		expect(pickSnowDayAgain(last, at('2026-12-04T16:01:00Z'))).toBe(true);
	});

	it('picks again once 06:00 UTC has made a newer day complete', () => {
		const last = { newest: '2026-12-02', day: '2026-12-02' }; // picked at 05:30 UTC
		expect(pickSnowDayAgain(last, at('2026-12-04T05:59:00Z'))).toBe(false);
		expect(pickSnowDayAgain(last, at('2026-12-04T06:00:00Z'))).toBe(true);
	});
});

describe('snowTileUrl', () => {
	it('is the GIBS WMTS REST tile for the day', () => {
		expect(snowTileUrl('2026-12-03', 3, 2, 4)).toBe(
			'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_NDSI_Snow_Cover/default/2026-12-03/GoogleMapsCompatible_Level8/3/2/4.png'
		);
	});
});

describe('snowSource', () => {
	it('asks for tiles coloured for the theme, so a theme switch loads them again', () => {
		const light = snowSource('2026-12-03', 'light').tiles![0];
		const dark = snowSource('2026-12-03', 'dark').tiles![0];
		expect(light).toBe('gibs-snow://light/2026-12-03/{z}/{y}/{x}');
		expect(dark).toBe('gibs-snow://dark/2026-12-03/{z}/{y}/{x}');
	});
});
