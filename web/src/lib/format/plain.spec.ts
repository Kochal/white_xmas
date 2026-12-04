import { describe, expect, it } from 'vitest';
import { plainDefinition, snowfallPhrase } from './plain';

describe('plain dashboard wording', () => {
	it('describes each rule without the calibration jargon', () => {
		expect(plainDefinition('christmas_day', 'x')).toBe('Snow on the ground on 25 December.');
		expect(plainDefinition('all_three_days', 'x')).toBe(
			'Snow on the ground on each of 24, 25 and 26 December.'
		);
		expect(plainDefinition('any_day', 'x')).toBe(
			'Snow on the ground on at least one of 24, 25 or 26 December.'
		);
		// a rule the site doesn't know keeps the data's own text
		expect(plainDefinition('new_rule', 'From the data.')).toBe('From the data.');
	});

	it('names snow falling in centimetres of fresh snow, not mm water equivalent', () => {
		expect(snowfallPhrase()).toBe('at least about 1 cm of fresh snow on Dec 24, 25 or 26');
		expect(snowfallPhrase()).not.toMatch(/mm|water|UTC/);
	});
});
