/**
 * Shareable URL state in the query string:
 * `?def=<definition>&layer=<kind>&period=<period>&map=<zoom>/<lat>/<lon>&at=<lat>,<lon>&place=<name>`
 */
import type { Selection, TabKind } from '#lib/map/layers.ts';

export interface MapView {
	zoom: number;
	lat: number;
	lon: number;
}

export interface UrlState {
	view?: MapView;
	selection: Partial<Selection>;
	at?: { lat: number; lon: number };
	place?: string;
	/**
	 * The selection came from the browser's geolocation ("Use my location"): neither it nor the
	 * map centre (which flew there) goes into the URL, so a shared link never carries the
	 * visitor's position. A map click afterwards is an ordinary selection again.
	 */
	private?: boolean;
}

const KINDS: TabKind[] = [
	'probability',
	'change',
	'trend',
	'projection',
	'projection_change',
	'forecast',
	'forecast_normal'
];

const finite = (s: string | undefined) => {
	const n = Number(s);
	return s !== undefined && s.trim() !== '' && Number.isFinite(n) ? n : null;
};

export function parseUrlState(params: URLSearchParams): UrlState {
	const state: UrlState = { selection: {} };
	const def = params.get('def');
	if (def) state.selection.definition = def;
	const kind = params.get('layer') as TabKind | null;
	if (kind && KINDS.includes(kind)) state.selection.kind = kind;
	const period = params.get('period');
	if (period) state.selection.period = period;
	// `th` (the raw ERA5-Land threshold) is no longer offered: old links with th=raw open the
	// calibrated view, because the threshold stays unset and falls back to the default.

	const [z, la, lo] = (params.get('map') ?? '').split('/').map(finite);
	if (z !== null && la !== null && lo !== null && z >= 0 && z <= 22 && Math.abs(la) <= 85.06)
		state.view = { zoom: z, lat: la, lon: lo };

	const [alat, alon] = (params.get('at') ?? '').split(',').map(finite);
	if (alat !== null && alon !== null && Math.abs(alat) <= 90 && Math.abs(alon) <= 360)
		state.at = { lat: alat, lon: alon };

	const place = params.get('place');
	if (place && state.at) state.place = place.slice(0, 120);
	return state;
}

export function serializeUrlState(state: UrlState): string {
	const p = new URLSearchParams();
	const s = state.selection;
	if (s.definition) p.set('def', s.definition);
	if (s.kind) p.set('layer', s.kind);
	if (s.period) p.set('period', s.period);
	if (state.view && !state.private)
		p.set(
			'map',
			`${Number(state.view.zoom.toFixed(2))}/${state.view.lat.toFixed(4)}/${state.view.lon.toFixed(4)}`
		);
	if (state.at && !state.private)
		p.set('at', `${state.at.lat.toFixed(4)},${state.at.lon.toFixed(4)}`);
	if (state.at && state.place && !state.private) p.set('place', state.place);
	const qs = p.toString();
	return qs ? `?${qs}` : '';
}
