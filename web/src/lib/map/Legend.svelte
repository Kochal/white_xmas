<script lang="ts">
	import type { Colormap, Layer } from '#lib/data/manifest.ts';
	import { resolve } from '$app/paths';
	import { inTenYears, signed } from '#lib/format/format.ts';
	import { snowfallPhrase } from '#lib/format/plain.ts';

	interface Props {
		layer: Layer | null;
		colormap: Colormap | null;
		title: string;
		subtitle: string;
		glaciers: boolean;
		/** Label of the projections' baseline window (manifest.projections.baseline_window). */
		baselineLabel?: string;
		/** Forecast (contract v1.7): ensemble size, snowfall view, not in range yet. */
		members?: number;
		snowfall?: boolean;
		pending?: boolean;
		/** pending past the day the forecast was due: the update is late */
		late?: boolean;
		/** Snow-falling amount in mm water equivalent (forecast.snowfall / manifest.snowfall). */
		snowfallMm?: number;
		/** Snow now: the latest clear view up to `snowDay` (null: not available, undefined: loading). */
		snowNow?: boolean;
		snowDay?: string | null;
	}

	let {
		layer,
		colormap,
		title,
		subtitle,
		glaciers,
		baselineLabel = '',
		members = 0,
		snowfall = false,
		pending = false,
		late = false,
		snowfallMm = undefined,
		snowNow = false,
		snowDay = undefined
	}: Props = $props();
	let more = $state(false);

	const gradient = $derived.by(() => {
		if (!colormap) return '';
		const [lo, hi] = colormap.domain;
		const stops = colormap.stops.map(
			([v, c]) => `${c} ${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`
		);
		return `linear-gradient(to right, ${stops.join(', ')})`;
	});

	interface Tick {
		pos: number;
		label: string;
	}

	const ticks = $derived.by((): Tick[] => {
		if (!colormap) return [];
		const [lo, hi] = colormap.domain;
		const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
		if (layer?.kind === 'probability' || layer?.kind === 'projection' || layer?.kind === 'forecast')
			return [0, 25, 50, 75, 100].map((v) => ({ pos: at(v), label: `${v}%` }));
		const mid = (lo + hi) / 2;
		return [lo, mid, hi].map((v) => ({
			pos: at(v),
			label: v === mid ? '0' : `${signed(v, 0)}${v === hi ? '+' : ''}`
		}));
	});

	const caption = $derived.by(() => {
		if (!layer) return '';
		switch (layer.kind) {
			case 'probability':
				if (layer.definition === 'snowfall')
					return `Share of years with ${snowfallPhrase(snowfallMm)}.`;
				return `Share of years with snow on the ground. 30% means ${inTenYears(30)}.`;
			case 'projection':
				return `Share of years with snow on the ground. 30% means ${inTenYears(30)}.`;
			case 'change':
				return 'Change between the two periods, in percentage points: 40% → 25% is −15.';
			case 'trend':
				return 'Change per decade since 1950, in percentage points.';
			case 'projection_change':
				return `Change compared with today${baselineLabel ? ` (${baselineLabel})` : ''}, in percentage points.`;
			case 'forecast':
				return snowfall
					? `Share of the ${members} forecast runs with ${snowfallPhrase(snowfallMm)}.`
					: `Share of the ${members} forecast runs with snow on the ground.`;
		}
	});
	// Colours come from the manifest, so the ends of the scale are named by meaning, not colour.
	const signedScale = $derived(
		layer?.kind === 'change' || layer?.kind === 'trend' || layer?.kind === 'projection_change'
	);
</script>

