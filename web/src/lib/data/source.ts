/**
 * One entry point for all data the site reads, with caching: the manifest, the point
 * index and tiles, projection tiles, places and regions.
 */
import { LruCache } from './cache';
import { cellCentre, cellOf, tileOf, type Cell, type TileAddress } from './grid';
import {
	forecastAt,
	fetchForecastGrid,
	loadForecast,
	type ForecastCount,
	type ForecastGrid
} from './forecast';
import { loadManifest, withForecast, type Manifest } from './manifest';
import { fetchPlacesFile, type Place, type PlacesMeta } from './places';
import {
	cellHistory,
	cellProjection,
	fetchPointIndex,
	fetchPointTile,
	fetchProjTile,
	maybeGunzip,
	type CellHistory,
	type PointTile,
	type ProjTile,
	type ProjectedProbability
} from './points';
import { loadRegions, type Region } from './regions';

export type LookupStatus = 'ok' | 'ocean' | 'outside';

export interface CellLookup {
	/** The cell the data comes from (may be a nearby land cell for a coastal place). */
	cell: Cell;
	centre: { lon: number; lat: number };
	tile: TileAddress;
	/** 'outside': no point tile covers it; 'ocean': all nodata. */
	status: LookupStatus;
	history: CellHistory | null;
	/** Per warming level (manifest order), when projections are available. */
	projection: ProjectedProbability[] | null;
	/** True when a neighbouring land cell was used instead of the requested one. */
	moved: boolean;
	/** Forecast member counts at this place (contract v1.7), when a forecast is published. */
	forecast: ForecastCount[] | null;
	/** True when the forecast comes from a nearby land node (the model has sea at this one). */
	forecastMoved: boolean;
	/** Usual chance (%) of snow falling on Dec 24–26 in this cell (contract v1.8), or null. */
	snowfallNormal: number | null;
}

/** How many 0.25° forecast nodes away a coastal place may take its forecast from. */
export const FORECAST_NEAREST_LAND = 2;

export class DataSource {
	#tiles = new LruCache<string, Promise<PointTile>>(32);
	#proj = new LruCache<string, Promise<ProjTile>>(32);
	#index: Promise<Set<string>> | null = null;
	#places: Promise<{ places: Place[]; meta: PlacesMeta }> | null = null;
	#regions: Promise<Region[]> | null = null;
	#forecastGrid: Promise<ForecastGrid> | null = null;
	#snowfallGrid: Promise<Uint8Array> | null = null;

	constructor(
		readonly base: string,
		readonly manifest: Manifest,
		private readonly fetchFn: typeof fetch = (...args) => fetch(...args)
	) {}

	static async open(base: string, fetchFn?: typeof fetch): Promise<DataSource> {
		const f = fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
		// the forecast is optional: loadForecast resolves to null when it is absent or broken
		const [m, fc] = await Promise.all([loadManifest(base, f), loadForecast(base, f)]);
		return new DataSource(base, withForecast(m, fc), f);
	}

	/** Absolute or base-relative URL of a manifest-relative path. */
	url(path: string): string {
		return /^[a-z]+:\/\//i.test(path) ? path : `${this.base}/${path}`;
	}

