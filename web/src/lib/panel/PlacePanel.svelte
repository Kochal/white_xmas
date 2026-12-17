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
	import { plainDefinition } from '#lib/format/plain.ts';
	import { DEFAULT_WARMING_LEVEL, isFuture, type Selection } from '#lib/map/layers.ts';
	import { leadNote } from '#lib/data/forecast.ts';
	import { headlines, runLine } from './headlines.ts';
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

	/** The two headlines at the top: the forecast, or the normal when there is none here. */
	const hl = $derived(
		headlines({
			forecast: fc,
			rule: definition.id,
			depth: fcDepth,
			snowfall: fcSnow,
			glacier: fcGlacier,
			depthNormal: fcNormal?.p ?? null,
			snowfallNormal: sfNormal?.pct ?? null
		})
	);
	/** The forecast and the bundle's snowfall normal use different amounts until a new release. */
	const sfOtherAmount = $derived(
		!!sfNormal && !!fc?.snowfall && sfNormal.mm !== fc.snowfall.amount_mm_we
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
			{#if hl.depth || hl.snowfall}
				<section class="box lead" data-testid="panel-forecast">
					<h3>
						{fc && (hl.depth?.forecast || hl.snowfall?.forecast)
							? `Christmas ${fc.season} forecast`
							: 'Chance of snow at Christmas'}
					</h3>
					<!-- read out when the place or rule changes -->
					<div aria-live="polite">
						{#if hl.depth}
							<div class="hl" data-testid="forecast-depth">
								<span class="hl-num">{hl.depth.big}</span>
								<p>
									{#if hl.depth.forecast}
										chance of snow on the ground.
										{#if hl.depth.normal}<span class="muted">
												Historically {hl.depth.normal} chance.
											</span>{/if}
									{:else}
										chance of snow on the ground, historically ({fcNormalWin?.label}).
									{/if}
								</p>
							</div>
							{#if hl.depth.why && hl.depth.why !== hl.snowfall?.why}
								<p class="muted small why">{hl.depth.why}</p>
							{/if}
						{/if}
						{#if hl.snowfall}
							<div class="hl" class:sep={!!hl.depth} data-testid="forecast-snowfall">
								<span class="hl-num">{hl.snowfall.big}</span>
								<p>
									{#if hl.snowfall.forecast}
										chance of fresh snow falling Dec 24–26.
										{#if hl.snowfall.normal}<span class="muted">
												Historically {hl.snowfall.normal}{sfOtherAmount
													? ' (counted with a slightly different amount)'
													: ''}.
											</span>{/if}
									{:else}
										chance of fresh snow falling Dec 24–26, historically ({sfNormal?.window}).
									{/if}
								</p>
							</div>
							{#if hl.snowfall.why}
								<p class="muted small why">{hl.snowfall.why}</p>
							{/if}
						{/if}
					</div>
					{#if fc && fc.status === 'ok' && (hl.depth?.forecast || hl.snowfall?.forecast)}
						<p class="muted small run" data-testid="forecast-run">
							{runLine(fc)}{lookup.forecastMoved ? ', nearest land in the forecast' : ''}.
							{leadNote(fc, selection.period === 'snowfall' ? 'snowfall' : definition.id)}
						</p>
					{/if}
				</section>
			{/if}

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
						current={isFuture(selection.kind) ? Number(selection.period) : DEFAULT_WARMING_LEVEL}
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
	/* the historical chance: smaller than the forecast headlines above, so it does not read as
	   this year's chance */
	.big {
		display: flex;
		align-items: baseline;
		gap: 6px;
		font-size: 1.7rem;
		font-weight: 700;
		line-height: 1.05;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.big-unit {
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: 0;
	}
	/* the headlines: big numbers, the sentence small beside them */
	.hl {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 6px 0;
	}
	.hl-num {
		flex: none;
		min-width: 3.2ch;
		font-size: 2.6rem;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	/* snow on the ground and snow falling: apart, with a thin line between */
	.hl.sep {
		margin-top: 14px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	.box .hl p {
		margin: 0;
		font-size: 0.95rem;
		line-height: 1.35;
	}
	.box .why {
		margin: -2px 0 8px;
	}
	.box .run {
		margin-top: 8px;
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