<section class="legend" class:more aria-label="Legend">
	<div class="head">
		<div class="titles">
			<h2>{title}</h2>
			{#if subtitle}<p class="sub">{subtitle}</p>{/if}
		</div>
		<button class="more-toggle" aria-expanded={more} onclick={() => (more = !more)}>
			{more ? 'Less' : 'Key'}
		</button>
	</div>
	{#if snowNow}
		{#if snowDay === null}
			<p class="unit always" data-testid="snow-now-unavailable">
				The satellite map can't be loaded right now. Please try again later.
			</p>
		{:else}
			<ul class="keys classes" data-testid="snow-now-key">
				<li><span class="swatch snow"></span> Snow</li>
				<li><span class="swatch bare"></span> No snow</li>
				<li><span class="swatch cloud"></span> Cloud or no data</li>
			</ul>
			<p class="unit">
				The latest clear view from space, up to three days old. Under cloud there may be snow.
				<a href={resolve('/methodology') + '#snow-now'}>About this map</a>
			</p>
			<ul class="keys">
				<li><span class="swatch none"></span> No colour: water</li>
			</ul>
		{/if}
	{:else if colormap && layer}
		<div class="bar" style:background={gradient} aria-hidden="true"></div>
		<div class="ticks" aria-hidden="true">
			{#each ticks as t (t.pos)}
				<span style:left="{t.pos}%">{t.label}</span>
			{/each}
		</div>
		{#if layer.kind === 'forecast'}
			<div class="plain" aria-hidden="true">
				<span>no run</span><span>half the runs</span><span>every run</span>
			</div>
		{:else if layer.kind === 'probability' || layer.kind === 'projection'}
			<div class="plain" aria-hidden="true">
				<span>never</span><span>1 in 2 years</span><span>every year</span>
			</div>
		{:else if signedScale}
			<div class="plain" data-testid="legend-ends">
				<span>{layer.kind === 'trend' ? 'declining' : 'fewer'}</span><span>no change</span><span>
					{layer.kind === 'trend' ? 'rising' : 'more'}
				</span>
			</div>
		{/if}
		<p class="unit">
			{caption}
			<a href={resolve('/methodology')}>How we calculate this</a>
		</p>
		<ul class="keys">
			{#if layer.kind === 'trend' && layer.hatch_insignificant}
				<li><span class="swatch hatch-light"></span> Hatched: could be chance</li>
			{/if}
			{#if layer.kind === 'projection_change' && layer.hatch_disagreement}
				<li>
					<span class="swatch hatch-light"></span> Hatched: the models disagree on up or down
				</li>
			{/if}
			{#if glaciers && !snowfall && layer.definition !== 'snowfall'}
				<li><span class="swatch glacier"></span> Hatched grey: glacier, snow all year</li>
			{/if}
			<li><span class="swatch none"></span> No colour: ocean or no data</li>
		</ul>
	{:else if pending}
		<p class="unit" data-testid="legend-pending">
			{late
				? 'No forecast yet: the update is late.'
				: 'No forecast yet: forecasts reach only 15 days ahead.'}
		</p>
	{:else}
		<p class="unit">There's no map layer for this combination. Click a place to see its numbers.</p>
	{/if}
</section>

<style>
	.legend {
		padding: 10px 12px 8px;
		background: var(--surface);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		font-size: 0.82rem;
		width: 280px;
		max-width: calc(100vw - 32px);
	}
	.head {
		display: flex;
		align-items: flex-start;
		gap: 8px;
	}
	.more-toggle {
		display: none;
		margin-left: auto;
		padding: 1px 8px;
		font: inherit;
		font-size: 0.75rem;
		color: var(--accent);
		background: var(--accent-soft);
		border: 0;
		border-radius: 999px;
		cursor: pointer;
	}
	@media (max-width: 720px) {
		.legend {
			width: 230px;
			padding: 8px 10px 6px;
			font-size: 0.75rem;
		}
		.more-toggle {
			display: inline-block;
		}
		.legend:not(.more) .unit,
		.legend:not(.more) .keys,
		.legend:not(.more) .plain {
			display: none;
		}
		/* Snow now: the three classes always show, so gaps aren't read as no snow */
		.legend:not(.more) .keys.classes {
			display: grid;
		}
		.legend:not(.more) .unit.always {
			display: block;
		}
	}
	.titles {
		flex: 1;
		min-width: 0;
		margin-bottom: 6px;
	}
	.sub {
		margin: 1px 0 0;
		color: var(--muted);
		font-size: 0.78rem;
	}
	h2 {
		margin: 0;
		font-size: 0.85rem;
		font-weight: 650;
	}
	.bar {
		height: 12px;
		border-radius: 3px;
		border: 1px solid var(--line);
	}
	.ticks {
		position: relative;
		height: 16px;
		margin: 2px 8px 0;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.ticks span {
		position: absolute;
		transform: translateX(-50%);
		white-space: nowrap;
	}
	.plain {
		display: flex;
		justify-content: space-between;
		color: var(--text);
		font-size: 0.78rem;
	}
	.unit {
		margin: 4px 0 6px;
		color: var(--muted);
		line-height: 1.35;
	}
	.keys {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 3px;
		color: var(--muted);
	}
	.keys li {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.swatch {
		display: inline-block;
		flex: none;
		width: 18px;
		height: 12px;
		border: 1px solid var(--line);
		border-radius: 2px;
	}
	.glacier {
		background: repeating-linear-gradient(135deg, #969696 0 2px, #e0e0e0 2px 6px);
	}
	.hatch-light {
		background: repeating-linear-gradient(135deg, #5a5a5a 0 2px, #f7f7f7 2px 6px);
	}
	/* the colours of satellite.ts SNOW_NOW_COLORS; white needs a darker edge */
	.snow {
		background: #fff;
		border-color: #8a929c;
	}
	.bare {
		background: rgb(93 138 91 / 0.6);
	}
	.cloud {
		background: rgb(128 133 140 / 0.8);
	}
	/* the dark map's cloud grey (SNOW_NOW_COLORS_DARK) */
	@media (prefers-color-scheme: dark) {
		.cloud {
			background: rgb(185 190 198 / 0.75);
		}
	}
	.classes {
		margin-bottom: 2px;
		color: var(--text);
	}
	.none {
		background: transparent;
		border-style: dashed;
	}
</style>