	pointIndex(): Promise<Set<string>> {
		this.#index ??= fetchPointIndex(this.base, this.manifest.points.index, this.fetchFn).then(
			(i) => new Set(i.tiles)
		);
		this.#index.catch(() => (this.#index = null));
		return this.#index;
	}

	pointTile(key: string): Promise<PointTile> {
		return this.#tiles.getOrLoad(key, () => fetchPointTile(this.base, key, this.fetchFn));
	}

	projTile(tx: number, ty: number): Promise<ProjTile> | null {
		const p = this.manifest.projections;
		if (!p.available || !p.points?.path) return null;
		const path = p.points.path;
		return this.#proj.getOrLoad(`${tx}_${ty}`, () =>
			fetchProjTile(this.base, path, tx, ty, this.fetchFn)
		);
	}

	places(): Promise<{ places: Place[]; meta: PlacesMeta }> {
		this.#places ??= fetchPlacesFile(this.base, this.manifest.places, this.fetchFn);
		this.#places.catch(() => (this.#places = null));
		return this.#places;
	}

	regions(): Promise<Region[]> {
		this.#regions ??= loadRegions(this.base, this.manifest.regions, this.fetchFn);
		this.#regions.catch(() => (this.#regions = null));
		return this.#regions;
	}

	/** The snowfall normal grid (contract v1.8), fetched once on first use. */
	snowfallGrid(): Promise<Uint8Array> | null {
		const g = this.manifest.snowfall?.grid;
		if (!g) return null;
		this.#snowfallGrid ??= (async () => {
			const url = `${this.base}/${g.url}`;
			const res = await this.fetchFn(url);
			if (!res.ok) throw new Error(`could not load ${url} (HTTP ${res.status})`);
			const bytes = await maybeGunzip(new Uint8Array(await res.arrayBuffer()));
			if (bytes.length !== g.nx * g.ny) throw new Error(`${url}: wrong size`);
			return bytes;
		})();
		this.#snowfallGrid.catch(() => (this.#snowfallGrid = null));
		return this.#snowfallGrid;
	}

	forecastGrid(): Promise<ForecastGrid> | null {
		const g = this.manifest.forecast?.grid;
		if (!g) return null;
		this.#forecastGrid ??= fetchForecastGrid(this.base, g, this.fetchFn);
		this.#forecastGrid.catch(() => (this.#forecastGrid = null));
		return this.#forecastGrid;
	}

	async #cellAt(cell: Cell): Promise<{ tile: TileAddress; history: CellHistory | null }> {
		const tile = tileOf(cell);
		const index = await this.pointIndex();
		if (!index.has(tile.key)) return { tile, history: null };
		const t = await this.pointTile(tile.key);
		return { tile, history: cellHistory(t, tile.ci, tile.cj) };
	}

	/**
	 * Looks up the cell containing a coordinate. With `nearestLand` > 0, an ocean or
	 * nodata cell falls back to the nearest land cell within that many cells, the same
	 * rule the pipeline uses for places.
	 */
	async lookup(lon: number, lat: number, opts: { nearestLand?: number } = {}): Promise<CellLookup> {
		const requested = cellOf(lon, lat);
		let cell = requested;
		let { tile, history } = await this.#cellAt(cell);
		let moved = false;
		const radius = opts.nearestLand ?? 0;
		if ((!history || history.ocean) && radius > 0) {
			const candidates: { cell: Cell; d: number }[] = [];
			for (let dj = -radius; dj <= radius; dj++)
				for (let di = -radius; di <= radius; di++) {
					if (di === 0 && dj === 0) continue;
					const j = requested.j + dj;
					if (j < 0 || j > 1800) continue;
					candidates.push({
						cell: { i: (requested.i + di + 3600) % 3600, j },
						d: di * di + dj * dj
					});
				}
			candidates.sort((a, b) => a.d - b.d);
			for (const c of candidates) {
				const r = await this.#cellAt(c.cell);
				if (r.history && !r.history.ocean) {
					({ tile, history } = r);
					cell = c.cell;
					moved = true;
					break;
				}
			}
		}
		const status: LookupStatus = !history ? 'outside' : history.ocean ? 'ocean' : 'ok';
		let projection: ProjectedProbability[] | null = null;
		if (status === 'ok') {
			const pt = this.projTile(tile.tx, tile.ty);
			if (pt) {
				try {
					projection = cellProjection(await pt, tile.ci, tile.cj);
				} catch {
					projection = null; // projections are optional; the panel just omits them
				}
			}
		}
		const centre = cellCentre(cell);
		let forecast: ForecastCount[] | null = null;
		let forecastMoved = false;
		const fg = status === 'ok' ? this.forecastGrid() : null;
		if (fg) {
			try {
				// 2 nodes = 0.5°: enough for coasts and lake shores the model counts as water
				({ counts: forecast, moved: forecastMoved } = forecastAt(
					await fg,
					centre.lon,
					centre.lat,
					FORECAST_NEAREST_LAND
				));
			} catch {
				forecast = null; // the forecast is optional; the panel just omits it
			}
		}
		let snowfallNormal: number | null = null;
		const sg = status === 'ok' ? this.snowfallGrid() : null;
		const sgi = this.manifest.snowfall?.grid;
		if (sg && sgi) {
			try {
				const v = (await sg)[cell.j * sgi.nx + cell.i];
				snowfallNormal = v === sgi.nodata ? null : v;
			} catch {
				snowfallNormal = null; // optional, like the forecast
			}
		}
		return {
			cell,
			centre,
			tile,
			status,
			history: status === 'ok' ? history : null,
			projection,
			moved,
			forecast,
			forecastMoved,
			snowfallNormal
		};
	}
}
