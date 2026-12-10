import { describe, expect, it } from 'vitest';
import { decodePalettedPng, encodePalettedPng } from './composite';
import {
	SNOW_ATTRIBUTION,
	SNOW_LAYERS,
	SNOW_NOW_COLORS,
	SNOW_NOW_COLORS_DARK,
	createSnowCompositor,
	loadSnowTile,
	newestCompleteDay,
	pickSnowDay,
	pickSnowDayAgain,
	snowDays,
	snowSeenAt,
	snowSource,
	snowTileUrl,
	tilePixel,
	snowRangeLabel,
	daysAgoLabel,
	snowSeenLine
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

describe('snowDays', () => {
	it('is the day and the two before it, newest first, across month ends', () => {
		expect(snowDays('2026-12-01')).toEqual(['2026-12-01', '2026-11-30', '2026-11-29']);
	});
});

describe('snowTileUrl of each satellite', () => {
	it('puts the layer in the path', () => {
		expect(snowTileUrl('2026-12-03', 3, 2, 4, 'MODIS_Aqua_NDSI_Snow_Cover')).toContain(
			'/MODIS_Aqua_NDSI_Snow_Cover/default/2026-12-03/GoogleMapsCompatible_Level8/3/2/4.png'
		);
	});
});

describe('colours', () => {
	it('draws snow white, no snow green and cloud a neutral grey, darker than snow', () => {
		const { snow, noSnow, cloud } = SNOW_NOW_COLORS;
		expect(snow.slice(0, 3)).toEqual([255, 255, 255]);
		expect(noSnow[1]).toBeGreaterThan(noSnow[0]);
		expect(noSnow[1]).toBeGreaterThan(noSnow[2]);
		expect(Math.max(...cloud.slice(0, 3)) - Math.min(...cloud.slice(0, 3))).toBeLessThanOrEqual(12);
		expect(cloud[0]).toBeLessThan(200);
	});

	it('uses a lighter cloud grey on the dark map, still darker than snow', () => {
		expect(SNOW_NOW_COLORS_DARK.cloud[0]).toBeGreaterThan(SNOW_NOW_COLORS.cloud[0] + 30);
		expect(SNOW_NOW_COLORS_DARK.cloud[0]).toBeLessThan(200);
		expect(SNOW_NOW_COLORS_DARK.snow).toEqual(SNOW_NOW_COLORS.snow);
	});

	it('credits every satellite', () => {
		expect(SNOW_ATTRIBUTION).toMatch(/NOAA-20.*NOAA-21.*Aqua/);
	});
});

describe('tilePixel', () => {
	it('finds the tile and pixel of a place', () => {
		expect(tilePixel(0, 0, 0)).toEqual({ x: 0, y: 0, px: 128, py: 128 });
		expect(tilePixel(-180, 85.05, 1)).toMatchObject({ x: 0, y: 0, px: 0 });
		// Munich at zoom 8: tile 136/88
		expect(tilePixel(11.5755, 48.1374, 8)).toMatchObject({ x: 136, y: 88 });
	});
});

/** GIBS's colours: no snow, snow (NDSI 100), cloud, ocean. */
const PAL: [number, number, number, number][] = [
	[0, 255, 0, 0],
	[255, 0, 0, 255],
	[0, 191, 255, 0],
	[35, 35, 117, 0]
];
const [N, S, C, O] = [0, 1, 2, 3];

/** A mocked GIBS: tiles (2×1 px for clarity) per "layer/day", 404 for the rest. */
async function mockGibs(tiles: Record<string, number[]>) {
	const pngs = new Map<string, Uint8Array>();
	for (const [k, px] of Object.entries(tiles))
		pngs.set(k, await encodePalettedPng(px.length, 1, Uint8Array.from(px), PAL));
	const asked: string[] = [];
	const fetcher = async (url: string) => {
		asked.push(url);
		const m = url.match(/best\/([^/]+)\/default\/([\d-]+)\/GoogleMapsCompatible_Level8\/(\d+)/)!;
		const png = pngs.get(`${m[1]}/${m[2]}`);
		// the world tile (z0) answers whenever the day exists
		return png
			? new Response(png as BlobPart, { status: 200 })
			: new Response('Not found', { status: 404 });
	};
	return { asked, fetcher, tiles: () => asked.filter((u) => !u.includes('Level8/0/')) };
}

const [N20, N21, AQUA] = SNOW_LAYERS;
const DAY = '2026-12-09';
const [D0, D1, D2] = snowDays(DAY);

describe('createSnowCompositor', () => {
	it('stops after the newest day when it saw every pixel: one request per satellite', async () => {
		const g = await mockGibs({
			[`${N20}/${D0}`]: [S, N],
			[`${N21}/${D0}`]: [C, C],
			[`${AQUA}/${D0}`]: [C, C],
			[`${N20}/${D1}`]: [N, S]
		});
		const c = (await createSnowCompositor(g.fetcher).composite(DAY, 5, 1, 1))!;
		expect([...c.cls]).toEqual([1, 2]); // SNOW, NO_SNOW
		expect(g.tiles()).toHaveLength(3);
		expect(g.tiles().every((u) => u.includes(D0))).toBe(true);
	});

	it('looks back day by day under cloud, at most three days', async () => {
		const g = await mockGibs({
			[`${N20}/${D0}`]: [C, C],
			[`${N20}/${D1}`]: [C, S],
			[`${N20}/${D2}`]: [C, N],
			[`${N20}/2026-12-06`]: [S, S]
		});
		const c = (await createSnowCompositor(g.fetcher).composite(DAY, 5, 1, 1))!;
		expect([...c.cls]).toEqual([0, 1]); // still unknown after 3 days; snow seen on D1
		expect([...c.age]).toEqual([255, 1]);
		expect(g.asked.some((u) => u.includes('2026-12-06'))).toBe(false);
	});

	it('asks once per satellite and day whether it has the day, not once per tile', async () => {
		const g = await mockGibs({ [`${N20}/${D0}`]: [C, C] });
		const comp = createSnowCompositor(g.fetcher);
		await comp.composite(DAY, 5, 1, 1);
		await comp.composite(DAY, 5, 1, 2);
		// tiles only from the one satellite day that exists
		expect(g.tiles()).toHaveLength(2);
		// 9 world tiles asked once each (3 satellites × 3 days)
		expect(g.asked.filter((u) => u.includes('Level8/0/'))).toHaveLength(9);
	});

	it('builds a tile once and serves it from memory after', async () => {
		const g = await mockGibs({ [`${N20}/${D0}`]: [S, N] });
		const comp = createSnowCompositor(g.fetcher);
		const a = await comp.composite(DAY, 5, 1, 1);
		const before = g.asked.length;
		expect(await comp.composite(DAY, 5, 1, 1)).toBe(a);
		expect(g.asked.length).toBe(before);
	});

	it('is null where no satellite has the day', async () => {
		const g = await mockGibs({});
		expect(await createSnowCompositor(g.fetcher).composite(DAY, 5, 1, 1)).toBeNull();
	});
});

describe('loadSnowTile', () => {
	it('draws the composite in the theme colours', async () => {
		const g = await mockGibs({ [`${N20}/${D0}`]: [S, O] });
		const comp = createSnowCompositor(g.fetcher);
		const r = await loadSnowTile(
			{ url: `gibs-snow://dark/${DAY}/5/1/1` },
			new AbortController(),
			comp
		);
		const img = await decodePalettedPng(new Uint8Array(r.data));
		const at = (i: number) => [
			...img.rgb.subarray(3 * img.indices[i], 3 * img.indices[i] + 3),
			img.alpha[img.indices[i]]
		];
		expect(at(0)).toEqual([...SNOW_NOW_COLORS_DARK.snow]);
		expect(at(1)[3]).toBe(0); // water clear
	});

	it('fails (nothing drawn) where no satellite has data', async () => {
		const comp = createSnowCompositor((await mockGibs({})).fetcher);
		await expect(
			loadSnowTile({ url: `gibs-snow://light/${DAY}/5/1/1` }, new AbortController(), comp)
		).rejects.toThrow();
	});
});

describe('snowSeenAt', () => {
	// a place at pixel 0 of its zoom-8 tile, so the 2×1 mock tiles cover it
	const lon = -180;
	const lat = 0;
	it('says what was seen and on which day', async () => {
		const g = await mockGibs({ [`${N20}/${D0}`]: [C, C], [`${AQUA}/${D1}`]: [S, S] });
		expect(await snowSeenAt(lon, lat, DAY, createSnowCompositor(g.fetcher))).toEqual({
			what: 'snow',
			day: D1
		});
		// the finest tiles
		expect(g.tiles()[0]).toContain('Level8/8/');
	});

	it('is unknown when clouds hid the ground all three days, and water on water', async () => {
		const cloudy = await mockGibs({ [`${N20}/${D0}`]: [C, C] });
		expect(await snowSeenAt(lon, lat, DAY, createSnowCompositor(cloudy.fetcher))).toEqual({
			what: 'unknown',
			day: null
		});
		const sea = await mockGibs({ [`${N20}/${D0}`]: [O, O] });
		expect((await snowSeenAt(lon, lat, DAY, createSnowCompositor(sea.fetcher))).what).toBe('water');
	});
});

describe('wording', () => {
	const now = new Date('2026-12-10T10:00:00Z');
	it('names the days of the composite', () => {
		expect(snowRangeLabel('2026-12-09')).toBe('7–9 Dec');
		expect(snowRangeLabel('2026-12-01')).toBe('29 Nov–1 Dec');
	});

	it('says how old a clear view is', () => {
		expect(daysAgoLabel('2026-12-09', now)).toBe('yesterday');
		expect(daysAgoLabel('2026-12-07', now)).toBe('3 days ago');
		expect(snowSeenLine({ what: 'snow', day: '2026-12-08' }, '2026-12-09', now)).toBe(
			'Seen clear 2 days ago, 8 Dec.'
		);
		expect(snowSeenLine({ what: 'unknown', day: null }, '2026-12-09', now)).toBe(
			'Clouds or darkness hid the ground on all of 7–9 Dec.'
		);
	});
});
