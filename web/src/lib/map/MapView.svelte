<script lang="ts">
	import { onMount } from 'svelte';
	import type { Colormap, Layer } from '#lib/data/manifest.ts';
	import type { MapView as View } from '#lib/url-state.ts';
	import { climateLayerBefore, slimBasemap, withClimateLayer } from './basemap.ts';
	import { SNOW_PROTOCOL, loadSnowTile, snowSource } from './satellite.ts';
	import { SnowOverlay } from './snowfall.ts';

	interface Props {
		dataBase: string;
		layer: Layer | null;
		/** Snow now: the day of satellite snow cover to show in place of the data layer. */
		snowDay?: string | null;
		view: View;
		selected: { lon: number; lat: number } | null;
		attribution: string;
		onselect: (lon: number, lat: number) => void;
		onviewchange: (view: View) => void;
		/** The map has loaded and can fly. */
		onready?: () => void;
		/** Snow falling on the map: the chance layer that drives it (null: no snow). */
		snow?: { layer: Layer; colormap: Colormap } | null;
	}

	let {
		dataBase,
		layer,
		snowDay = null,
		view,
		selected,
		attribution,
		onselect,
		onviewchange,
		onready,
		snow = null
	}: Props = $props();

	const STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/positron';
	const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
	const SOURCE = 'wx-layer';
	/** Plain background used when the basemap style can't be loaded, so the data still shows. */
	const fallbackStyle = (dark: boolean): import('maplibre-gl').StyleSpecification => ({
		version: 8,
		sources: {},
		layers: [
			{
				id: 'background',
				type: 'background',
				paint: { 'background-color': dark ? '#1b2230' : '#e6ebf1' }
			}
		]
	});

	let container: HTMLDivElement;
	let snowCanvas: HTMLCanvasElement;
	let snowOverlay = $state.raw<SnowOverlay | null>(null);
	let map = $state<import('maplibre-gl').Map | null>(null);
	let styleReady = $state(false);
	let failed = $state<string | null>(null);
	let basemapDown = $state(false);
	let basemapLoaded = false;
	let marker: import('maplibre-gl').Marker | null = null;
	let maplibre: typeof import('maplibre-gl') | null = null;

	function absolute(path: string): string {
		return new URL(`${dataBase}/${path}`, window.location.href).href;
	}

	/**
	 * Adds (or swaps) the data layer: the climate layer, or the satellite snow cover of
	 * `snow` (Snow now). A no-op when it already shows that.
	 */
	function applyLayer(m: import('maplibre-gl').Map, l: Layer | null, snow: string | null) {
		// the snow tiles are coloured for the theme (a lighter cloud grey on the dark map); a theme
		// switch reloads the style and comes back here, so the key changes and they load again
		const scheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
		const spec: import('maplibre-gl').RasterSourceSpecification | null = snow
			? snowSource(snow, scheme)
			: l
				? { type: 'raster', url: `pmtiles://${absolute(l.url)}`, tileSize: 256 }
				: null;
		const key = (s?: { url?: string; tiles?: string[] }) => s?.url ?? s?.tiles?.[0];
		const current = m.getSource(SOURCE) as { url?: string; tiles?: string[] } | undefined;
		if (current && spec && key(current) === key(spec) && m.getLayer(SOURCE)) return;
		if (m.getLayer(SOURCE)) m.removeLayer(SOURCE);
		if (m.getSource(SOURCE)) m.removeSource(SOURCE);
		if (!spec) return;
		m.addSource(SOURCE, spec);
		m.addLayer(
			{
				id: SOURCE,
				type: 'raster',
				source: SOURCE,
				paint: {
					// the snow tiles carry their own transparency (satellite.ts)
					'raster-opacity': snow ? 1 : 0.82,
					'raster-resampling': 'nearest',
					// no fade for visitors who ask for less motion
					'raster-fade-duration': matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150
				}
			},
			climateLayerBefore(m.getStyle().layers)
		);
	}

	/**
	 * Resolves once the page has loaded and painted. MapLibre (~1 MB) is fetched only then,
	 * so its download never competes with the first paint on slow connections.
	 */
	function afterFirstPaint(): Promise<void> {
		const loaded =
			document.readyState === 'complete'
				? Promise.resolve()
				: new Promise<void>((r) => window.addEventListener('load', () => r(), { once: true }));
		return loaded.then(
			() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
		);
	}

	onMount(() => {
		let disposed = false;
		let reloadBasemap: (() => void) | null = null;
		const dark = window.matchMedia('(prefers-color-scheme: dark)');
		(async () => {
			try {
				await afterFirstPaint();
				if (disposed) return;
				const [ml, { Protocol, PMTiles }, worker] = await Promise.all([
					import('maplibre-gl'),
					import('pmtiles'),
					import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
					// loaded with the map, so it doesn't block the first paint
					import('maplibre-gl/dist/maplibre-gl.css')
				]);
				if (disposed) return;
				maplibre = ml;
				ml.setWorkerUrl(worker.default);
				const protocol = new Protocol();
				ml.addProtocol('pmtiles', protocol.tile);
				ml.addProtocol(SNOW_PROTOCOL, loadSnowTile);
				// Start with a plain background and the climate layer; the (slimmed) basemap
				// follows once the map has loaded, so the data shows first and the first
				// render stays cheap on phones.
				const m = new ml.Map({
					container,
					style: fallbackStyle(dark.matches),
					fadeDuration: 0,
					pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
					center: [view.lon, view.lat],
					zoom: view.zoom,
					minZoom: 1,
					maxZoom: 10,
					renderWorldCopies: true,
					attributionControl: { compact: true, customAttribution: attribution },
					cooperativeGestures: false
				});
				m.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
				let styleTimer: ReturnType<typeof setTimeout> | undefined;
				m.on('style.load', () => {
					styleReady = true;
					if (m.getStyle().sources.openmaptiles) {
						// the basemap arrived, even if late: clear any "unavailable" notice
						basemapLoaded = true;
						basemapDown = false;
						clearTimeout(styleTimer);
					}
					applyLayer(m, layer, snowDay);
				});
				const loadBasemap = () => {
					basemapLoaded = false;
					// if the basemap style hasn't arrived after 12 s, say so (the data still shows)
					clearTimeout(styleTimer);
					styleTimer = setTimeout(() => {
						if (!basemapLoaded) basemapDown = true;
					}, 12_000);
					m.setStyle(dark.matches ? STYLE_DARK : STYLE_LIGHT, {
						transformStyle: (prev, next) => withClimateLayer(prev, slimBasemap(next), SOURCE)
					});
				};
				m.once('load', () => {
					loadBasemap();
					onready?.();
				});
				m.on('click', (e) => onselect(e.lngLat.lng, e.lngLat.lat));
				// keyboard: arrows pan (built in), Enter or Space selects the point at the centre
				m.getCanvas().addEventListener('keydown', (e) => {
					if (e.key !== 'Enter' && e.key !== ' ') return;
					e.preventDefault();
					const c = m.getCenter();
					onselect(c.lng, c.lat);
				});
				m.on('moveend', () => {
					const c = m.getCenter();
					onviewchange({ zoom: m.getZoom(), lat: c.lat, lon: c.lng });
				});
				m.on('error', (e) => {
					if (!basemapLoaded && !(e as { sourceId?: string }).sourceId) {
						basemapDown = true;
						clearTimeout(styleTimer);
						// setStyle failed: restore the background style with the climate layer
						m.setStyle(fallbackStyle(dark.matches), {
							transformStyle: (prev, next) => withClimateLayer(prev, next, SOURCE)
						});
					}
					// tile errors for areas without data are expected; log the rest
					else if (!String(e.error?.message ?? '').includes('404')) console.warn('[map]', e.error);
				});
				reloadBasemap = loadBasemap;
				dark.addEventListener('change', onScheme);
				// the snow reads the layer's tiles through the map's own PMTiles instances
				snowOverlay = new SnowOverlay(m, snowCanvas, async (url, z, x, y) => {
					let p = protocol.get(url);
					if (!p) {
						p = new PMTiles(url);
						protocol.add(p);
					}
					return (await p.getZxy(z, x, y))?.data;
				});
				map = m;
			} catch (e) {
				failed = e instanceof Error ? e.message : String(e);
			}
		})();

		function onScheme() {
			if (!map) return;
			if (basemapDown) map.setStyle(fallbackStyle(dark.matches));
			else reloadBasemap?.();
		}

		return () => {
			disposed = true;
			dark.removeEventListener('change', onScheme);
			snowOverlay?.destroy();
			map?.remove();
		};
	});

	// switch the climate layer when the selection changes
	$effect(() => {
		const l = layer;
		const s = snowDay;
		if (map && styleReady) applyLayer(map, l, s);
	});

	// snow: follow the switch and the layer
	$effect(() => {
		const s = snow;
		if (!snowOverlay) return;
		snowOverlay.setSource(
			s
				? {
						url: absolute(s.layer.url),
						colormap: s.colormap,
						maxzoom: Math.min(s.layer.maxzoom ?? 6, 6)
					}
				: null
		);
		snowOverlay.setEnabled(!!s);
	});

	// keep the marker on the selected cell
	$effect(() => {
		const s = selected;
		if (!map || !maplibre) return;
		if (!s) {
			marker?.remove();
			marker = null;
			return;
		}
		if (!marker) marker = new maplibre.Marker({ color: '#c0392b' });
		marker.setLngLat([s.lon, s.lat]).addTo(map);
	});

	/** Fly to a coordinate (used by search). */
	export function flyTo(lon: number, lat: number, zoom = 7) {
		map?.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom), essential: true });
	}
