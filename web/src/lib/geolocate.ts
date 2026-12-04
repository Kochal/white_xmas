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
