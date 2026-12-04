/**
 * Plain words for the map, legend and place panel. The exact definitions (mm water equivalent,
 * UTC days, the 5 cm calibration in ERA5-Land) are on /methodology, which these link to.
 */

const RULES: Record<string, string> = {
	christmas_day: 'Snow on the ground on 25 December.',
	all_three_days: 'Snow on the ground on each of 24, 25 and 26 December.',
	any_day: 'Snow on the ground on at least one of 24, 25 or 26 December.'
};

/** One sentence for a rule; the data's own description for a rule the site doesn't know. */
export function plainDefinition(id: string, fallback: string): string {
	return RULES[id] ?? fallback;
}

const PHRASES: Record<string, string> = {
	christmas_day: 'snow on Christmas Day',
	all_three_days: 'snow on all three days',
	any_day: 'snow on any of the three days'
};

/** A rule inside a sentence ("The forecast for snow on Christmas Day comes …"). */
export function rulePhrase(id: string, label: string): string {
	return PHRASES[id] ?? label.charAt(0).toLowerCase() + label.slice(1);
}

/** The amount the station check matched to about 1 cm of fresh snow (methodology). */
const MATCHED_MM_WE = 2;

/** "about 1 cm of fresh snow" for the matched 2 mm water equivalent, else "a little fresh snow". */
export function snowfallAmount(mmWe: number | undefined): string {
	return (mmWe ?? MATCHED_MM_WE) === MATCHED_MM_WE
		? 'about 1 cm of fresh snow'
		: 'a little fresh snow';
}

/** "Snow falling" in a sentence: "at least about 1 cm of fresh snow on Dec 24, 25 or 26". */
export function snowfallPhrase(mmWe: number | undefined): string {
	const amount = snowfallAmount(mmWe);
	return `${amount.startsWith('about') ? 'at least ' : ''}${amount} on Dec 24, 25 or 26`;
}
