/**
 * "Use my location": the browser's geolocation, asked for only after a click. The position
 * stays in the page: it is not sent anywhere and not written into the shareable URL.
 */

export interface Position {
	lat: number;
	lon: number;
}

/** Offered only where the browser can ask: a secure context with the Geolocation API. */
export function canLocate(
	w: { isSecureContext?: boolean; navigator?: { geolocation?: unknown } } | undefined = globalThis
): boolean {
	return !!w && w.isSecureContext === true && !!w.navigator?.geolocation;
}

/** A short reason for the inline "Location not available: …" message. */
export function locateErrorText(e: { code?: number } | unknown): string {
	const code = (e as { code?: number } | null)?.code;
	if (code === 1) return 'permission was denied.';
	if (code === 3) return 'the browser took too long to answer.';
	return 'the browser could not determine your position.';
}

export function locate(timeoutMs = 15_000): Promise<Position> {
	return new Promise((resolve, reject) =>
		navigator.geolocation.getCurrentPosition(
			(p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
			reject,
			{ enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 10 * 60_000 }
		)
	);
}

/**
 * What "Use my location" keeps out of the shareable URL.
 *
 * - `at=`/`place=`: while the selection is the located point. A map click or a search pick
 *   replaces it, and closing the panel removes it.
 * - `map=`: decided by where the camera is, not by who moved it (a zoom keeps the centre on the
 *   position). For the rest of the visit, a centre within {@link NEAR_DEG} of the located point
 *   is left out, and any other centre is written at one decimal (about 10 km).
 */
export interface LocatePrivacy {
	/** The position from the browser, kept only in this page. */
	point: Position | null;
	hideAt: boolean;
}

export const NOT_LOCATED: LocatePrivacy = { point: null, hideAt: false };

/** A centre this close to the located point (in degrees, longitude scaled by latitude) is left out. */
export const NEAR_DEG = 0.25;

export type PrivacyEvent =
	{ kind: 'located'; point: Position } | { kind: 'map-click' | 'search-pick' | 'close' };

export function nextPrivacy(p: LocatePrivacy, e: PrivacyEvent): LocatePrivacy {
	if (e.kind === 'located') return { point: e.point, hideAt: true };
	return p.hideAt ? { ...p, hideAt: false } : p;
}

/** The map view the URL may carry, or undefined to leave `map=` out. */
export function shareableView<V extends Position & { zoom: number }>(
	p: LocatePrivacy,
	view: V | undefined
): V | undefined {
	if (!view || !p.point) return view;
	const dLat = view.lat - p.point.lat;
	let dLon = Math.abs(view.lon - p.point.lon) % 360;
	if (dLon > 180) dLon = 360 - dLon;
	dLon *= Math.cos((p.point.lat * Math.PI) / 180);
	if (Math.hypot(dLat, dLon) < NEAR_DEG) return undefined;
	const coarse = (v: number) => Math.round(v * 10) / 10;
	return { ...view, lat: coarse(view.lat), lon: coarse(view.lon), zoom: coarse(view.zoom) };
}
