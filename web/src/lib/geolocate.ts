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
 * What "Use my location" keeps out of the shareable URL, and for how long.
 *
 * - `at=`/`place=`: while the selection is the located point; a map click or a search pick
 *   replaces it, closing the panel removes it.
 * - `map=`: the camera flew to the visitor's position, so the centre stays out of the URL until
 *   the camera moves for another reason: a pan or zoom by the visitor, or a search pick's flight
 *   once it has arrived. A map click or closing the panel doesn't move the camera, so `map=`
 *   stays out then too.
 */
export interface LocatePrivacy {
	hideAt: boolean;
	hideView: boolean;
	/** a search pick flies away: the next camera stop is no longer the located position */
	flyingAway: boolean;
}

export const NOT_LOCATED: LocatePrivacy = { hideAt: false, hideView: false, flyingAway: false };

export type PrivacyEvent = 'located' | 'map-click' | 'search-pick' | 'close' | 'user-move' | 'move';

export function nextPrivacy(p: LocatePrivacy, e: PrivacyEvent): LocatePrivacy {
	switch (e) {
		case 'located':
			return { hideAt: true, hideView: true, flyingAway: false };
		case 'map-click':
		case 'close':
			return { ...p, hideAt: false };
		case 'search-pick':
			return { hideAt: false, hideView: p.hideView, flyingAway: p.hideView };
		case 'user-move':
			return { hideAt: p.hideAt, hideView: false, flyingAway: false };
		case 'move':
			return p.flyingAway ? { ...p, hideView: false, flyingAway: false } : p;
	}
}
