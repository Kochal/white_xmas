<script lang="ts">
	import {
		decadeProbabilities,
		olsTrend,
		probability,
		yearStrip,
		type WindowProbability
	} from '#lib/data/derive.ts';
	import type { Manifest, Window } from '#lib/data/manifest.ts';
	import type { CellLookup } from '#lib/data/source.ts';
	import { formatPct, formatPp, frequencyLine, latLonLabel } from '#lib/format/format.ts';
	import { resolve } from '$app/paths';
	import { defaultThreshold, definitionText, thresholdById } from '#lib/data/manifest.ts';
	import { plainDefinition, snowfallPhrase } from '#lib/format/plain.ts';
	import type { Selection } from '#lib/map/layers.ts';
	import { dayLabel, forecastSummary, leadNote, runLabel } from '#lib/data/forecast.ts';
	import DecadeBars from './DecadeBars.svelte';
	import FutureRanges from './FutureRanges.svelte';
	import YearStrip from './YearStrip.svelte';
	import type { PlaceLabel } from './types.ts';

	interface Props {
		manifest: Manifest;
		lookup: CellLookup | null;
		loading: boolean;
		error: string | null;
		label: PlaceLabel | null;
		selection: Selection;
		/** Snow now: what the satellites last saw here (null: another tab). */
		snowNow?: { text: string; what: 'snow' | 'no_snow' | 'water' | 'unknown' | null } | null;
		expanded: boolean;
		onclose: () => void;
		ontoggle: () => void;
		ondefinition: (id: string) => void;
	}

	let {
		manifest,
		lookup,
		loading,
		error,
		label,
		selection,
		snowNow = null,
		expanded,
		onclose,
		ontoggle,
		ondefinition
	}: Props = $props();

	const definition = $derived(
		manifest.definitions.find((d) => d.id === selection.definition) ?? manifest.definitions[0]
	);
	const win = (id: string | undefined): Window | undefined =>
		manifest.windows.find((w) => w.id === id);
	const full = $derived(manifest.windows.find((w) => w.kind === 'full') ?? manifest.windows[0]);
	const thenWin = $derived(win('1961_1990') ?? manifest.windows.find((w) => w.kind === 'normal'));
	const nowWin = $derived(
		win(manifest.projections.baseline_window) ??
			win('1996_2025') ??
			[...manifest.windows].filter((w) => w.kind === 'normal').sort((a, b) => b.end - a.end)[0]
	);
	/** The window of the headline: the selected period when it is a window, else the latest normal. */
	const headWin = $derived(
		(selection.kind === 'probability' || selection.kind === 'trend'
			? win(selection.period)
			: null) ??
			nowWin ??
			full
	);

	const history = $derived(lookup?.status === 'ok' ? lookup.history : null);
	/** The selected threshold (contract v1.5); everything below is derived for it. */
	const threshold = $derived(thresholdById(manifest, selection.threshold));
	const strip = $derived(history ? yearStrip(history, definition.id, threshold.cm) : []);
	const head = $derived<WindowProbability | null>(
		history && headWin ? probability(strip, headWin.start, headWin.end) : null
	);
	const decades = $derived(history ? decadeProbabilities(strip, manifest.windows) : []);
	const pThen = $derived(
		history && thenWin ? probability(strip, thenWin.start, thenWin.end) : null
	);
	const pNow = $derived(history && nowWin ? probability(strip, nowWin.start, nowWin.end) : null);
	const trend = $derived(history && full ? olsTrend(strip, full.start, full.end) : null);
	/** 'white' or 'green' when every year with data in the full period was the same. */
	const fullRun = $derived.by(() => {
		if (!full) return null;
		const states = new Set(
			strip
				.filter((c) => c.year >= full.start && c.year <= full.end && c.state !== 'nodata')
				.map((c) => c.state)
		);
		return states.size === 1 ? ([...states][0] as 'white' | 'green') : null;
	});
	const depthLabel = $derived(definition.id === 'christmas_day' ? 'on Dec 25' : 'on Dec 24–26');

	const showFuture = $derived(
		manifest.projections.available && !!lookup?.projection && lookup.projection.length > 0
	);
	const baseline = $derived.by(() => {
		if (!history || !nowWin) return null;
		// projections are for the default threshold, so the "today" value is too
		const s = yearStrip(history, 'christmas_day', defaultThreshold(manifest).cm);
		return probability(s, nowWin.start, nowWin.end).p;
	});

	/** Christmas forecast (contract v1.7): member counts here, next to the usual odds. */
	const fc = $derived(manifest.forecast ?? null);
	const fcMembers = $derived(fc?.run.members ?? 0);
	const fcCount = (d: string, t: string | null) =>
		lookup?.forecast?.find((b) => b.definition === d && b.threshold === t) ?? null;
	const fcDepth = $derived(fcCount(definition.id, threshold.id));
	const fcSnow = $derived(fcCount('snowfall', null));
	/** The "Snow falling" normal here (contract v1.8), with its own amount from the bundle. */
	const sfNormal = $derived(
		lookup?.snowfallNormal != null && manifest.snowfall
			? {
					pct: lookup.snowfallNormal,
					mm: manifest.snowfall.amount_mm_we,
					window: win(manifest.snowfall.window)?.label ?? manifest.snowfall.window
				}
			: null
	);
	/** The forecast model holds a glacier or ice sheet here: its snow depth says nothing about Christmas. */
	const fcGlacier = $derived(fcCount('glacier', null)?.count === 1);
	const fcNormalWin = $derived(win(fc?.normal_window) ?? nowWin);
	const fcNormal = $derived(
		history && fcNormalWin ? probability(strip, fcNormalWin.start, fcNormalWin.end) : null
	);

	const title = $derived(
		label?.name ?? (lookup ? latLonLabel(lookup.centre.lat, lookup.centre.lon) : 'Selected place')
	);
