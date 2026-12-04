/**
 * The "Snow animation" switch on the map also governs the snow behind the text pages.
 * The map stores 'off' under this key when it is switched off and removes the key when on.
 */
export const SNOW_STORAGE_KEY = 'wx-snow-animation';

/** On unless switched off; also on when storage can't be read (private mode, blocked). */
export function snowAnimationOn(storage: Pick<Storage, 'getItem'> | undefined): boolean {
	try {
		return storage?.getItem(SNOW_STORAGE_KEY) !== 'off';
	} catch {
		return true;
	}
}
