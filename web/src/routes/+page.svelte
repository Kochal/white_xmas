<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { DATA_BASE, SITE_URL } from '#lib/config.ts';
	import type { Layer, Manifest } from '#lib/data/manifest.ts';
	import { dayLabel, isOverdue, leadNote, runLabel } from '#lib/data/forecast.ts';
	import type { Place } from '#lib/data/places.ts';
	import type { CellLookup, DataSource } from '#lib/data/source.ts';
	import { getDataSource } from '#lib/data/client.ts';
	import { allowsPrefetch, type ConnectionLike } from '#lib/net.ts';
	import PlaceSearch from '#lib/components/PlaceSearch.svelte';
	import Legend from '#lib/map/Legend.svelte';
	import MapView from '#lib/map/MapView.svelte';
	import { SNOW_STORAGE_KEY, snowAtZoom, snowLayer } from '#lib/map/snow.ts';
	import {
		newestCompleteDay,
		pickSnowDay,
		pickSnowDayAgain,
		snowRangeLabel,
		snowSeenAt,
		snowSeenLine,
		type SnowPick,
		type SnowSeen
	} from '#lib/map/satellite.ts';
	import {
		NOT_LOCATED,
		canLocate,
		locate,
		locateErrorText,
		nextPrivacy,
		shareableView,
		type PrivacyEvent
	} from '#lib/geolocate.ts';
	import { rulePhrase, snowfallAmount, snowfallPhrase } from '#lib/format/plain.ts';
	import {
		FUTURE_MODE_LABELS,
		KIND_LABELS,
		availableKinds,
		forecastModes,
		futureModes,
		isForecast,
		isFuture,
		normalizeSelection,
		warmingLevelNote,
		periodOptions,
		resolveLayer,
		type Selection,
		type TabKind
	} from '#lib/map/layers.ts';
	import PlacePanel from '#lib/panel/PlacePanel.svelte';
	import type { PlaceLabel } from '#lib/panel/types.ts';
	import Seo from '#lib/components/Seo.svelte';
	import { websiteLd } from '#lib/seo.ts';
	import { parseUrlState, serializeUrlState, type MapView as View } from '#lib/url-state.ts';

	const DEFAULT_VIEW: View = { zoom: 3, lat: 48, lon: 10 };
	const ERA5_ATTRIBUTION =
		'<a href="https://cds.climate.copernicus.eu/datasets/derived-era5-land-daily-statistics" target="_blank" rel="noopener">ERA5-Land</a> (Copernicus)';
	const ECMWF_ATTRIBUTION =
		'Forecast: <a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF open data</a> (CC BY 4.0)';

	let ds = $state.raw<DataSource | null>(null);
	let manifest = $state.raw<Manifest | null>(null);
	let fatal = $state<string | null>(null);
	let selection = $state<Selection>({
		definition: '',
		kind: 'probability',
		period: '',
		threshold: ''
	});
	let view = $state<View>(DEFAULT_VIEW);
	let at = $state<{ lon: number; lat: number } | null>(null);
	let label = $state<PlaceLabel | null>(null);
	let lookup = $state.raw<CellLookup | null>(null);
	let loading = $state(false);
	let lookupError = $state<string | null>(null);
	let panelExpanded = $state(false);
	let controlsOpen = $state(false);
	let ready = $state(false);
	let mapView = $state<ReturnType<typeof MapView> | null>(null);

	const layer = $derived<Layer | null>(manifest ? resolveLayer(manifest, selection) : null);
	const snowNow = $derived(selection.kind === 'snow_now');
	/** Snow now: the day shown; undefined until asked (only once the tab is picked, so GIBS
	 *  gets no request otherwise), null when GIBS has neither day. */
	let snowDay = $state<string | null | undefined>(undefined);
	let snowPick: SnowPick | null = null;
	let snowPicking = false;
	// picks the day when the tab is opened, and again on a later opening after a failure or
	// once 06:00 UTC has made a newer day complete (the day shown stays until the new one is in)
	$effect(() => {
		if (snowNow) untrack(pickSnow);
	});
	function pickSnow() {
		if (snowPicking) return;
		const now = new Date();
		if (!pickSnowDayAgain(snowPick, now)) return;
		snowPicking = true;
		if (snowDay === null) snowDay = undefined; // "Loading…" instead of "not available"
		const newest = newestCompleteDay(now);
		pickSnowDay(now, (url) => fetch(url))
			.then((d) => {
				snowPick = { newest, day: d };
				// a failed retry keeps a day that is still shown
				if (d !== null || snowDay === undefined) snowDay = d;
			})
			.finally(() => (snowPicking = false));
	}
	/** Snow now: what the satellites last saw at the selected place (undefined: loading). */
	let snowSeen = $state<SnowSeen | null | undefined>(undefined);
	let snowSeenSeq = 0;
	$effect(() => {
		const day = snowNow ? snowDay : null;
		const place = at;
		const seq = ++snowSeenSeq;
		snowSeen = undefined;
		if (!day || !place) return;
		snowSeenAt(place.lon, place.lat, day)
			.catch(() => null)
			.then((s) => {
				if (seq === snowSeenSeq) snowSeen = s;
			});
	});
	const snowSeenText = $derived.by(() => {
		if (!snowNow || !snowDay) return null;
		if (snowSeen === undefined) return 'Looking at the satellite view…';
		if (snowSeen === null) return 'The satellite view of this place could not be loaded.';
		return snowSeenLine(snowSeen, snowDay, new Date());
	});
	const kinds = $derived<TabKind[]>(
		manifest ? availableKinds(manifest, selection.definition, selection.threshold) : []
	);
	const modes = $derived(
		manifest ? futureModes(manifest, selection.definition, selection.threshold) : []
	);
	const tabOf = (k: TabKind): TabKind =>
		isFuture(k) ? 'projection' : isForecast(k) ? 'forecast' : k;
	const forecast = $derived(manifest?.forecast ?? null);
	const fcModes = $derived(
		manifest
			? forecastModes(manifest, selection.period, selection.definition, selection.threshold)
			: []
	);
	const fcNormalLabel = $derived(
		manifest?.windows.find((w) => w.id === forecast?.normal_window)?.label ?? 'normal'
	);
	/** The rule of the forecast view: the definition for snow on the ground, any day for snowfall. */
	const fcRule = $derived(selection.period === 'snowfall' ? 'snowfall' : selection.definition);
	/** "Forecast for Dec 25 from 11 Dec …" while the selected rule is not in range yet. */
	const fcPending = $derived.by(() => {
		if (!forecast || selection.kind !== 'forecast') return '';
		const from = forecast.available_from[fcRule];
		if (!from) return '';
		const what =
			selection.period === 'snowfall'
				? 'snow falling on Dec 24–26'
				: definition && rulePhrase(definition.id, definition.label);
		return isOverdue(from)
			? `The forecast for ${what} is late: it was due on ${dayLabel(from)} and comes with the next update.`
			: `The forecast for ${what} comes on ${dayLabel(from)}: forecasts reach only 15 days ahead.`;
	});
	const fcNote = $derived.by(() => {
		if (!forecast || selection.kind !== 'forecast' || fcPending) return '';
		const n = forecast.run.members ?? 0;
		const base = `${runLabel(forecast)}, ${n} runs of a weather model.`;
		return selection.period === 'snowfall'
			? `${base} Snow falling: ${snowfallPhrase(forecast.snowfall?.amount_mm_we)}, whether or not it stays. ${leadNote(forecast, fcRule)}`
			: `${base} ${leadNote(forecast, fcRule)}`;
	});
	const levelNote = $derived(
		manifest && isFuture(selection.kind) ? warmingLevelNote(manifest, selection.period) : ''
	);
	const periods = $derived(
		manifest
			? periodOptions(manifest, selection.kind, selection.definition, selection.threshold)
			: []
	);
	const colormap = $derived(
		layer && manifest ? (manifest.colormaps[layer.colormap] ?? null) : null
	);
	const definition = $derived(manifest?.definitions.find((d) => d.id === selection.definition));
	const legendTitle = $derived.by(() => {
		if (snowNow) return 'Snow now';
		if (selection.kind === 'forecast' && forecast && !layer)
			return `Christmas ${forecast.season} forecast`;
		if (!layer || !definition) return definition?.label ?? '';
		if (selection.kind === 'forecast_normal') return `Usual chance, ${fcNormalLabel}`;
		if (layer.kind === 'forecast')
			return selection.period === 'snowfall'
				? `Snow falling, Christmas ${forecast?.season ?? ''}`
				: `Christmas ${forecast?.season ?? ''} forecast`;
		return {
			probability: 'Chance of a white Christmas',
			change: 'Change in chance',
			trend: 'Trend in chance',
			projection: 'Projected chance',
			projection_change: 'Change vs today'
		}[layer.kind];
	});
	/** The snowfall amount of what the map shows: the normal's from the data bundle, the
	 *  forecast's from forecast.json (they can differ until a new bundle is released). */
	const snowfallMm = $derived(
		selection.kind === 'forecast_normal'
			? (manifest?.snowfall?.amount_mm_we ?? forecast?.snowfall?.amount_mm_we)
			: (forecast?.snowfall?.amount_mm_we ?? manifest?.snowfall?.amount_mm_we)
	);
	const legendSubtitle = $derived.by(() => {
		if (snowNow) return snowDay ? `Latest clear view, ${snowRangeLabel(snowDay)} · NASA` : '';
		if (!definition) return '';
		if (isForecast(selection.kind) && selection.period === 'snowfall')
			return `Dec 24–26 · ${snowfallAmount(snowfallMm)}`;
		const period = isForecast(selection.kind)
			? selection.kind === 'forecast' && forecast
				? runLabel(forecast)
				: fcNormalLabel
			: (periods.find((p) => p.value === selection.period)?.label ?? '');
		// the calibration (5 cm in ERA5-Land) is explained on /methodology, not in the legend
		return [period, definition.short].filter(Boolean).join(' · ');
	});
	const baselineLabel = $derived(
		manifest?.windows.find((w) => w.id === manifest?.projections.baseline_window)?.label ?? ''
	);
	/** Snow falling on the map: on unless switched off (remembered here, not in the URL). */
	let snowOn = $state(true);
	let reducedMotion = $state(false);
	const snow = $derived.by(() => {
		// Snow now shows what satellites saw, not a chance: no flakes there
		if (!snowOn || reducedMotion || snowNow || !manifest) return null;
		const l = snowLayer(manifest, layer);
		const cm = l ? manifest.colormaps[l.colormap] : undefined;
		return l && cm ? { layer: l, colormap: cm } : null;
	});
	function setSnow(on: boolean) {
		snowOn = on;
		try {
			if (on) localStorage.removeItem(SNOW_STORAGE_KEY);
			else localStorage.setItem(SNOW_STORAGE_KEY, 'off');
		} catch {
			/* storage blocked: the switch still works for this visit */
		}
	}
	const fixture = $derived(manifest?.data_version.includes('fixture') ?? false);
	const glaciers = $derived(manifest?.glacier_style === 'hatched');

	/** What "Use my location" keeps out of the URL (see nextPrivacy). */
	let privacy = $state(NOT_LOCATED);
	const privacyOn = (e: PrivacyEvent) => (privacy = nextPrivacy(privacy, e));
	let locating = $state(false);
	let locateError = $state<string | null>(null);
	let locatable = $state(false);
	let mapReady = $state(false);
	let stage: HTMLDivElement;

	// On phones the legend sits above the map's attribution (NASA, ERA5-Land, OpenFreeMap), which
	// spans the width there: its height is kept in --attrib-h, as it folds and unfolds.
	$effect(() => {
		if (!mapReady) return;
		const attrib = stage.querySelector<HTMLElement>('.maplibregl-ctrl-attrib');
		if (!attrib) return;
		const ro = new ResizeObserver(() =>
			stage.style.setProperty('--attrib-h', `${attrib.offsetHeight}px`)
		);
		ro.observe(attrib);
		return () => ro.disconnect();
	});
	/** Bumped by every selection, so a slow geolocation answer can't replace a newer choice. */
	let selectionSeq = 0;

	async function useMyLocation() {
		if (locating || !mapReady) return;
		locating = true;
		locateError = null;
		const seq = ++selectionSeq;
		try {
			const p = await locate();
			if (seq !== selectionSeq) return; // the visitor clicked the map or picked a place meanwhile
			privacyOn({ kind: 'located', point: p });
			// the nearest land cell, as for a searched place: a coast can fall in a sea cell
			select(p.lon, p.lat, { name: 'Your location', detail: '' }, 2);
			mapView?.flyTo(p.lon, p.lat, 8);
			controlsOpen = false;
		} catch (e) {
			locateError = `Location not available: ${locateErrorText(e)}`;
		} finally {
			locating = false;
		}
	}

	let lookupSeq = 0;
	async function select(lon: number, lat: number, placeLabel: PlaceLabel | null, nearestLand = 0) {
		if (!ds) return;
		at = { lon, lat };
		label = placeLabel;
		loading = true;
		lookupError = null;
		const seq = ++lookupSeq;
		try {
			const r = await ds.lookup(lon, lat, { nearestLand });
			if (seq === lookupSeq) lookup = r;
		} catch (e) {
			if (seq === lookupSeq) lookupError = e instanceof Error ? e.message : String(e);
		} finally {
			if (seq === lookupSeq) loading = false;
		}
	}

	/**
	 * places.json is the largest file the page needs (~1.3 MB gzipped for ~34k places). Fetch
	 * it once the page is idle, so the search answers right away on slow connections; the
	 * search index itself is built when the box gets focus.
	 */
	function prefetchPlaces(source: DataSource) {
		// not for Save-Data or 2G users: the search loads places on focus anyway
		const connection = (navigator as Navigator & { connection?: ConnectionLike }).connection;
		if (!allowsPrefetch(connection)) return;
		const start = () => source.places().catch(() => {});
		const idle = (cb: () => void) =>
			'requestIdleCallback' in window
				? window.requestIdleCallback(cb, { timeout: 8000 })
				: setTimeout(cb, 3000);
		setTimeout(() => idle(start), 2500);
	}

	function placeLabel(p: Place): PlaceLabel {
		let country = p.country;
		try {
			country = new Intl.DisplayNames(['en'], { type: 'region' }).of(p.country) ?? p.country;
		} catch {
			/* keep the code */
		}
		return { name: p.name, detail: [p.admin1, country].filter(Boolean).join(', ') };
	}

	function pickPlace(p: Place) {
		selectionSeq++;
		privacyOn({ kind: 'search-pick' });
		locateError = null;
		select(p.lon, p.lat, placeLabel(p), 2);
		mapView?.flyTo(p.lon, p.lat, 7);
		controlsOpen = false;
	}

	function closePanel() {
		selectionSeq++;
		privacyOn({ kind: 'close' });
		at = null;
		label = null;
		lookup = null;
		lookupError = null;
		panelExpanded = false;
	}

	/**
	 * Re-checks a radio group from state. If a change was refused (normalizeSelection kept the
	 * old kind), the browser has still moved the checked mark, and Svelte won't move it back
	 * because the state didn't change.
	 */
	function syncRadios(input: HTMLInputElement, isChecked: (value: string) => boolean) {
		const group = input.form ?? input.closest('fieldset');
		group
			?.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${input.name}"]`)
			.forEach((r) => (r.checked = isChecked(r.value)));
	}

	function setSelection(partial: Partial<Selection>) {
		if (!manifest) return;
		selection = normalizeSelection(manifest, { ...selection, ...partial });
	}

	// keep the URL in sync (debounced), so every view is shareable
	let urlTimer: ReturnType<typeof setTimeout> | undefined;
	// Set while a navigation away from the map is under way. On Back, window.location already
	// shows the next page while the map stays mounted until that page has loaded; a sync firing
	// then would write the map's query onto the next page's path and cancel the navigation.
	let leaving = false;
	beforeNavigate(({ to, complete }) => {
		if (to?.route.id === '/') return; // the map's own URL updates, or another map view
		leaving = true;
		clearTimeout(urlTimer);
		complete.catch(() => (leaving = false)); // navigation cancelled: still on the map
	});
	$effect(() => {
		const qs = serializeUrlState({
			// a centre near the visitor's located position stays out of the URL (shareableView)
			view: shareableView(privacy, view),
			selection,
			at: at ?? undefined,
			place: label?.name,
			hideAt: privacy.hideAt
		});
		if (!ready || leaving) return;
		clearTimeout(urlTimer);
		urlTimer = setTimeout(() => {
			if (leaving) return;
			const url = `${window.location.pathname}${qs}`;
			if (url !== `${window.location.pathname}${window.location.search}`) {
				// The URL comes from window.location.pathname, which already carries the base path.
				// eslint-disable-next-line svelte/no-navigation-without-resolve
				goto(url, { replace: true, shallow: true }).catch(() => {});
			}
		}, 250);
	});

	onMount(() => {
		try {
			snowOn = localStorage.getItem(SNOW_STORAGE_KEY) !== 'off';
		} catch {
			/* storage blocked: on */
		}
		const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
		reducedMotion = motion.matches;
		const onMotion = () => (reducedMotion = motion.matches);
		motion.addEventListener('change', onMotion);
		locatable = canLocate(window);
		const url = parseUrlState(new URLSearchParams(window.location.search));
		if (url.view) view = url.view;
		getDataSource()
			.then(async (source) => {
				ds = source;
				manifest = source.manifest;
				selection = normalizeSelection(source.manifest, url.selection);
				await tick();
				ready = true;
				prefetchPlaces(source);
				if (url.at) {
					// Name the place only if it is a places.json entry at that spot; a link can carry
					// any text, so otherwise the panel shows the coordinates.
					let restored: PlaceLabel | null = null;
					if (url.place) {
						try {
							const { places } = await source.places();
							const p = places.find(
								(x) =>
									x.name === url.place &&
									Math.abs(x.lat - url.at!.lat) < 0.01 &&
									Math.abs(x.lon - url.at!.lon) < 0.01
							);
							if (p) restored = placeLabel(p);
						} catch {
							/* places unavailable: show the coordinates */
						}
					}
					select(url.at.lon, url.at.lat, restored, restored ? 2 : 0);
				}
			})
			.catch((e: Error) => {
				fatal = e.message;
			});
		return () => {
			clearTimeout(urlTimer);
			motion.removeEventListener('change', onMotion);
		};
	});
