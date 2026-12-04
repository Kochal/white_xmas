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

/**
 * "Snow falling": 2 mm water equivalent of snowfall in the data, matched at weather stations to
 * about 1 cm of fresh snow (see the methodology's station check).
 */
export function snowfallPhrase(): string {
	return 'at least about 1 cm of fresh snow on Dec 24, 25 or 26';
}