</script>

<div
	class="map"
	bind:this={container}
	role="region"
	aria-label="Map of white Christmas probability. Click anywhere, or use the arrow keys and press Enter, to see the history of the point at the centre."
></div>
<canvas class="snow" bind:this={snowCanvas} data-testid="snow" aria-hidden="true" hidden></canvas>
{#if basemapDown}
	<p class="basemap-note" role="status">The background map is unavailable right now.</p>
{/if}
{#if failed}
	<p class="map-error" role="alert">
		The map could not start ({failed}). Search still works, and the place panel shows the data.
	</p>
{/if}

<style>
	.map {
		position: absolute;
		inset: 0;
		background: var(--surface-2);
	}
	/* above the map and its markers, below the map controls (z-index 2) and the page's cards */
	.snow {
		position: absolute;
		inset: 0;
		z-index: 1;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.basemap-note {
		position: absolute;
		z-index: 4;
		left: 50%;
		bottom: 12px;
		transform: translateX(-50%);
		margin: 0;
		padding: 4px 10px;
		font-size: 0.8rem;
		background: var(--surface);
		border-radius: 6px;
		box-shadow: var(--shadow);
	}
	.map-error {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		max-width: 320px;
		padding: 12px 16px;
		background: var(--surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}
	:global(.maplibregl-ctrl-attrib) {
		font-size: 11px;
	}
</style>
