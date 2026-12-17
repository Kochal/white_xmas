# Methodology

This page explains where the numbers on the map come from, what they mean and where they can
mislead. Everything is computed by [open-source code](https://github.com/Kochal/white_xmas), so
anyone can reproduce it.

## The data: ERA5-Land

We use **ERA5-Land**, a global reanalysis of the land surface produced by the European Centre for
Medium-Range Weather Forecasts (ECMWF) for the Copernicus Climate Change Service (C3S). A
reanalysis combines a weather model with millions of past observations to reconstruct the weather
everywhere on Earth, hour by hour, back to 1950.

- **Grid:** cells of about 9 km in mid-latitudes (cells get narrower towards the poles). We
  calculate snow on land only.
- **Variable:** snow depth, in centimetres of snow. Snow depth is an **average over the whole
  9 km cell**: "5 cm" therefore means "5 cm of snow on average across the cell", which is not the
  same as snow depth at one spot.
- **Time period covered:** every 24, 25 and 26 December from **1950 to 2025** (76 years).
- **Daily values:** we download the official _daily statistics_ product
  (`derived-era5-land-daily-statistics`), which averages the 24 hourly values of each day. A day
  is a **UTC calendar day** (see limitations).
- **Land only:** ERA5-Land also simulates snow on lakes and coastal water. Cells that are mostly
  sea or lake (land-sea mask below 0.5, or lake cover of 0.5 or more) are left blank, so Lake
  Michigan or Lake Ladoga show as water rather than as land with little snow.

Snow depth is stored rounded _down_ to whole centimetres, and thresholds are whole centimetres,
so "at least 5 cm" means exactly that.

## What counts as a white Christmas

A grid cell has a white Christmas in a given year when ERA5-Land's daily-mean snow depth reaches the
5 cm threshold. Otherwise the year counts as _green_: no snow, or too little.

### The threshold: 5 cm, calibrated to weather stations (default)

Most people mean "snow on the ground", and weather services count that as at least 1 cm on a
snow ruler. However, ERA5-Land is a model output and simulates too much snow in the lowlands. So
taking ERA5-Land snow depth at ≥ 1 cm produces a much higher chance of a white Christmas than
actually observed: compared with weather stations it gives a white Christmas Day about
**24 percentage points too often** (Munich 59 % against about 34 % measured, Chicago 73 % against
39 %, each over the station's own years; see the station check below).

Comparing with 30 weather stations, we have chosen a threshold of **5 cm snow depth in
ERA5-Land**, which best matches "at least 1 cm measured at a weather station" (see below).

### The three rules

| Rule                                | Condition                                | Notes                                                 |
| ----------------------------------- | ---------------------------------------- | ----------------------------------------------------- |
| **Snow on Christmas Day** (default) | on 25 December                           | "Snow on the ground on Christmas Day."                |
| **Snow on all three days**          | on each of 24, 25 and 26 December        | The German Weather Service (DWD) rule; the strictest. |
| **Snow on any of the three days**   | on at least one of 24, 25 or 26 December | The most lenient.                                     |

The **probability** of a white Christmas is the share of years in a period that were white. For
example, 30 % over 1996–2025 means 9 of those 30 Christmases were white. The map's **Historical**
tab shows it for each period.

## Checked against weather stations

We checked ERA5-Land against 46 weather stations that measured snow depth on 25 December for
decades, from NOAA's Global Historical Climatology Network (GHCN-Daily), and used 30 of them for
the calibration.

- **Observed:** a station has a white Christmas Day when its snow depth on 25 December is at least
  1 cm. US stations report whole inches: there it means at least half an inch, which the observer
  rounds to a whole inch (about 1.3 cm).
- **ERA5-Land:** the same grid cell the map uses for that location, daily-mean snow depth on
  25 December, over exactly the years the station covers.
- **Stations:** 46 with at least 15 overlapping years. 30 are used for the calibration, covering
  the United States (12), Canada (6), Germany (4), Norway (3), Switzerland (2), Sweden, the
  Netherlands and Austria (one each). Left out: 9 that are white almost every year (every
  threshold agrees there), 4 with patchy records (often reporting snow only when there is some,
  which inflates their frequency), and 3 whose cell is more than 200 m higher or lower than the
  station (valley towns under a mountain cell, such as Sion).
- **Result:**

  | ERA5-Land threshold  | Mean difference to stations | Typical error per station |
  | -------------------- | --------------------------- | ------------------------- |
  | ≥ 1 cm (raw)         | +24.3 percentage points     | 24.3 pp                   |
  | ≥ 4 cm               | +4.6 pp                     | 9.0 pp                    |
  | **≥ 5 cm (default)** | **+0.3 pp**                 | **8.1 pp**                |
  | ≥ 6 cm               | −2.4 pp                     | 8.4 pp                    |

  At 5 cm, ERA5-Land and the station agree on white or green in 84 % of station-years. Repeating
  the choice 30 times, each time leaving one station out, picks 5 cm 29 times and 6 cm once.
  Using the morning measurement instead of the daily mean (06 UTC in Europe, 12–13 UTC in North
  America) changes the difference by less than one percentage point.

- **Scope:** the 30 stations are in Europe and North America, between 40° and 70° N, from sea level
  to 1,611 m (Denver). The calibration is not tested for high mountains, other climates or the
  Southern Hemisphere, where 25 December is midsummer. Individual places can still be off by about
  8 percentage points either way, more in the semi-arid interior of North America, where ERA5-Land
  stays too snowy even at 5 cm.

## Periods

- **1950–2025:** the full record.
- **1961–1990 and 1996–2025:** two 30-year "climate normals", for a _then versus now_ comparison.
- **Decades** ending in the latest year: 2016–2025, 2006–2015, …, 1956–1965.

A probability is shown only where at least 80 % of the years in the period have data, which in
practice means every land cell.

## Change and trend

- **Change** is the difference between the two normals, 1996–2025 minus 1961–1990, in percentage
  points (pp). From 40 % to 25 % is a change of −15 pp.
- **Trend** is a straight line fitted (ordinary least squares) through the 76 yearly white/green
  outcomes, expressed in percentage points per decade.
- **Is the trend real?** Whether a Christmas is white depends heavily on the weather of a few days,
  so the yearly series is very noisy. We test each cell with the **Mann-Kendall test**, a standard
  test for a monotonic trend that makes no assumption about the distribution (with the correction
  for tied values, which matters for a series of zeros and ones). Where the test gives p ≥ 0.1, the
  trend could easily be chance, and the trend map **hatches** the cell. Cities in the search list
  show a trend only when p < 0.1.
- We do **not** show trends for single decades: a slope through ten yes/no values is mostly noise.
  For decades we show the probability itself, so you can compare them.

## Future change

The **Future** tab shows how the chance of a white Christmas changes in a warmer world: at +1.5,
+2 and +3 °C of global warming above the 1850–1900 average. It opens at +2 °C.

- **Climate models.** We use 19 global climate models (CMIP6) that publish daily snow. Each model
  is compared only with itself. We count how often it has snow on the ground at Christmas in its
  own recent past (1996–2025, the same years as the observations) and in the 20 years in which
  that model is 1.5, 2 or 3 °C warmer than in 1850–1900. Because only this change is used, a model
  that is too snowy or not snowy enough overall still tells us something useful about the change.
- **Snow in the models.** The models give snow as water, not depth. We count a day as white from
  2.5 kg of snow water per m², about 1 cm of settled snow. The result hardly depends on that
  choice, because again only each model's change is used.
- **Fewer chance effects.** One day in 20 years is a very noisy count, so for each model we use
  every day from 18 December to 1 January: the share of those days with snow on the ground is its
  Christmas snow frequency.
- **Applying the change.** The change is calculated in log-odds, the scale on which snow responds
  smoothly to temperature, which keeps every result between 0 and 100 %. It is spread from the
  models' grids (about 100 km) to ERA5-Land's 9 km grid and applied to today's chance from
  ERA5-Land (1996–2025, Snow on Christmas Day, calibrated 5 cm). Munich, for example: 27 % today,
  21 % at +1.5 °C, 18 % at +2 °C and 11 % at +3 °C. (The 34 % measured at Munich's station, above,
  is the station over its own years since 1954; the 27 % is the map's value for 1996–2025.)
- **The range.** The map and the place panel show the middle value of the 19 models (the median),
  and as the likely range the spread between them (10th to 90th percentile). On the change map,
  cells are hatched where fewer than two thirds of the models agree whether the chance goes up or
  down.
- **When.** A warming level is not a date. On a middle emissions path (SSP2-4.5) the models reach
  +1.5 °C around the 2030s and +2 °C around the 2040s. Only 7 of the 19 reach +3 °C by 2100 on
  that path, so +3 °C is labelled "late this century or later". Faster or slower emission cuts
  move these dates, but the snow at a given warming level stays about the same.
- **Choosing the models.** A model is left out if its snow amount is less than a quarter or more
  than four times ERA5-Land's, if its map of snowy Christmases matches ERA5-Land poorly (pattern
  correlation below 0.8), or if it is off by more than 35 percentage points where Christmas snow
  is uncertain.
- **Checked against the past.** We ran the method on the past: each model's change from
  1961–1990 to 1996–2025, applied to ERA5-Land's 1961–1990, compared with what ERA5-Land shows
  for 1996–2025. It got the direction right and about two thirds of the size of the decline (land
  between 25° and 75° N: −2.0 percentage points projected, −3.0 observed). Single models on their
  own did no better than assuming no change; only the median of all 19 had skill, and it still
  underestimated the decline, so the projections are, if anything, cautious.
- **Limits.** Projections exist only for Snow on Christmas Day at the calibrated threshold. Models
  work on grids of about 100 km, so mountains and coasts are smoothed: the change at a ski resort
  is the change of the 100 km box around it. 20-year windows are short, so part of the spread
  between models is chance, not model differences. Some models are already near +1.5 °C in
  1996–2025, so their +1.5 °C change is small.

The full method and results are in the
[projection notes](https://github.com/Kochal/white_xmas/blob/main/docs/projections.md).

## Glaciers and ice sheets

On glaciers and ice sheets (Greenland, Antarctica, Svalbard, high mountains) ERA5-Land carries a
permanent, very deep snowpack (a fixed 10 m of water equivalent), so every Christmas is "white".
Shown as 100 %, these areas would dominate the map and say nothing about Christmas weather. A cell
is treated as **glacier** when both:

1. ERA5-Land's own glacier mask covers at least half of the cell, and
2. it had at least 1 cm of snow on at least one of the three days in **every** year from 1950 to 2025.

Glacier cells are drawn **hatched grey** (grey lines on light grey) on every map layer and flagged
in the place panel, and they are left out of the country averages. The other hatching on the site,
for a trend that could be chance or for models that disagree, is dark lines over the colour.

## Countries

Country figures average all land cells inside each country (Natural Earth borders at 1:10 million),
weighting each cell by its area (cells shrink towards the poles, by the cosine of latitude), with
glacier cells excluded. Countries are identified by their ISO 3166 three-letter code. Where Natural
Earth draws a country as several pieces with the same code (for example Kazakhstan and the leased
Baikonur area, or Australia and its small island territories), the pieces are counted together.

## Places

The search list uses all places with at least 15,000 inhabitants from GeoNames. Each place takes the
value of the grid cell it lies in. A coastal place whose cell is classed as sea or lake uses the
nearest land cell within two cells (about 20 km); places with no land cell that close are left out.

## The falling snow on the map

The snowflakes are decoration, not data: read the colours and the place panel for numbers. Flakes
fall where the map shows a chance of snow, and more of them where the chance is higher (none below
5 %, over sea, where data is missing, or on glaciers). They fall only when the map is zoomed in to
about one country; over a continent they would be too small to see. On the Change and Trend tabs, and on the
Future tab's "Change vs today" view, the snow follows the chance itself: the later period of the
change, the trend's period, or the projected chance at the same warming level. If the data has no
such chance map, no snow falls. The animation can be switched off under the map layers, and it
stays off when your device asks for reduced motion. The animation follows the layer shown, and it is
off on Snow now: that tab shows what satellites saw, not a chance.

## Christmas forecast

From about 11 December the map has a **This Christmas** tab with the forecast for this year's Christmas. It comes from
the ensemble forecast of the European Centre for Medium-Range Weather Forecasts (ECMWF IFS ENS,
[open data](https://www.ecmwf.int/en/forecasts/datasets/open-data), CC BY 4.0): 50 runs of the
same model from slightly different starting points, on a grid of about 25 km, reaching 15
days ahead. It is refreshed with every new run, twice a day.

- **Snow on the ground.** For each run we compute the snow depth from the model's snow water
  equivalent and snow density (depth = water equivalent × 1000 / density, the way ERA5-Land
  derives its snow depth), average it over 00, 06, 12 and 18 UTC of each day, round down to whole
  centimetres as for ERA5-Land, and apply the same rules and thresholds as the history. The map
  and the place panel show how many of the 50 runs are white, for example "31 of 50 runs (62%)",
  next to the 1996–2025 normal of the same rule.
- **Snow falling.** A different question: how many runs have at least **2 mm water equivalent** of
  snowfall on at least one of 24, 25 or 26 December (00–24 UTC), from
  the model's snowfall field. Snow can fall and melt, or lie without new snow falling. Its normal
  (the "Usual 1996–2025" switch, and "Usually …" in the place panel) is the share of years
  1996–2025 in which ERA5-Land had at least the same 2 mm water equivalent of snowfall on one of
  those days, from ERA5-Land's hourly snowfall at 00 UTC of 25, 26 and 27 December (the daily
  totals of the 24th to the 26th; the daily-statistics product used for snow depth has no
  snowfall). ERA5-Land's snowfall is not measured: it is ERA5's modelled snowfall interpolated to
  the 9 km grid, so it carries ERA5's errors in where and how much snow falls. The 2 mm come from
  the station check below: in ERA5-Land, that amount happens about as often as weather stations
  report at least 1 cm of new snow. The forecast uses the same amount so that it and its normal
  answer the same question; the forecast model's own snowfall has not been checked against
  stations.
- **Snow falling, checked against stations.** We compared ERA5-Land with the new snow measured at
  266 stations (211 in the US and Canada from GHCN-Daily, 55 in Germany from Deutscher
  Wetterdienst) over all years 1950–2025 in which both exist (a median of 56 years per station).
  A station year counts as snowy when at least 1 cm of new snow was reported for one of 24–26
  December.
  - _Matching the days._ A station value is the reading of the 24 hours before the observation.
    German stations read in the morning (about 06 UTC) and date it that day, so snow that fell on
    24 December is reported on the 25th: we compare the model's 24–26 December (UTC days) with
    the readings of 25–27 December. In North America observing times vary (airport stations use
    local calendar days, volunteers read at different hours); there the readings of 24–26
    December agree better with the model (83% of years against 80%), so we keep those. Per source we use the matching under
    which station and model agree in more years.
  - _Result._ ERA5-Land's ≥ 1 mm water equivalent, the first choice (1 mm of water is about 1 cm
    of fresh snow), happened too often: in 7 percentage points more years than the stations
    report (10 in Germany, 6.5 in North America; correlation across stations 0.87). Models tend
    to produce light snowfall too often, and an observer may not record a thin layer that has
    settled or melted by the morning reading. **2 mm water equivalent** matches the stations best
    on average (−1.8 percentage points, mean absolute difference 8 points; 1.5 mm gives +2.1). By
    source, 1.5 mm fits North America best and 2 mm Germany. Over 1996–2025 alone (238 stations),
    2 mm is again the best (−1.9 points). The site uses 2 mm.
  - _Robustness._ Leaving out one station at a time picks 2 mm in 264 of 266 cases. That shows the
    choice doesn't hinge on a few stations, not that 2 mm is right everywhere: the two regions
    each prefer a different amount (North America 1.5 mm, Germany 2 mm; Germany 3 mm without the
    day matching), and at a single place the share can differ from the station's by 10 points or
    more. Comparing the readings of 24–26 December everywhere also gives 2 mm; shifting
    everywhere by one day gives 1.5 mm (+1.7 points, against −2.2 at 2 mm).
  - Stations were chosen from the station inventories (the longest record per 2° box in North
    America, per 1° box in Germany) with the snow-depth check's rules for patchy records and
    elevation.
- **When the forecast appears.** The forecast reaches 15 days ahead, so each rule appears only
  once a run covers all the hours it needs:
  - Snow on Christmas Day: from the run of 11 December, 00 UTC.
  - The three-day rules and Snow falling: from the run of 12 December, 00 UTC.

  A run is online about 9 hours after its start time. Until then the This Christmas tab says on which
  day the forecast arrives and shows no numbers. After that it is updated twice a day. The run of
  24 December, 00 UTC is the last one that covers all three days from their start, so from
  Christmas Eve on the site keeps that run and calls it the final forecast.

- **Coasts and lakes.** The forecast model counts a 25 km cell as sea when less than half of it is
  land, which takes in places such as Tallinn, Edinburgh or Duluth. There the place panel uses the
  nearest land cell of the forecast within two cells (about 50 km) and says so.
- **Glaciers.** On ice sheets and glaciers the model keeps metres of snow water (it caps at 10 m),
  so every run is white. Cells where the median run holds at least 5 m of snow water are drawn
  hatched grey on the snow-depth maps, like glaciers in the history maps, and the place panel says
  the model has a glacier there instead of giving a count. Snow falling is still shown there.

## Snow now

The **Snow now** tab shows, for each place, the latest clear view satellites had of the ground in
the last three days: snow or no snow. It is not from ERA5-Land and not part of the data downloads:
the map loads NASA's ready-made daily images straight from NASA when the tab is opened, and puts
them together in your browser.

- **Source.** The daily snow cover of three satellites, as served by NASA's Global Imagery Browse
  Services (GIBS): the VIIRS instrument on NOAA-20 and on NOAA-21 (layers
  `VIIRS_NOAA20_NDSI_Snow_Cover`, `VIIRS_NOAA21_NDSI_Snow_Cover`) and the MODIS instrument on
  Aqua (`MODIS_Aqua_NDSI_Snow_Cover`). VIIRS sees the ground at about 375–500 m and MODIS at
  about 500 m; the map tiles go down to about 600 m, so zoomed far in the squares are the tiles'
  pixels, not more detail. (Suomi NPP and Terra carried the same instruments but stopped sending
  snow maps in November and December 2026.)
- **Which days.** The newest complete UTC day (yesterday from 06:00 UTC, the day before until
  then: the last passes of a day reach NASA a few hours later; if that day is missing, the day
  before) and the two days before it. The days are on the map ("Latest clear view, 7–9 Dec").
- **Latest clear view.** For each pixel the map takes the newest day on which one of the
  satellites saw the ground: NOAA-20 first, then NOAA-21, then Aqua, then the day before, and so
  on. Cloud and darkness don't count as a view. So one place can show yesterday and its neighbour
  three days ago: the place panel says when a place was last seen clear ("Seen clear 2 days ago,
  8 Dec"). Snow that fell or melted since then isn't on the map. The browser stops going back as
  soon as every pixel of a map square has been seen, so a clear day needs one image per
  satellite.
- **What "snow" means here.** Snow reflects visible light but absorbs short-wave infrared; the
  Normalized Difference Snow Index (NDSI) compares the two. Where it is high enough, the ground
  is counted as snow-covered: white on the map, patchy snow (snow under trees, a thin cover) as
  well as full cover. It says nothing about depth: a dusting and a metre look the same.
- **Clouds and darkness.** A satellite that looks at reflected sunlight can't see through cloud or
  in the dark. Places hidden on all three days are grey, not green: there may be snow under them.
  In December the far north gets no daylight, so it stays grey.
- **A fault in NASA's images.** Where the data of a day ends, some of NASA's images have
  rectangles marked "no snow" in place of "no data" (seen in December 2026, mostly in the dark
  far north). The map treats no-snow areas that meet "no data" along a perfectly straight line as
  no view and looks at the older days there instead.
- **Limits.** Cloud edges, shadows and bright sand or salt flats can be mistaken for snow, and snow
  under dense forest can be missed. The place panel keeps showing the ERA5-Land history; on this
  tab it also says what the satellites last saw there and when.

## Limitations: read this before quoting a number

- **A 9 km cell is not your garden.** The value describes the average over the whole cell. Your
  street can differ, especially near coasts, lakes and in cities, which are warmer than their
  surroundings.
- **Mountains are smoothed.** Each cell has one average height. A deep valley and the peaks around
  it share a cell, so valley towns can look snowier than they are, and summits less snowy. In the
  station check, Sion in the Rhône valley sits under a cell almost 1,000 m higher, and ERA5-Land
  calls every Christmas there white.
- **The calibration is an average.** 5 cm matches the stations on average; at a single place the
  difference is typically about 8 percentage points either way (see the station check).
- **A reanalysis is a model.** ERA5-Land's snow is not measured directly: it is simulated from
  ERA5 weather, which assimilates observations. It tends to be less reliable where few weather
  stations exist.
- **Earlier years are less certain.** Fewer observations went into the reanalysis in the 1950s and
  1960s, especially outside Europe and North America.
- **The day is a UTC day.** Daily means run from midnight to midnight UTC. In Europe that is within
  an hour or two of local time, but in North America the "25 December" average runs from the
  evening of the 24th to the evening of the 25th local time, and in East Asia from the morning of
  the 25th to the morning of the 26th. The station check found this changes the numbers by less
  than one percentage point.
- **No forecast before about 11 December.** Longer-range forecasts (ECMWF's 46-day ensemble) are
  not published as open data, so the site shows nothing rather than a guess.
- **Forecast snow depth can behave differently from ERA5-Land.** The thresholds were calibrated
  against ERA5-Land on its 9 km grid, and the forecast model's snow, on a 25 km grid, can be
  systematically deeper or shallower, especially in mountains and along coasts. The forecast and the history of the same
  place can therefore disagree even when the weather is ordinary.
- **Ten to fifteen days ahead, skill is modest.** At that range a forecast is only a little better
  than the usual odds; it sharpens as Christmas gets closer, and the site says how many days ahead
  the shown run looks. That is why the map shows the share of runs and the normal side by side,
  not a yes or no.

## Licence and citation

- Data on this site: **CC BY 4.0**. Code: **MIT**. Source code and data downloads:
  <https://github.com/Kochal/white_xmas>.
- Contains modified Copernicus Climate Change Service information (ERA5-Land). Neither the European
  Commission nor ECMWF is responsible for any use that may be made of the Copernicus information or
  data it contains.
- ERA5-Land: Muñoz Sabater, J. (2019): ERA5-Land hourly data from 1950 to present. Copernicus
  Climate Change Service (C3S) Climate Data Store (CDS). DOI: 10.24381/cds.e2161bac. Muñoz-Sabater,
  J. et al. (2021): ERA5-Land: a state-of-the-art global reanalysis dataset for land applications.
  _Earth System Science Data_ 13, 4349–4383. DOI: 10.5194/essd-13-4349-2021.
- Snow-depth bias of ERA5-Land in the literature: Monteiro, D. and Morin, S. (2023), _The
  Cryosphere_ 17, 3617–3660, DOI: 10.5194/tc-17-3617-2023; Stachura, G. and Ustrnul, Z. (2026),
  _The Cryosphere_ 20, 2295–2315, DOI: 10.5194/tc-20-2295-2026.
- Weather stations: Menne, M. J. et al., Global Historical Climatology Network – Daily
  (GHCN-Daily), NOAA National Centers for Environmental Information.
- New snow in Germany (snowfall station check): based on data from Deutscher Wetterdienst
  (DWD Climate Data Center, daily precipitation observations, CC BY 4.0).
- ERA5-Land hourly snowfall: Muñoz Sabater (2019), as above (DOI: 10.24381/cds.e2161bac).
- Forecast: ECMWF open data, IFS ensemble (ENS), CC BY 4.0. Source: www.ecmwf.int.
- Places: GeoNames (CC BY 4.0). Borders: Natural Earth (public domain).
- Snow now: we acknowledge the use of imagery provided by services from NASA's Global Imagery
  Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS). VIIRS
  NOAA-20 NDSI snow cover. NASA does not endorse this site.

To cite this dataset: _White Christmas: probability of snow at Christmas from ERA5-Land, 1950–2025,
data version as shown on the site. https://github.com/Kochal/white_xmas_.
