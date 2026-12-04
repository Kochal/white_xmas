import { describe, expect, it } from 'vitest';
import { plainDefinition, rulePhrase, snowfallAmount, snowfallPhrase } from './plain';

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

	it('names a rule inside a sentence without lowercasing proper nouns', () => {
		expect(rulePhrase('christmas_day', 'Snow on Christmas Day')).toBe('snow on Christmas Day');
		expect(rulePhrase('all_three_days', 'Snow on all three days (DWD)')).toBe(
			'snow on all three days'
		);
		expect(rulePhrase('any_day', 'x')).toBe('snow on any of the three days');
		expect(rulePhrase('new_rule', 'Frost in December (DWD)')).toBe('frost in December (DWD)');
	});

	it('names snow falling in centimetres of fresh snow, not mm water equivalent', () => {
		expect(snowfallPhrase(2)).toBe('at least about 1 cm of fresh snow on Dec 24, 25 or 26');
		expect(snowfallPhrase(2)).not.toMatch(/mm|water|UTC/);
		expect(snowfallAmount(2)).toBe('about 1 cm of fresh snow');
	});

	it('says only "a little fresh snow" for an amount not matched at stations', () => {
		expect(snowfallPhrase(1)).toBe('a little fresh snow on Dec 24, 25 or 26');
		expect(snowfallAmount(1.5)).toBe('a little fresh snow');
		expect(snowfallPhrase(undefined)).toBe('at least about 1 cm of fresh snow on Dec 24, 25 or 26');
	});
});
