# White Christmas: website

A static, map-first site that shows how likely a white Christmas is anywhere on Earth, how that
changed since 1950 and how it changes in a warmer world. It is a SvelteKit app built with
`@sveltejs/adapter-static`, using MapLibre GL JS with PMTiles for the map and plain SVG for the charts.

The site reads only the files described in the **web data contract** (`manifest.json`,
`tiles/*.pmtiles`, `points/`, `proj/`, `places.json` and `regions.json`). The pipeline
(`src/whitexmas/export/`) writes them, and the site never assumes anything the manifest doesn't list.

## Quick start

```sh
cd web
npm ci
npm run fixtures   # writes a small FAKE dataset to fixtures/data/
npm run dev        # http://localhost:$PANE_PORT (or 5173), using the fixtures
```

## Data

| Where                          | Used by                        | How                                                                                                 |
| ------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `fixtures/data/` (git-ignored) | `npm run dev`, tests           | `npm run fixtures`; the dev server serves it at `<base>/__fixtures/data/`                           |
| `static/data/` (git-ignored)   | a local build with real data   | `whitexmas export --web-out web/static/data` (pipeline); adapter-static copies it into `build/data` |
| `build/data/` on GitHub Pages  | production                     | `pages.yml` unpacks the release bundle `whitexmas-web-data-<version>.tar.gz` there                  |
| `build/data/forecast/`         | production, This Christmas tab | `pages.yml` unpacks the newest `whitexmas-forecast.tar.gz` (release `forecast-<year>`) there        |

The app fetches data from `PUBLIC_DATA_BASE`. It defaults to `<base>/data` in a build and to the
fixtures in `vite dev`. To develop against real pipeline output, fill `static/data/` (from
`whitexmas export --web-out web/static/data`, or by copying an export), put
`PUBLIC_DATA_BASE=/data` in `web/.env.local` (git-ignored), and run `npm run dev`. A variable set
on the command line is lost when the dev server regenerates its env module, and Git Bash rewrites
`/data` into a Windows path unless `MSYS_NO_PATHCONV=1` is set. Remove `.env.local` again before
building for a base path.

The fixture data is obviously fake: a smooth latitude gradient with made-up mountains, lakes and a
glacier, over 17 point tiles in central Europe and around the Great Lakes, 56 real city names
(GeoNames) with fake values, 11 regions and 19 layers: both thresholds of contract v1.5 (a
"calibrated" 5 cm default and the raw 1 cm, with a made-up calibration; the site offers only the
calibrated one, and old `th=raw` links fall back to it), and projections. When the
`data_version` contains `fixture`, the site shows a "fixture data" banner.
`node scripts/make-fixture-data.mjs --no-projections` writes a dataset without projections.
The fixtures include a fake Christmas forecast (`forecast/`); `--forecast pending` writes the state
before Christmas is within forecast range, `--forecast none` leaves it out.

### Christmas forecast (contract v1.7, additive, optional)

`forecast/forecast.json` (format `wx-forecast-v1`) is written by `whitexmas forecast` and
refreshed twice a day in December by `.github/workflows/forecast.yml`, which publishes it as the
asset `whitexmas-forecast.tar.gz` of the release `forecast-<year>`; `pages.yml` unpacks the
newest one into `build/data/forecast/` on every deploy. The manifest is unchanged. Fields:

- `status`: `ok`, or `pending` before Christmas is in range (then no `layers`, `snowfall` or
  `grid`); `available_from`: rule id (or `snowfall`) to the date it comes into range;
- `run`: `time`, `reaches` (last valid time), `members`; `normal_window`: the window to compare
  with (`1996_2025`);
