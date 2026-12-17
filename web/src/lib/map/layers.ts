/**
 * Which map layer to show for the controls' selection (definition, kind, period), and
 * which options the controls offer. Only layers listed in the manifest are offered.
 * Future has two views (contract v1.2): projected probability and change vs today.
 * Layers belong to a threshold (contract v1.5): calibrated (default) or raw ERA5-Land.
 */
import {
	defaultDefinition,
	defaultThreshold,
	type Layer,
	type LayerKind,
	type Manifest,
	type Window
} from '#lib/data/manifest.ts';

/** A map view: a layer kind, the forecast's normal view, or the satellite snow cover
 * ("Snow now", not from the data bundle: see satellite.ts). */
export type TabKind = LayerKind | 'forecast_normal' | 'snow_now';

export interface Selection {
	definition: string;
	kind: TabKind;
	/** window id (probability, trend), "<from>__<to>" (change) or a warming level (projection) */
	period: string;
	/** threshold id (contract v1.5) */
	threshold: string;
}

export interface Option {
	value: string;
	label: string;
}

export const KIND_LABELS: Record<TabKind, string> = {
	probability: 'Historical',
	change: 'Change',
	trend: 'Trend',
	projection: 'Future',
	projection_change: 'Future',
	forecast: 'This Christmas',
	forecast_normal: 'This Christmas',
	snow_now: 'Snow now'
};

/** The two views under the Future tab (contract v1.2). */
export const FUTURE_MODE_LABELS = {
	projection: 'Projected chance',
	projection_change: 'Change vs today'
} as const;
export type FutureMode = keyof typeof FUTURE_MODE_LABELS;

const KIND_ORDER: TabKind[] = [
	'probability',
	'change',
	'trend',
	'projection',
	'forecast',
	'snow_now'
];

/** The warming level the Future tab opens at, when the data has it (°C above pre-industrial). */
export const DEFAULT_WARMING_LEVEL = 2;

export const isFuture = (k: TabKind): k is FutureMode =>
	k === 'projection' || k === 'projection_change';

/**
 * The two views under the This Christmas tab (contract v1.7): this year's forecast and the
 * 1996–2025 normal of the same rule and threshold, to compare with the usual odds.
 */
export type ForecastMode = 'forecast' | 'forecast_normal';
export const isForecast = (k: TabKind): k is ForecastMode =>
	k === 'forecast' || k === 'forecast_normal';

/** Forecast variables (the This Christmas tab's "period"). */
export const FORECAST_VARIABLE_LABELS = {
	depth: 'Snow on the ground',
	snowfall: 'Snow falling'
} as const;

/** The normal layer shown beside the forecast: probability in the forecast's normal window,
 * or the snowfall normal (kind 'snowfall_normal', once the data has it). */
function normalLayer(m: Manifest, variable: string, definition: string, threshold: string) {
	const w = m.forecast?.normal_window;
	if (!w) return null;
	if (variable === 'snowfall')
		return (
			m.layers.find(
				(l) => l.kind === 'probability' && l.definition === 'snowfall' && l.window === w
			) ?? null
		);
	return (
		m.layers.find(
			(l) =>
				l.kind === 'probability' &&
				l.definition === definition &&
				l.threshold === threshold &&
				l.window === w
		) ?? null
	);
}

/** Forecast views for a variable: the forecast, and the normal when the data has one for this
 * rule and threshold (the raw threshold, say, may have a normal map for Christmas Day only). */
export function forecastModes(
	m: Manifest,
	variable: string,
	definition: string,
	threshold: string
): ForecastMode[] {
	if (!m.forecast) return [];
	const hasNormal = !!normalLayer(m, variable, definition, threshold);
	return hasNormal ? ['forecast', 'forecast_normal'] : ['forecast'];
}

const matches = (l: Layer, definition?: string, threshold?: string) =>
	(definition === undefined || l.definition === definition) &&
	(threshold === undefined || l.threshold === threshold);

/**
 * Future views with at least one layer, when the manifest says projections are available.
 * Projections exist only for the default threshold, so a raw threshold gets none.
 */
export function futureModes(m: Manifest, definition?: string, threshold?: string): FutureMode[] {
	if (!m.projections.available) return [];
	return (['projection', 'projection_change'] as const).filter((k) =>
		m.layers.some((l) => l.kind === k && matches(l, definition, threshold))
	);
}

/**
 * Whether a threshold has any map layer for a definition (raw: Snow on Christmas Day only).
 * Forecast layers count only under the This Christmas tab, and only there.
 */
export function thresholdHasLayers(
	m: Manifest,
	threshold: string,
	definition: string,
	kind?: TabKind
): boolean {
	const forecastTab = !!kind && isForecast(kind);
	return m.layers.some(
		(l) => (l.kind === 'forecast') === forecastTab && matches(l, definition, threshold)
	);
}

/**
 * The tabs the controls offer. `projection` stands for the Future tab, which also covers
 * `projection_change` layers. With a definition, Future is offered only when that definition
 * has projection layers (contract v1: Snow on Christmas Day only). Snow now is always offered.
 */
export function availableKinds(m: Manifest, definition?: string, threshold?: string): TabKind[] {
	return KIND_ORDER.filter((k) =>
		k === 'projection'
			? futureModes(m, definition, threshold).length > 0
			: k === 'forecast'
				? !!m.forecast
				: k === 'snow_now'
					? true
					: m.layers.some((l) => l.kind === k && matches(l, undefined, threshold))
	);
}

const WINDOW_RANK: Record<string, number> = { full: 0, normal: 1, decade: 2 };

function windowSort(a: Window, b: Window): number {
	const r = (WINDOW_RANK[a.kind] ?? 3) - (WINDOW_RANK[b.kind] ?? 3);
	if (r !== 0) return r;
	return b.end - a.end || b.start - a.start;
}