</script>

<aside class="panel" class:expanded aria-label="Place details" data-testid="place-panel">
	<header>
		<button class="grip" onclick={ontoggle} aria-expanded={expanded} aria-controls="panel-body">
			<span class="visually-hidden">{expanded ? 'Collapse' : 'Expand'} details</span>
			<span class="handle" aria-hidden="true"></span>
		</button>
		<div class="heading">
			<h2>{title}</h2>
			{#if label?.detail}<p class="muted">{label.detail}</p>{/if}
		</div>
		<button class="close" onclick={onclose} aria-label="Close details">
			<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
				<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" />
			</svg>
		</button>
	</header>

	<div class="body" id="panel-body">
		{#if snowNow}
			<section class="box" data-testid="panel-snow-now" aria-live="polite">
				<h3>Snow now</h3>
				{#if snowNow.what === 'snow' || snowNow.what === 'no_snow'}
					<p class="seen">
						<span class="swatch {snowNow.what}" aria-hidden="true"></span>
						<strong>{snowNow.what === 'snow' ? 'Snow' : 'No snow'}</strong>
					</p>
				{/if}
				<p data-testid="snow-seen">{snowNow.text}</p>
			</section>
		{/if}
		{#if loading}
			<p class="muted" aria-live="polite">Loading the snow history…</p>
		{:else if error}
			<p role="alert">Couldn't load the data for this place: {error}</p>
		{:else if lookup && lookup.status !== 'ok'}
			<p>
				{lookup.status === 'ocean'
					? 'No data here: this grid cell is ocean, a large lake or has no snow data.'
					: 'There is no data for this location in the current dataset.'}
			</p>
		{:else if lookup && history && head}
			<section class="box headline">
				<h3>Chance of a white Christmas</h3>
				<!-- read out when the place or rule changes: the number and its line, not the menu -->
				<div aria-live="polite">
					<p class="big">
						<span data-testid="headline">{formatPct(head.p)}</span>
						{#if head.p !== null}<span class="big-unit">chance</span>{/if}
					</p>
					{#if head.p !== null}
						<p>
							<strong>{frequencyLine(definition.label, head.p)}</strong>
							<span class="muted">({head.nWhite} of {head.nValid} years, {headWin?.label})</span>
						</p>
					{:else}
						<p>
							Not enough years with data in {headWin?.label} ({head.nValid} of {headWin
								? headWin.end - headWin.start + 1
								: '?'}); a value needs at least 80% of the years.
						</p>
					{/if}
				</div>
				<label class="def">
					<span class="visually-hidden">Definition</span>
					<select value={definition.id} onchange={(e) => ondefinition(e.currentTarget.value)}>
						{#each manifest.definitions as d (d.id)}
							<option value={d.id}>{d.label}</option>
						{/each}
					</select>
				</label>
				<p class="muted small">
					{plainDefinition(definition.id, definitionText(manifest, definition, threshold))}
					<a href={resolve('/methodology')} data-testid="how-link">How we calculate this</a>
				</p>

				{#if history.glacier}
					<p class="note">
						This cell is in the glacier mask: snow lies here all year, so it says little about
						Christmas weather.
					</p>
				{/if}
			</section>

			{#if fc}
				<section class="box forecast" data-testid="panel-forecast">
					<h3>Christmas {fc.season} forecast</h3>
					{#if fc.available_from[definition.id]}
						<p data-testid="forecast-depth">
							{definition.label}: forecast from {dayLabel(fc.available_from[definition.id])}.
						</p>
					{:else if fcDepth && fcGlacier}
						<p data-testid="forecast-depth">
							Glacier in the forecast model: snow lies here all year, so the forecast says nothing
							about Christmas.
						</p>
					{:else if fcDepth && fcDepth.count !== null}
						<p data-testid="forecast-depth">
							<strong>{forecastSummary(fcDepth.count, fcMembers)}</strong>
							show snow on the ground {depthLabel}{lookup?.forecastMoved
								? ' (nearest land in the forecast)'
								: ''}.
							{#if fcNormal && fcNormal.p !== null}
								<span class="muted">Usually {formatPct(fcNormal.p)}.</span>
							{/if}
						</p>
					{:else if fcDepth}
						<p data-testid="forecast-depth">
							No forecast here: the forecast model sees only sea around this place.
						</p>
					{/if}
					{#if fc.available_from.snowfall}
						<p data-testid="forecast-snowfall">
							Snow falling: forecast from {dayLabel(fc.available_from.snowfall)}.
							{#if sfNormal}
								<span class="muted">
									Usually {sfNormal.pct}% of years have {snowfallPhrase(sfNormal.mm)}.
								</span>
							{/if}
						</p>
					{:else if fcSnow && fcSnow.count !== null}
						<p data-testid="forecast-snowfall">
							Snow falling: <strong>{forecastSummary(fcSnow.count, fcMembers)}</strong>
							show {snowfallPhrase(fc.snowfall?.amount_mm_we)}{lookup?.forecastMoved
								? ' (nearest land in the forecast)'
								: ''}.
							{#if sfNormal && sfNormal.mm === (fc.snowfall?.amount_mm_we ?? 2)}
								<span class="muted">Usually {sfNormal.pct}%.</span>
							{:else if sfNormal}
								<!-- the forecast and the bundle's normal use different amounts until a new release -->
								<span class="muted">
									Usually {sfNormal.pct}% (counted with a slightly different amount).
								</span>
							{/if}
						</p>
					{/if}
					<p class="muted small">
						{#if fc.status === 'ok'}{runLabel(fc)}.{/if}
						It comes from a weather forecast model, so it can differ from the history below.
						{#if fc.status === 'ok'}{leadNote(
								fc,
								selection.period === 'snowfall' ? 'snowfall' : definition.id
							)}{/if}
					</p>
				</section>
			{/if}

			<section class="box">
				<h3>Every Christmas since {strip[0]?.year}</h3>
				<YearStrip {strip} window={headWin} {depthLabel} />
			</section>

			{#if (pThen && pNow && thenWin && nowWin) || decades.length || trend}
				<section class="box">
					<h3>How the chance of snow has changed over time</h3>
					{#if pThen && pNow && thenWin && nowWin}
						<div class="thenNow">
							<div>
								<span class="muted">{thenWin.label}</span>
								<strong>{formatPct(pThen.p)}</strong>
							</div>
							<span class="arrow" aria-hidden="true">→</span>
							<div>
								<span class="muted">{nowWin.label}</span>
								<strong>{formatPct(pNow.p)}</strong>
							</div>
							{#if pThen.p !== null && pNow.p !== null}
								<div class="delta">{formatPp(pNow.p - pThen.p, 'points')}</div>
							{/if}
						</div>
					{/if}
					{#if decades.length}
						<h4>By decade</h4>
						<DecadeBars {decades} />
					{/if}
					{#if trend}
						<h4>Trend {full.label}</h4>
						{#if fullRun}
							<p>
								<strong>No trend:</strong>
								{fullRun === 'white' ? 'snow on the ground' : 'no snow'} in every year with data.
							</p>
						{:else if trend.pValue < 0.1}
							<p>
								<strong>{formatPp(trend.perDecade, 'points per decade')}</strong>
								<span class="muted">
									(likely between {formatPp(trend.low90, 'and')}
									{formatPp(trend.high90, '').trim()})
								</span>
							</p>
						{:else}
							<p>
								<strong>No clear trend.</strong> The change ({formatPp(
									trend.perDecade,
									'points per decade'
								)}) could be chance.
							</p>
						{/if}
						<p class="muted small" class:hidden={!!fullRun}>
							Snow at Christmas varies a lot from year to year, so read this as a direction, not a
							forecast.
						</p>
					{/if}
				</section>
			{/if}

			{#if showFuture && lookup.projection}
				<section class="box">
					<h3>White Christmas in a warmer world</h3>
					<FutureRanges
						levels={manifest.projections.warming_levels}
						values={lookup.projection}
						{baseline}
						baselineLabel={nowWin?.label ?? ''}
					/>
					<p class="muted small">
						For snow on Christmas Day, from {manifest.projections.models.length} climate models. The range
						shows where most of the models lie.
					</p>
				</section>
			{/if}

			<p class="muted small fine">
				Average over a 9 km square around {latLonLabel(
					lookup.centre.lat,
					lookup.centre.lon
				)}{lookup.moved ? ' (nearest land)' : ''}, not your garden.
			</p>
		{/if}
	</div>
</aside>

<style>
	/* each part of the panel in its own box, under a title */
	.box {
		margin: 0 0 12px;
		padding: 10px 12px;
		border-radius: 8px;
		background: var(--accent-soft);
	}
	.box p {
		margin: 4px 0;
	}
	.seen {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 1.15rem;
	}
	/* the Snow now map's colours (satellite.ts SNOW_NOW_COLORS); white needs an edge */
	.swatch {
		width: 16px;
		height: 16px;
		border-radius: 4px;
		border: 1px solid rgb(0 0 0 / 0.25);
	}
	.swatch.snow {
		background: #fff;
	}
	.swatch.no_snow {
		background: rgb(93 138 91);
	}
	.panel {
		position: absolute;
		z-index: 6;
		top: 12px;
		right: 12px;
		bottom: 12px;
		width: 380px;
		display: flex;
		flex-direction: column;
		background: var(--surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		overflow: hidden;
	}
	header {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 14px 12px 8px 16px;
		border-bottom: 1px solid var(--line);
	}
	.heading {
		flex: 1;
		min-width: 0;
	}
	h2 {
		margin: 0;
		font-size: 1.2rem;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}
	.heading p {
		margin: 2px 0 0;
		font-size: 0.88rem;
	}
	.grip {
		display: none;
	}
	.close {
		flex: none;
		padding: 4px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.close:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.body {
		overflow-y: auto;
		padding: 12px 16px 16px;
		overscroll-behavior: contain;
	}
	h3,
	h4 {
		margin: 0 0 6px;
		font-size: 0.82rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--muted);
		font-weight: 650;
	}
	/* sub-headings inside a box */
	h4 {
		margin: 14px 0 6px;
		font-size: 0.74rem;
	}
	.big {
		display: flex;
		align-items: baseline;
		gap: 8px;
		font-size: 2.6rem;
		font-weight: 700;
		line-height: 1.05;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.big-unit {
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: 0;
	}
	.def select {
		width: 100%;
		margin-top: 4px;
		padding: 6px 8px;
		font: inherit;
		font-size: 0.9rem;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
	}
	.small {
		font-size: 0.8rem;
		line-height: 1.4;
	}
	.note {
		padding: 8px 10px;
		font-size: 0.85rem;
		background: var(--surface);
		border-radius: 6px;
	}
	.thenNow {
		display: flex;
		align-items: flex-end;
		flex-wrap: wrap;
		gap: 4px 12px;
	}
	.thenNow > div {
		display: flex;
		flex-direction: column;
		font-size: 0.85rem;
	}
	.thenNow strong {
		font-size: 1.4rem;
		font-variant-numeric: tabular-nums;
	}
	.arrow {
		font-size: 1.3rem;
		color: var(--muted);
		padding-bottom: 2px;
	}
	.delta {
		margin-left: auto;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--surface);
		font-variant-numeric: tabular-nums;
		font-size: 0.9rem;
		align-self: center;
	}
	.hidden {
		display: none;
	}
	.fine {
		margin-top: 8px;
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}

	@media (max-width: 720px) {
		.panel {
			top: auto;
			left: 0;
			right: 0;
			bottom: 0;
			width: auto;
			max-height: 42%;
			border-radius: var(--radius) var(--radius) 0 0;
			transition: max-height 0.2s ease;
		}
		.panel.expanded {
			max-height: calc(100% - 12px);
		}
		header {
			position: relative;
			padding-top: 22px;
		}
		/* touch target at least 44 px tall (WCAG 2.5.8 asks for 24) */
		.grip {
			display: block;
			position: absolute;
			z-index: 1;
			top: 0;
			left: 50%;
			transform: translateX(-50%);
			width: 120px;
			height: 44px;
			padding: 0;
			border: 0;
			background: transparent;
			cursor: pointer;
		}
		.handle {
			display: block;
			width: 40px;
			height: 4px;
			margin: 8px auto 0;
			border-radius: 2px;
			background: var(--line);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.panel {
			transition: none;
		}
	}
</style>
