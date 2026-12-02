// A FAKE Christmas forecast in the contract v1.7 format (forecast/forecast.json, tiles and the
// member-count grid), for the fixtures. mode: 'ok' (a run covering 24-26 Dec) or 'pending'.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const MEMBERS = 50;
const FC_RES = 0.25;
const FC_NX = 1440;
const FC_NY = 721;
const RULE_SHIFT = { christmas_day: 0, all_three_days: 2, any_day: -1.5, snowfall: -3 };

/** Members with snow at a place: made up, snowier to the north and east. */
export function fakeCount(lon, lat, rule, cm) {
	const x = (lat - 47 - RULE_SHIFT[rule] - (cm > 1 ? 1.5 : 0) + (lon - 5) * 0.08) / 6;
	return Math.round(MEMBERS * Math.min(1, Math.max(0, x)));
}

/**
 * @param {object} o
 * @param {string} o.out data folder
 * @param {'ok'|'pending'} o.mode
 * @param {{id: string, cm: number, suffix: string}[]} o.thresholds
 * @param {(fn: (lon: number, lat: number) => number) => unknown} o.grid builds a fixture grid
 *   from a value function of the 0.1° cell centre
 * @param {(id: string, grid: unknown, cmap: string, dir: string) => string} o.writeLayer
 * @param {(lon: number, lat: number) => boolean} o.isLand whether the 0.1° fixture cell is land
 */
/** Fixture glacier: the Aletsch area in the Alps, where the model's snow never melts. */
const fakeGlacier = (lon, lat) => lat >= 46.25 && lat <= 46.75 && lon >= 7.75 && lon <= 8.25;

export function writeFakeForecast({ out, mode, thresholds, grid, writeLayer, isLand }) {
	const ok = mode === 'ok';
	mkdirSync(path.join(out, 'forecast', 'tiles'), { recursive: true });
	const layers = [];
	const bands = [];
	const cmOf = (tid) => thresholds.find((t) => t.id === tid)?.cm ?? 1;
	const add = (id, rule, threshold) => {
		const cm = threshold ? cmOf(threshold) : 1;
		const url = writeLayer(
			id,
			grid((lon, lat) => (100 * fakeCount(lon, lat, rule, cm)) / MEMBERS),
			'probability',
			'forecast/tiles'
		);
		bands.push({ definition: rule, threshold });
		const layer = { id, kind: 'forecast', definition: rule, threshold, url };
		return { ...layer, colormap: 'probability', minzoom: 0, maxzoom: 6 };
	};
	const doc = {
		format: 'wx-forecast-v1',
		status: mode,
		season: 2026,
		days: ['2026-12-24', '2026-12-25', '2026-12-26'],
		instants_utc: [0, 6, 12, 18],
		built: ok ? '2026-12-12T09:00:00Z' : '2026-12-02T09:00:00Z',
		run: {
			model: 'ECMWF IFS ENS',
			time: ok ? '2026-12-12T00:00:00Z' : '2026-12-02T00:00:00Z',
			reaches: ok ? '2026-12-27T00:00:00Z' : '2026-12-17T00:00:00Z',
			resolution_deg: FC_RES,
			...(ok ? { members: MEMBERS } : {})
		},
		normal_window: '1996_2025',
		available_from: ok
			? {}
			: {
					christmas_day: '2026-12-11',
					all_three_days: '2026-12-12',
					any_day: '2026-12-12',
					snowfall: '2026-12-12'
				},
		attribution:
			'FIXTURE FORECAST: fake values. Real ones: ECMWF open data (IFS ensemble), CC BY 4.0.',
		layers
	};
	if (ok) {
		for (const d of ['christmas_day', 'all_three_days', 'any_day'])
			for (const t of thresholds) layers.push(add(`forecast__${d}${t.suffix}`, d, t.id));
		doc.snowfall = {
			rule: 'any_day',
			amount_mm_we: 2,
			layer: add('forecast__snowfall', 'snowfall', null)
		};
		bands.push({ definition: 'glacier', threshold: null });
		const bytes = new Uint8Array(bands.length * FC_NX * FC_NY).fill(255);
		for (let j = 0; j < FC_NY; j++)
			for (let i = 0; i < FC_NX; i++) {
				const lon = -180 + FC_RES * i;
				const lat = 90 - FC_RES * j;
				if (!isLand(lon, lat)) continue;
				bands.forEach((b, n) => {
					const cm = b.threshold ? cmOf(b.threshold) : 1;
					bytes[(n * FC_NY + j) * FC_NX + i] =
						b.definition === 'glacier'
							? Number(fakeGlacier(lon, lat))
							: fakeGlacier(lon, lat) && b.definition !== 'snowfall'
								? MEMBERS
								: fakeCount(lon, lat, b.definition, cm);
				});
			}
		writeFileSync(path.join(out, 'forecast', 'grid.bin.gz'), gzipSync(bytes, { level: 9 }));
		doc.grid = {
			url: 'forecast/grid.bin.gz',
			format: 'wx-fcgrid-v1',
			res: FC_RES,
			nx: FC_NX,
			ny: FC_NY,
			lon0: -180,
			lat0: 90,
			nodata: 255,
			bands
		};
	}
	writeFileSync(path.join(out, 'forecast', 'forecast.json'), JSON.stringify(doc, null, '\t'));
	const n = layers.length + (doc.snowfall ? 1 : 0);
	console.log(`  forecast/forecast.json  ${mode}, ${n} layers`);
}
