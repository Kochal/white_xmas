/**
 * The two headlines at the top of the place panel: this Christmas's forecast for snow on the
 * ground and for fresh snow falling on Dec 24–26, each beside its 1996–2025 normal. Without a
 * forecast for a place (not published yet, late, sea or glacier in the forecast model) the
 * normal takes the big number instead, with one line saying why.
 */
import { dayLabel, isOverdue, type Forecast, type ForecastCount } from '#lib/data/forecast.ts';

/**
 * A chance as a whole number: "<1%" and ">99%" at the ends rather than 0 or 100, since 50
 * forecast runs or 30 years cannot rule snow in or out. Null when there is no number.
 */
export function headlinePct(p: number | null | undefined): string | null {
	if (p === null || p === undefined || !Number.isFinite(p)) return null;
	const r = Math.round(p);
	if (r <= 0) return '<1%';
	if (r >= 100) return '>99%';
	return `${r}%`;
}

export interface Headline {
	/** The big number. */
	big: string;
	/** True when the big number is the forecast; false when it is the normal. */
	forecast: boolean;
	/** The normal beside a forecast ("Historically X%"), or null. */
	normal: string | null;
	/** Why there is no forecast here (only when `forecast` is false). */
	why: string | null;
}

export interface HeadlineInput {
	forecast: Forecast | null;
	/** The rule (definition id) of snow on the ground. */
	rule: string;
	/** Member counts at this place for that rule and threshold, and for snowfall. */
	depth: ForecastCount | null;
	snowfall: ForecastCount | null;
	/** The forecast model holds a glacier or ice sheet here. */
	glacier: boolean;
	/** 1996–2025 normals (%) of the same rule and threshold, and of snowfall. */
	depthNormal: number | null;
	snowfallNormal: number | null;
	now?: Date;
}

/** Why a variable has no forecast here, or null when it has one. */
function noForecast(
	f: Forecast | null,
	key: string,
	band: ForecastCount | null,
	glacier: boolean,
	now: Date
): string | null {
	if (!f) return 'The Christmas forecast is not published yet.';
	const from = f.available_from[key];
	if (from)
		return isOverdue(from, now)
			? `The forecast is late: it was due on ${dayLabel(from)}.`
			: `The forecast comes on ${dayLabel(from)}: forecasts reach only 15 days ahead.`;
	if (f.status !== 'ok' || !f.run.members) return 'The Christmas forecast is not published yet.';
	if (glacier) return 'Glacier in the forecast model: its snow says nothing about Christmas.';
	if (!band || band.count === null) return 'No forecast here: the forecast model sees only sea.';
	return null;
}

function headline(
	f: Forecast | null,
	key: string,
	band: ForecastCount | null,
	glacier: boolean,
	normal: number | null,
	now: Date
): Headline | null {
	const why = noForecast(f, key, band, glacier, now);
	const usual = headlinePct(normal);
	if (!why && f && band && band.count !== null) {
		const big = headlinePct((100 * band.count) / (f.run.members as number));
		if (big) return { big, forecast: true, normal: usual, why: null };
	}
	return usual ? { big: usual, forecast: false, normal: null, why } : null;
}

/** The two headlines; either is null when there is neither a forecast nor a normal. */
export function headlines(i: HeadlineInput): {
	depth: Headline | null;
	snowfall: Headline | null;
} {
	const now = i.now ?? new Date();
	return {
		depth: headline(i.forecast, i.rule, i.depth, i.glacier, i.depthNormal, now),
		snowfall: headline(i.forecast, 'snowfall', i.snowfall, false, i.snowfallNormal, now)
	};
}

/** "ECMWF forecast of 16 Dec" for the run under the headlines. */
export function runLine(f: Forecast): string {
	const model = f.run.model.split(/\s+/)[0] || 'Weather';
	return `${model} forecast of ${dayLabel(f.run.time)}`;
}