- `layers`: like manifest layers, `kind: "forecast"`, with `definition` and `threshold`,
  `colormap: "probability"` (share of members in %); `snowfall`: `{rule, amount_mm_we, layer}`
  (the layer's `threshold` is `null`);
- `grid`: member counts per cell as gzipped `uint8[band][ny][nx]` on the 0.25° grid
  (`lat0` 90 to the south, `lon0` -180 to the east), `255` = sea, bands as listed in `bands`.
  A last band `{definition: "glacier", threshold: null}` (v1.8, additive) holds `1` where the
  model keeps a glacier or ice sheet (median member ≥ `glacier_sd_m_we` m w.e.), `0` elsewhere on
  land; it is not a layer, and the panel shows a glacier note there instead of the count.

The site loads it next to the manifest; when the file is missing or unreadable there is no
This Christmas tab and nothing else changes.

### "Snow falling" normal (contract v1.8, additive, optional)

When ERA5-Land snowfall has been downloaded, `whitexmas export` adds

- a layer `probability__snowfall__<window>` (`kind: "probability"`, `definition: "snowfall"`,
  `window` = the forecast's normal window, the default `threshold`): the share of years with at
  least `amount_mm_we` of snowfall on one of Dec 24–26 (UTC days). `snowfall` is not one of the
  manifest's `definitions`, so the Historical tab never offers it; the This Christmas tab uses it as the
  normal of "Snow falling";
- a manifest block `snowfall`: `{rule, amount_mm_we, window, layer, grid}`, where `grid` is
  `snowfall/normal_<window>.bin.gz` (format `wx-sfgrid-v1`): gzipped `uint8[ny][nx]` percent on the
  0.1° cube grid (`lat0` 90, `lon0` -180, `nx` 3600, `ny` 1801), `255` = no data. The place panel
  reads it at the place's cell ("Usually 37% (1996–2025, ERA5-Land)").

Without the block the site works as before (no normal switch for snow falling).

## Scripts

| Script                           | What it does                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                    | Dev server with the fixtures                                                                                               |
| `npm run build`                  | Static build into `build/` (`BASE_PATH` and `PUBLIC_SITE_URL`, see below)                                                  |
| `npm run check:build`            | Checks `build/` matches `BASE_PATH` / `PUBLIC_SITE_URL` (no stray `/white_xmas`, no `kochal.github.io` on a custom domain) |
| `npm run build:fixtures`         | Build, then copy the fixtures into `build/data/`                                                                           |
| `npm run preview`                | Serve `build/` like GitHub Pages (base path, 404.html, range requests)                                                     |
| `npm run check`                  | `svelte-check` (TypeScript)                                                                                                |
| `npm run lint`                   | Prettier and ESLint                                                                                                        |
| `npx vitest run`                 | Unit tests (data layer, decoders, statistics, fixture writer)                                                              |
| `npm run test:e2e`               | Playwright smoke test against the built site and fixtures (desktop + mobile)                                               |
| `E2E_REAL=1 npx playwright test` | The same smoke test against real data in `static/data/`                                                                    |
| `npm run fixtures`               | Regenerate `fixtures/data/`                                                                                                |

On Windows Git Bash, prefix `BASE_PATH=/white_xmas` with `MSYS_NO_PATHCONV=1` so the path isn't rewritten.
Build both ways with `BASE_PATH=/white_xmas PUBLIC_SITE_URL=https://kochal.github.io/white_xmas npm run build`
or `BASE_PATH= PUBLIC_SITE_URL=https://snowatchristmas.com npm run build`, each followed by `npm run check:build` (it needs the site URL: `PUBLIC_SITE_URL` or `--site-url`).

## Configuration (build-time environment variables)

| Variable               | Default                                         | Purpose                                                                 |
| ---------------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| `BASE_PATH`            | `''`                                            | `paths.base`; `/white_xmas` on github.io, `''` on the custom domain     |
| `PUBLIC_DATA_BASE`     | `<base>/data` (build), fixtures (dev)           | Base URL of the web data; may be absolute                               |
| `PUBLIC_SITE_URL`      | `https://kochal.github.io/white_xmas`           | Absolute URL (with the base path) for canonical and social preview tags |
| `PUBLIC_DOWNLOADS_URL` | `https://github.com/Kochal/white_xmas/releases` | Downloads page links                                                    |

## Performance

First-load JS is about 70 KB gzipped and the page CSS is inlined. MapLibre (about 293 KB gzipped,
plus its 155 KB worker) loads after the first paint. The map starts with a plain background and
the climate layer, then switches to a slimmed basemap (no buildings, POIs, road labels or minor
roads; see `src/lib/map/basemap.ts`).

Lighthouse on the built site with the fixtures, served locally with gzip
(`npm run build:fixtures && npm run preview`, then `npx lighthouse http://localhost:4173/`):

- desktop: performance 99–100;
- mobile (simulated slow 4G, 4× CPU): about 80 (FCP 1.6 s, LCP 1.7 s), where the remaining
  blocking time is MapLibre's own evaluation and the first GL renders;
- accessibility, best practices and SEO: 100.

Place search over the full ~34k-place list takes about 1–10 ms per keystroke on a desktop
(`src/lib/data/search.bench.spec.ts`).

## Deploying to GitHub Pages

`.github/workflows/pages.yml` builds the site with `BASE_PATH=/white_xmas` (or at the domain root, see
[docs/custom-domain.md](../docs/custom-domain.md)), downloads
`whitexmas-web-data-<version>.tar.gz` from the release tagged `data-<version>`, unpacks it into
`build/data/` and deploys with `actions/deploy-pages`. It runs on manual dispatch, and on pushes to
`main` only when the repo variable `PAGES_ENABLED` is `true`.

One-time setup, done by the repository owner:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. **Settings → Environments → `github-pages`**: allow deployments from `main` (the default rule
   created with Pages usually does this already).
3. Optionally, under **Settings → Secrets and variables → Actions → Variables**, set:
   - `PAGES_ENABLED` = `true` to deploy on every push to `main`;
   - `DATA_VERSION` (e.g. `2026.1`) to pin the data bundle; otherwise the latest `data-*` release is used;
   - `PAGES_CUSTOM_DOMAIN` (e.g. `snowatchristmas.com`) to build for that domain's root instead of
     `/white_xmas`; set it only as part of the cutover in [docs/custom-domain.md](../docs/custom-domain.md).
4. Create the data release (pipeline side): tag `data-<version>` with the asset
   `whitexmas-web-data-<version>.tar.gz`.
5. **Actions → pages → Run workflow.** Before a data release exists, untick `require_data` to
   deploy the site alone as a placeholder.

The bundle may contain the data tree at its root or inside one folder; the workflow uses the
shallowest `manifest.json` and checks that `schema_version` is `1`.

## Layout

```
web/
  src/lib/data/       manifest, point-tile decoders, derivations, places, regions, cache (unit-tested)
  src/lib/map/        MapLibre + PMTiles map, layer selection, legend
  src/lib/components/ place panel, year strip, charts, search
  src/routes/         / (map), /rankings, /methodology, /downloads, /about
  scripts/            fixture generator, Pages-like static server, OG image
  e2e/                Playwright smoke test
```

## Credits

Climate data: ERA5-Land (Copernicus Climate Change Service), processed by the pipeline in this
repository. Place names: GeoNames (CC BY 4.0). Country boundaries: Natural Earth. Basemap:
OpenFreeMap, © OpenMapTiles, data © OpenStreetMap contributors.