</script>

<Seo
	title="White Christmas: how likely is snow at Christmas where you live?"
	description="Look up how often there has been snow on the ground at Christmas anywhere on Earth since 1950, how that has changed, and how it changes in a warmer world."
	jsonLd={websiteLd(SITE_URL)}
/>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && at && !(e.target instanceof HTMLInputElement)) closePanel();
	}}
/>

<svelte:head>
	<link
		rel="preload"
		as="fetch"
		href={`${DATA_BASE}/manifest.json`}
		crossorigin="anonymous"
		fetchpriority="low"
	/>
	<link rel="preconnect" href="https://tiles.openfreemap.org" crossorigin="anonymous" />
</svelte:head>

<div class="stage" class:with-panel={!!at} bind:this={stage}>
	{#if manifest}
		<MapView
			bind:this={mapView}
			dataBase={DATA_BASE}
			{layer}
			snowDay={snowNow ? (snowDay ?? null) : null}
			{view}
			selected={at}
			attribution={forecast ? `${ERA5_ATTRIBUTION} · ${ECMWF_ATTRIBUTION}` : ERA5_ATTRIBUTION}
			onselect={(lon, lat) => {
				selectionSeq++;
				privacyOn({ kind: 'map-click' });
				select(lon, lat, null);
			}}
			onviewchange={(v) => (view = v)}
			onready={() => (mapReady = true)}
			{snow}
		/>
	{/if}

	<div class="overlay-top" class:hidden-mobile={!!at && panelExpanded}>
		<div class="controls" class:open={controlsOpen}>
			<h1 class="intro">How likely is a white Christmas where you live?</h1>
			<p class="intro-text">
				The chance of snow at Christmas anywhere on Earth, from every December since 1950.
			</p>
			<div class="search-row">
				<div class="search-wrap">
					<PlaceSearch
						loadPlaces={async () => (await (await getDataSource()).places()).places}
						onpick={pickPlace}
					/>
				</div>
				{#if locatable}
					<button
						class="locate"
						aria-label="Use my location"
						title="Use my location"
						aria-busy={locating}
						disabled={locating || !mapReady}
						data-testid="locate"
						onclick={useMyLocation}
					>
						<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
							<circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8" />
							<path
								d="M12 2v4M12 18v4M2 12h4M18 12h4"
								fill="none"
								stroke="currentColor"
								stroke-width="1.8"
								stroke-linecap="round"
							/>
						</svg>
					</button>
				{/if}
				<button
					class="layers-toggle"
					aria-expanded={controlsOpen}
					aria-controls="layer-controls"
					onclick={() => (controlsOpen = !controlsOpen)}
				>
					<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
						<path
							d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5M3 16l9 5 9-5"
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linejoin="round"
						/>
					</svg>
					<span class="visually-hidden">Map layers</span>
				</button>
			</div>
			{#if locateError}
				<p class="locate-error" role="status" data-testid="locate-error">{locateError}</p>
			{/if}

			{#if manifest}
				<div id="layer-controls" class="layer-controls">
					<fieldset class="kinds layer-tabs">
						<legend class="visually-hidden">Map layer</legend>
						{#each kinds as k (k)}
							<label class:checked={tabOf(selection.kind) === k}>
								<input
									type="radio"
									name="kind"
									value={k}
									checked={tabOf(selection.kind) === k}
									onchange={(e) => {
										setSelection({
											kind: k,
											// keep the warming level when switching between Future views
											period:
												(isFuture(selection.kind) && isFuture(k)) ||
												(isForecast(selection.kind) && isForecast(k))
													? selection.period
													: ''
										});
										syncRadios(e.currentTarget, (v) => v === tabOf(selection.kind));
									}}
								/>
								{KIND_LABELS[k]}
							</label>
						{/each}
					</fieldset>
					{#if isFuture(selection.kind) && modes.length > 1}
						<fieldset class="kinds modes">
							<legend class="visually-hidden">Future view</legend>
							{#each modes as k (k)}
								<label class:checked={selection.kind === k}>
									<input
										type="radio"
										name="future-mode"
										value={k}
										checked={selection.kind === k}
										onchange={(e) => {
											setSelection({ kind: k, period: selection.period });
											syncRadios(e.currentTarget, (v) => v === selection.kind);
										}}
									/>
									{FUTURE_MODE_LABELS[k]}
								</label>
							{/each}
						</fieldset>
					{/if}
					{#if isForecast(selection.kind) && fcModes.length > 1}
						<fieldset class="kinds modes" data-testid="forecast-modes">
							<legend class="visually-hidden">Forecast view</legend>
							{#each fcModes as k (k)}
								<label class:checked={selection.kind === k}>
									<input
										type="radio"
										name="forecast-mode"
										value={k}
										checked={selection.kind === k}
										onchange={(e) => {
											setSelection({ kind: k, period: selection.period });
											syncRadios(e.currentTarget, (v) => v === selection.kind);
										}}
									/>
									{k === 'forecast' ? `${forecast?.season} forecast` : `Usual ${fcNormalLabel}`}
								</label>
							{/each}
						</fieldset>
					{/if}
					{#if snowNow}
						<p class="level-note" data-testid="snow-now-note">
							{snowDay
								? `Each place shows the latest clear view satellites had of it on ${snowRangeLabel(snowDay)}. Grey: clouds or darkness hid the ground all three days.`
								: snowDay === null
									? 'The satellite map is not available right now.'
									: 'Loading the satellite map…'}
						</p>
					{:else}
						<div class="selects">
							<label>
								<span>Definition</span>
								<select
									value={selection.definition}
									disabled={isForecast(selection.kind) && selection.period === 'snowfall'}
									onchange={(e) => setSelection({ definition: e.currentTarget.value })}
								>
									{#each manifest.definitions as d (d.id)}
										<option value={d.id}>{d.label}</option>
									{/each}
								</select>
							</label>
							<label>
								<span>
									{isFuture(selection.kind)
										? 'Warming'
										: isForecast(selection.kind)
											? 'Show'
											: 'Period'}
								</span>
								<select
									value={selection.period}
									disabled={periods.length === 0}
									onchange={(e) => setSelection({ period: e.currentTarget.value })}
								>
									{#each periods as p (p.value)}
										<option value={p.value}>{p.label}</option>
									{:else}
										<option value="">No map layer</option>
									{/each}
								</select>
							</label>
						</div>
					{/if}
					{#if fcPending}
						<p class="level-note forecast-note" data-testid="forecast-pending">{fcPending}</p>
					{:else if fcNote}
						<p class="level-note" data-testid="forecast-note">{fcNote}</p>
					{/if}
					{#if levelNote}
						<p class="level-note" data-testid="level-note">
							<strong>{periods.find((p) => p.value === selection.period)?.label}</strong> global
							warming: {levelNote}
						</p>
					{/if}
					{#if !snowNow}
						<label class="snow-toggle">
							<input
								type="checkbox"
								checked={snowOn && !reducedMotion}
								disabled={reducedMotion}
								onchange={(e) => setSnow(e.currentTarget.checked)}
							/>
							Snow animation
						</label>
						{#if reducedMotion}
							<p class="level-note" data-testid="snow-note">
								Off: your device asks for less motion.
							</p>
						{:else if snow && !snowAtZoom(view.zoom)}
							<p class="level-note" data-testid="snow-zoom-note">Zoom in to see it snow.</p>
						{/if}
					{/if}
				</div>
			{/if}
		</div>
		{#if fixture}
			<p class="fixture" role="note">Fixture data: the values are fake, for development only.</p>
		{/if}
	</div>

	{#if manifest}
		<div class="overlay-legend" class:hidden-mobile={!!at}>
			<Legend
				{layer}
				{colormap}
				title={legendTitle}
				subtitle={legendSubtitle}
				{glaciers}
				{baselineLabel}
				members={forecast?.run.members ?? 0}
				snowfall={selection.period === 'snowfall'}
				{snowfallMm}
				pending={!!fcPending}
				late={!!fcPending && isOverdue(forecast?.available_from[fcRule] ?? '')}
				{snowNow}
				{snowDay}
			/>
		</div>
	{/if}

	{#if manifest && at}
		<PlacePanel
			{manifest}
			{lookup}
			{loading}
			error={lookupError}
			{label}
			{selection}
			snowNow={snowSeenText ? { text: snowSeenText, what: snowSeen?.what ?? null } : null}
			expanded={panelExpanded}
			onclose={closePanel}
			ontoggle={() => (panelExpanded = !panelExpanded)}
			ondefinition={(id) => setSelection({ definition: id })}
		/>
	{/if}

	{#if fatal}
		<div class="fatal" role="alert">
			<h2>The data isn't available yet</h2>
			<p>
				The map data hasn't been published here yet, or it couldn't be loaded. Please try again
				later.
			</p>
			<p class="muted small">{fatal}</p>
		</div>
	{:else if !manifest}
		<p class="loading muted" aria-live="polite">Loading the map…</p>
	{/if}
</div>

<style>
	.stage {
		position: relative;
		height: calc(100dvh - var(--header-h));
		min-height: 420px;
		overflow: hidden;
		background: var(--surface-2);
	}
	@media (min-width: 721px) {
		.stage.with-panel :global(.maplibregl-ctrl-bottom-right) {
			right: 400px;
		}
	}
	.overlay-top {
		position: absolute;
		z-index: 8;
		top: 12px;
		left: 12px;
		width: 340px;
		max-width: calc(100% - 24px);
	}
	.controls {
		padding: 10px;
		background: var(--surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}
	.intro {
		margin: 0 2px 2px;
		font-size: 1.02rem;
		line-height: 1.3;
		font-weight: 650;
	}
	.intro-text {
		margin: 0 2px 8px;
		font-size: 0.85rem;
		line-height: 1.35;
		color: var(--muted);
	}
	.search-row {
		display: flex;
		gap: 8px;
	}
	.search-wrap {
		flex: 1;
		min-width: 0;
	}
	.locate {
		display: inline-flex;
		flex: none;
		width: 44px;
		min-height: 44px;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
		color: var(--text);
		cursor: pointer;
	}
	.locate:hover {
		background: var(--accent-soft);
	}
	.locate:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.locate[aria-busy='true'] {
		opacity: 0.6;
		cursor: progress;
	}
	.locate-error {
		margin: 6px 2px 0;
		font-size: 0.8rem;
		line-height: 1.35;
		color: var(--warn);
	}
	.layers-toggle {
		display: none;
		flex: none;
		width: 44px;
		min-height: 44px;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
		color: var(--text);
		cursor: pointer;
	}
	.layers-toggle[aria-expanded='true'] {
		background: var(--accent-soft);
	}
	.layer-controls {
		margin-top: 10px;
	}
	.kinds {
		display: flex;
		flex-wrap: wrap;
		margin: 0;
		padding: 2px;
		border: 0;
		background: var(--surface-2);
		border-radius: 8px;
	}
	.kinds label {
		flex: 1 1 auto;
		position: relative;
		min-width: 0;
		padding: 6px 2px;
		white-space: nowrap;
		text-align: center;
		font-size: 0.82rem;
		border-radius: 6px;
		cursor: pointer;
		color: var(--muted);
	}
	.kinds label.checked {
		background: var(--surface);
		color: var(--text);
		font-weight: 600;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	.kinds label:has(input:focus-visible) {
		outline: 2px solid var(--accent);
	}
	.kinds input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
	}
	.modes {
		margin-top: 6px;
	}
	/* the six layers: each its own button, three to a row, the chosen one filled */
	.layer-tabs {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		padding: 0;
		background: none;
	}
	.layer-tabs label {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 34px;
		padding: 4px;
		font-size: 0.84rem;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
	}
	.layer-tabs label:hover {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.layer-tabs label.checked {
		color: var(--surface);
		background: var(--accent);
		border-color: var(--accent);
		font-weight: 600;
		box-shadow: none;
	}
	.layer-tabs label:has(input:focus-visible) {
		outline-offset: 2px;
	}
	.forecast-note {
		color: var(--text);
	}
	.level-note {
		margin: 6px 2px 0;
		font-size: 0.78rem;
		line-height: 1.35;
		color: var(--muted);
	}
	.snow-toggle {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 8px 2px 0;
		font-size: 0.8rem;
		color: var(--muted);
		cursor: pointer;
	}
	.snow-toggle:has(input:disabled) {
		cursor: default;
		opacity: 0.7;
	}
	.snow-toggle input {
		margin: 0;
	}
	.selects {
		display: grid;
		grid-template-columns: 1fr;
		gap: 8px;
		margin-top: 8px;
	}
	.selects label {
		display: grid;
		grid-template-columns: 72px 1fr;
		align-items: center;
		gap: 8px;
		font-size: 0.75rem;
		color: var(--muted);
		min-width: 0;
	}
	.selects select {
		width: 100%;
		padding: 6px 6px;
		font: inherit;
		font-size: 0.86rem;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
	}
	.fixture {
		margin: 8px 0 0;
		padding: 6px 10px;
		font-size: 0.8rem;
		color: var(--warn);
		background: var(--surface);
		border-radius: 8px;
		box-shadow: var(--shadow);
	}
	.overlay-legend {
		position: absolute;
		z-index: 5;
		left: 12px;
		bottom: 28px;
	}
	.fatal,
	.loading {
		position: absolute;
		z-index: 9;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		max-width: min(420px, calc(100% - 32px));
		margin: 0;
	}
	.fatal {
		padding: 16px 20px;
		background: var(--surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}
	.fatal h2 {
		margin: 0 0 6px;
		font-size: 1.1rem;
	}
	.small {
		font-size: 0.8rem;
	}

	@media (max-width: 720px) {
		.overlay-top {
			top: 8px;
			left: 8px;
			right: 8px;
			width: auto;
			max-width: none;
		}
		.controls {
			padding: 8px;
		}
		.intro {
			font-size: 0.92rem;
			margin-bottom: 2px;
		}
		.intro-text {
			font-size: 0.8rem;
			margin-bottom: 6px;
		}
		.layers-toggle {
			display: inline-flex;
		}
		.layer-controls {
			display: none;
		}
		.controls.open .layer-controls {
			display: block;
		}
		.layer-tabs label {
			min-height: 44px;
		}
		.overlay-legend {
			left: 8px;
			/* above the attribution (10 px from the bottom), so its credits stay readable */
			bottom: calc(var(--attrib-h, 0px) + 16px);
		}
		/* the expanded place sheet takes the whole stage; the search card would cover it */
		.overlay-top.hidden-mobile,
		.overlay-legend.hidden-mobile {
			display: none;
		}
	}
</style>
