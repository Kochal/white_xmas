/**
 * The "Snow animation" switch on the map also governs the snow behind the text pages.
 * The map stores 'off' under its key when it is switched off and removes the key when on.
 */
import { SNOW_STORAGE_KEY } from '#lib/map/snow.ts';

export { SNOW_STORAGE_KEY };

/** On unless switched off; also on when storage can't be read (private mode, blocked). */
export function snowAnimationOn(storage: Pick<Storage, 'getItem'> | undefined): boolean {
	try {
		return storage?.getItem(SNOW_STORAGE_KEY) !== 'off';
	} catch {
		return true;
	}
}