function windowLabel(m: Manifest, id: string): string {
	return m.windows.find((w) => w.id === id)?.label ?? id.replace('_', '–');
}

function layerPeriod(l: Layer): string {
	switch (l.kind) {
		case 'probability':
		case 'trend':
			return l.window;
		case 'change':
			return `${l.from}__${l.to}`;
		case 'projection':
		case 'projection_change':
			return String(l.warming_level);
		case 'forecast':
			return l.variable;
	}
}

export function periodOptions(
	m: Manifest,
	kind: TabKind,
	definition: string,
	threshold: string = defaultThreshold(m).id
): Option[] {
	if (kind === 'snow_now') return [];
	if (isForecast(kind)) {
		const f = m.forecast;
		if (!f) return [];
		// pending: both variables, so the tab can say when each comes into range
		const vars = (['depth', 'snowfall'] as const).filter(
			(v) =>
				f.status === 'pending' ||
				(v === 'depth' ? true : f.layers.some((l) => l.variable === 'snowfall')) ||
				'snowfall' in f.available_from
		);
		return vars
			.filter(
				(v) =>
					kind === 'forecast' ||
					forecastModes(m, v, definition, threshold).includes('forecast_normal')
			)
			.map((v) => ({ value: v, label: FORECAST_VARIABLE_LABELS[v] }));
	}
	const layers = m.layers.filter((l) => l.kind === kind && matches(l, definition, threshold));
	if (kind === 'probability' || kind === 'trend') {
		const ids = new Set(layers.map(layerPeriod));
		return m.windows
			.filter((w) => ids.has(w.id))
			.sort(windowSort)
			.map((w) => ({ value: w.id, label: w.label }));
	}
	if (kind === 'change') {
		return layers.map((l) => {
			const c = l as Extract<Layer, { kind: 'change' }>;
			return {
				value: layerPeriod(l),
				label: `${windowLabel(m, c.from)} → ${windowLabel(m, c.to)}`
			};
		});
	}
	// projection, projection_change: follow the manifest's warming-level order. The label
	// stays short; `approx` is derived and may be long (contract v1.3), so it's shown apart.
	const levels = new Set(layers.map((l) => Number(layerPeriod(l))));
	return m.projections.warming_levels
		.filter((w) => levels.has(w.gwl))
		.map((w) => ({ value: String(w.gwl), label: w.label }));
}

/** When a warming level is reached ("around the 2040s"), or '' if unknown. */
export function warmingLevelNote(m: Manifest, period: string): string {
	return m.projections.warming_levels.find((w) => String(w.gwl) === period)?.approx ?? '';
}

/** Fills in defaults and snaps invalid values to valid ones. */
export function normalizeSelection(m: Manifest, partial: Partial<Selection>): Selection {
	const definition = m.definitions.some((d) => d.id === partial.definition)
		? partial.definition!
		: defaultDefinition(m).id;
	// a threshold without map layers for this definition falls back to the default
	const fallback = defaultThreshold(m).id;
	const threshold =
		partial.threshold &&
		m.thresholds.some((t) => t.id === partial.threshold) &&
		(thresholdHasLayers(m, partial.threshold, definition, partial.kind) ||
			// a pending forecast has no layers yet: any threshold may be chosen
			(!!partial.kind && isForecast(partial.kind) && m.forecast?.status === 'pending'))
			? partial.threshold
			: fallback;
	const kinds = availableKinds(m, undefined, threshold);
	const modes = futureModes(m, definition, threshold);
	let kind: TabKind;
	if (partial.kind && isForecast(partial.kind) && m.forecast) {
		const fm = forecastModes(
			m,
			partial.period === 'snowfall' ? 'snowfall' : 'depth',
			definition,
			threshold
		);
		kind = fm.includes(partial.kind) ? partial.kind : 'forecast';
	} else if (partial.kind && isFuture(partial.kind) && modes.length) {
		kind = modes.includes(partial.kind) ? partial.kind : modes[0];
	} else {
		kind =
			partial.kind &&
			kinds.includes(partial.kind) &&
			!isFuture(partial.kind) &&
			!isForecast(partial.kind)
				? partial.kind
				: (kinds[0] ?? 'probability');
	}
	const opts = periodOptions(m, kind, definition, threshold);
	let period = partial.period ?? '';
	if (!opts.some((o) => o.value === period)) {
		const preferred =
			kind === 'probability'
				? opts.find((o) => m.windows.find((w) => w.id === o.value)?.kind === 'normal')
				: isFuture(kind)
					? opts.find((o) => Number(o.value) === DEFAULT_WARMING_LEVEL)
					: undefined;
		period = (preferred ?? opts[0])?.value ?? '';
	}
	return { definition, kind, period, threshold };
}

export function resolveLayer(m: Manifest, sel: Selection): Layer | null {
	if (sel.kind === 'snow_now') return null;
	if (sel.kind === 'forecast_normal')
		return normalLayer(m, sel.period, sel.definition, sel.threshold);
	if (sel.kind === 'forecast')
		return (
			m.layers.find(
				(l) =>
					l.kind === 'forecast' &&
					l.variable === sel.period &&
					(sel.period === 'snowfall' ||
						(l.definition === sel.definition && l.threshold === sel.threshold))
			) ?? null
		);
	return (
		m.layers.find(
			(l) =>
				l.kind === sel.kind &&
				l.definition === sel.definition &&
				l.threshold === sel.threshold &&
				(isFuture(sel.kind)
					? Math.abs(Number(layerPeriod(l)) - Number(sel.period)) < 1e-9
					: layerPeriod(l) === sel.period)
		) ?? null
	);
}
