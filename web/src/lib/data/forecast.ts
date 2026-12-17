/**
 * The Christmas forecast (contract v1.7, optional): `forecast/forecast.json`, its PMTiles and
 * the member-count grid `forecast/grid.bin.gz`. The pipeline refreshes them daily from the
 * newest ECMWF ensemble run; the rest of the web data does not change. Without the file the
 * site simply has no This Christmas tab.
 */
import { maybeGunzip } from './points';

export type ForecastVariable = 'depth' | 'snowfall';

export interface ForecastLayer {
	id: string;
	kind: 'forecast';
	/** depth: snow on the ground under a rule and threshold; snowfall: "snow falling" */
	variable: ForecastVariable;
	definition: string;
	/** threshold id for depth layers; '' for the snowfall layer, which has its own amount */
	threshold: string;
	url: string;
	colormap: string;
	minzoom?: number;
	maxzoom?: number;
}

export interface ForecastBand {
	definition: string;
	threshold: string | null;
}

export interface ForecastGridInfo {
	url: string;
	res: number;
	nx: number;
	ny: number;
	lon0: number;
	lat0: number;
	nodata: number;
	bands: ForecastBand[];
}

export interface Forecast {
	status: 'ok' | 'pending';
	season: number;
	days: string[];
	run: { model: string; time: string; reaches: string; members?: number };
	normal_window: string;
	/** definition id (or 'snowfall') → date it comes into range, for rules not covered yet */
	available_from: Record<string, string>;
	attribution: string;
	/** depth layers, then the snowfall layer */
	layers: ForecastLayer[];
	snowfall?: { rule: string; amount_mm_we: number };
	grid?: ForecastGridInfo;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** Appends the run as a version, so a browser never mixes files of two runs from its cache. */
const versioned = (url: string, run: string) =>
	`${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(run)}`;

function layerOf(raw: unknown, variable: ForecastVariable, run: string): ForecastLayer | null {
	if (!isObject(raw) || typeof raw.url !== 'string' || typeof raw.definition !== 'string')
		return null;
	return {
		...(raw as unknown as ForecastLayer),
		url: versioned(raw.url, run),
		kind: 'forecast',
		variable,
		threshold: typeof raw.threshold === 'string' ? raw.threshold : ''
	};
}

export function parseForecast(raw: unknown): Forecast | null {
	if (!isObject(raw) || raw.format !== 'wx-forecast-v1' || !isObject(raw.run)) return null;
	const status = raw.status === 'ok' ? 'ok' : 'pending';
	const run = String(raw.run.time ?? '');
	const layers = (Array.isArray(raw.layers) ? raw.layers : [])
		.map((l) => layerOf(l, 'depth', run))
		.filter((l): l is ForecastLayer => l !== null);
	let snowfall: Forecast['snowfall'];
	if (isObject(raw.snowfall)) {
		const l = layerOf(raw.snowfall.layer, 'snowfall', run);
		if (l) {
			layers.push(l);
			snowfall = {
				rule: String(raw.snowfall.rule ?? 'any_day'),
				amount_mm_we: Number(raw.snowfall.amount_mm_we ?? 2)
			};
		}
	}
	const g = raw.grid;
	const grid =
		isObject(g) && typeof g.url === 'string' && Array.isArray(g.bands)
			? ({ ...g, url: versioned(g.url, run) } as unknown as ForecastGridInfo)
			: undefined;
	return {
		status,
		season: Number(raw.season),
		days: Array.isArray(raw.days) ? (raw.days as string[]) : [],
		run: raw.run as Forecast['run'],
		normal_window: typeof raw.normal_window === 'string' ? raw.normal_window : '1996_2025',
		available_from: isObject(raw.available_from)
			? (raw.available_from as Record<string, string>)
			: {},
		attribution: typeof raw.attribution === 'string' ? raw.attribution : '',
		layers: status === 'ok' ? layers : [],
		snowfall: status === 'ok' ? snowfall : undefined,
		grid: status === 'ok' ? grid : undefined
	};
}

/** forecast.json, or null when it is absent or unreadable (the forecast is optional). */
export async function loadForecast(
	dataBase: string,
	fetchFn: typeof fetch = fetch
): Promise<Forecast | null> {
	try {
		const res = await fetchFn(`${dataBase}/forecast/forecast.json`, { cache: 'no-cache' });
		if (!res.ok) return null;
		return parseForecast(await res.json());
	} catch {
		return null;
	}
}

export interface ForecastGrid {
	info: ForecastGridInfo;
	bytes: Uint8Array;
}

export function decodeForecastGrid(bytes: Uint8Array, info: ForecastGridInfo): ForecastGrid {
	const n = info.bands.length * info.nx * info.ny;
	if (bytes.length !== n) throw new Error(`forecast grid: ${bytes.length} bytes, expected ${n}`);
	return { info, bytes };
}

export async function fetchForecastGrid(
	dataBase: string,
	info: ForecastGridInfo,
	fetchFn: typeof fetch = fetch
): Promise<ForecastGrid> {
	const url = `${dataBase}/${info.url}`;
	const res = await fetchFn(url, { cache: 'no-cache' });
	if (!res.ok) throw new Error(`could not load ${url} (HTTP ${res.status})`);
	return decodeForecastGrid(await maybeGunzip(new Uint8Array(await res.arrayBuffer())), info);
}

export interface ForecastCount extends ForecastBand {
	/** members with snow, or null at sea */
	count: number | null;
}

function nodeOf(g: ForecastGrid, lon: number, lat: number): { i: number; j: number } {
	const { nx, ny, res, lon0, lat0 } = g.info;
	const j = Math.min(ny - 1, Math.max(0, Math.round((lat0 - lat) / res)));
	const i = (((Math.round((lon - lon0) / res) % nx) + nx) % nx) | 0;
	return { i, j };
}

function countsAtNode(g: ForecastGrid, i: number, j: number): ForecastCount[] {
	const { nx, ny, nodata, bands } = g.info;
	return bands.map((b, k) => {
		const v = g.bytes[(k * ny + j) * nx + i];
		return { ...b, count: v === nodata ? null : v };
	});
}

/** Member counts of every band at the grid node nearest to a coordinate. */
export function countsAt(g: ForecastGrid, lon: number, lat: number): ForecastCount[] {
	const { i, j } = nodeOf(g, lon, lat);
	return countsAtNode(g, i, j);
}

export interface ForecastAt {
	counts: ForecastCount[];
	/** True when a neighbouring land node was used because the model has sea at the nearest one. */
	moved: boolean;
}

/**
 * Member counts at the nearest node; when the forecast model has sea there (coasts and big
 * lakes, where its land fraction is under a half), the nearest land node within
 * `nearestLand` nodes instead, like the ERA5-Land lookup does for coastal places.
 */
export function forecastAt(g: ForecastGrid, lon: number, lat: number, nearestLand = 0): ForecastAt {
	const { nx, ny, nodata } = g.info;
	const { i, j } = nodeOf(g, lon, lat);
	const here = countsAtNode(g, i, j);
	const isLand = (ii: number, jj: number) => g.bytes[jj * nx + ii] !== nodata; // band 0
	if (isLand(i, j) || nearestLand <= 0) return { counts: here, moved: false };
	let best: { i: number; j: number; d: number } | null = null;
	for (let dj = -nearestLand; dj <= nearestLand; dj++)
		for (let di = -nearestLand; di <= nearestLand; di++) {
			const jj = j + dj;
			if (jj < 0 || jj >= ny) continue;
			const ii = (i + di + nx) % nx;
			const d = di * di + dj * dj;
			if (d > 0 && (!best || d < best.d) && isLand(ii, jj)) best = { i: ii, j: jj, d };
		}
	return best
		? { counts: countsAtNode(g, best.i, best.j), moved: true }
		: { counts: here, moved: false };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "11 Dec" for an ISO date. */
export function dayLabel(iso: string): string {
	const [, m, d] = iso.slice(0, 10).split('-').map(Number);
	return `${d} ${MONTHS[m - 1] ?? ''}`.trim();
}

/** "Forecast of 12 Dec" (the 00 UTC run), "Forecast of 12 Dec, midday run" (12 UTC). */
export function runLabel(f: Forecast): string {
	const hour = f.run.time.slice(11, 13);
	return `Forecast of ${dayLabel(f.run.time)}${hour && hour !== '00' ? ', midday run' : ''}`;
}

/** "31 of 50 runs (62%)" */
export function forecastSummary(count: number, members: number): string {
	return `${count} of ${members} runs (${Math.round((100 * count) / members)}%)`;
}

const DAY_MS = 86_400_000;

/**
 * True once the day a pending rule was due to come in range has passed: the forecast job has
 * not published since, so the page says the forecast is late rather than due on a past date.
 */
export function isOverdue(from: string, now: Date = new Date()): boolean {
	const due = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
	return Number.isFinite(due) && now.getTime() >= due + DAY_MS;
}

/** "from 11 Dec", or "late: it was due on 11 Dec" once that day has passed. */
export function dueText(from: string, now: Date = new Date()): string {
	return isOverdue(from, now) ? `late: it was due on ${dayLabel(from)}` : `from ${dayLabel(from)}`;
}

/**
 * How much to trust the forecast, from how far ahead the run looks: "12–14 days ahead, …",
 * or, from the frozen Christmas Eve run on, "Final forecast, made on Christmas Eve."
 */
export function leadNote(f: Forecast, rule = 'any_day', now: Date = new Date()): string {
	const run = Date.parse(f.run.time);
	const first = Date.parse(`${f.days[0]}T00:00:00Z`);
	const last = Date.parse(`${f.days[f.days.length - 1]}T00:00:00Z`);
	if (!Number.isFinite(run) || !Number.isFinite(first) || !Number.isFinite(last)) return '';
	if (run >= first) {
		return now.getTime() >= last + DAY_MS
			? 'Final forecast, made on Christmas Eve; Christmas is over.'
			: 'Final forecast, made on Christmas Eve.';
	}
	// the rule's own days, each counted to the last hour it needs: 18 UTC for the daily-mean
	// depth (00, 06, 12, 18 UTC), 00 UTC of the next day for the day's snowfall total
	const days =
		rule === 'christmas_day'
			? [f.days.find((d) => d.endsWith('-12-25')) ?? f.days[Math.min(1, f.days.length - 1)]]
			: f.days;
	const end = rule === 'snowfall' ? DAY_MS : 18 * 3_600_000;
	const lead = (d: string) => Math.floor((Date.parse(`${d}T00:00:00Z`) + end - run) / DAY_MS);
	const a = lead(days[0]);
	const b = lead(days[days.length - 1]);
	const ahead = a === b ? `${a} days ahead` : `${a}–${b} days ahead`;
	if (a >= 10) return `${ahead}, a forecast is only a little better than the usual odds.`;
	if (a >= 5) return `${ahead}, a forecast shifts the odds but can still change a lot.`;
	return `${ahead}, the forecast is fairly firm, though the model can still be off locally.`;
}
