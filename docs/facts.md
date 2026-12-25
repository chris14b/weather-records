# How facts are made

This explains how the pipeline turns a location's daily data into the few facts on its home page, and why. The code is the source of truth for the numbers. The constants named here are where to change them.

There are four steps:

1. Build one **series** per measure.
2. **Rank** every recent day against the comparable days before it (`daily-facts.ts`), every recent period against the comparable periods before it (`period-facts.ts`), and the forecast's days against both (`forecast-facts.ts`). `generateCandidates` in `candidates.ts` does all three.
3. **Score** each ranking by how unusual it is (`scoring.ts`).
4. **Select** the best for each section, and **word** them (`selection.ts`, `wording.ts`).

Facts about daylight are made apart from these, from where the location is (see Daylight, below).

## 1. Series

A series is one measure's single-day values for a location, in date order (`series.ts`). There are 18:

| Measure                                        | From                                            | Starts                                                |
| ---------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| `maxTemp`, `minTemp`, `rain`                   | ZIPs, then FTP daily files, then live snapshots | when records began                                    |
| `range` (max minus min)                        | the two series above, on days with both         | when records began                                    |
| `maxRelHum`, `minRelHum`, `wind`, `solar`      | FTP history (`data/ftp-history/`)               | 2009 (2011 at Olympic Park), none at Observatory Hill |
| `temp9am`, `relHum9am`, `temp3pm`, `relHum3pm` | saved readings (`data/recent/readings/`)        | the 1st of the month a year ago (`readingsKeptFrom`)  |
| `gust`                                         | saved gusts (`data/recent/gusts/`)              | the same, none at Observatory Hill                    |
| `maxTempChange`, `minTempChange`               | each day's value minus the day before's         | when records began                                    |
| `meanTemp`, `rainDays`, `meanRelHum`           | derived from the series above (see below)       | as the series they come from                          |

- A series whose history goes back to when records began has `fullRecord` set. Only those may say "since records began in 1859"; the others say "since 2009" and so on.
- The 9am and 3pm readings are kept for only about 13 months, as long as the Daily Weather Observations keep them, so they are **past-year** series (`pastYearSeries`, `pastYear`). Each day is compared only with the 365 days to it, from the day after the same date a year earlier (`yearBefore`), or from the series' first day if that is later. The readings are kept from the 1st of the month a year ago, so every one is in some day's year, but the oldest days in the 31-day window can have a few weeks less than a year: on 13 November 2026, 14 October needed readings from 15 October 2025, and they began on 1 November. Within a year, a month, a season or a date has nothing to be compared with but itself, so they are compared only among all days and the year so far (`comparisonsFor`).
- `wind` is the day's average speed at 10 m. The daily files give it in m/s, and `windSeries` turns it into km/h, to 0.1 km/h, the unit BOM's observations and forecasts use, so ties and every value in `facts.json` are what the site shows. It comes only from the daily files, which run one to two days behind, so its facts are about days that Today has already passed to Past week. Its facts are "the windiest day" and "the calmest day". Like day-to-day changes, it is compared only among all days and the year so far (`comparisonsFor`), not by month, season, calendar date or day of the week. Observatory Hill has no anemometer, so its series is empty (see [pipeline.md](pipeline.md)).
- `gust` is the day's strongest gust, in km/h, from midnight to midnight. It is the Daily Weather Observations' where they have it (`confirmed`), and otherwise the last run's, which is only the strongest by 10:30pm (`provisional`). Like the readings, it is a past-year series. It has only "the gustiest day": a day of light gusts is the calmest day, which the average wind already says.
- Missing days are simply absent. Nothing is filled in, and nothing is counted through a gap.
- A multi-day rain or temperature total is left out of the days, so the days it covers count as missing. It is kept apart, as the series' `multiDay`, for rain totals over periods (see Periods). A ZIP value with a blank period counts as a single day only on a series' first day or after a day with a value. Otherwise it probably is an accumulation, and is left out too.
- A **change** is left out when either its day or the day before has no value, so a change is never taken across a gap. Only the maximum and minimum have changes. Changes in rain, range and humidity were judged not worth showing. Because a change is already relative to the day before, it is compared only among all days and the year so far (`comparisonsFor`), not by month, season, calendar date or day of the week.
- `meanTemp` is a day's maximum and minimum averaged, as BOM does for monthly means, on days with both. `meanRelHum` is the same for the day's highest and lowest humidity. `rainDays` is 1 for a day with at least 1 mm, BOM's own rain day, and otherwise 0. A multi-day rain total under 1 mm leaves each day it covers dry, so they count as 0, but a larger one says nothing about any one day, so they stay missing. These three are **periods only** (`periodsOnly`): months, seasons and years are ranked on them, but not their days, which would only repeat the maximum, the minimum and the rain.
- A value from a live snapshot is `provisional`. Everything else is `confirmed`. A range is provisional if either its max or its min is, and a change if either day's value is.

## 2. Ranking

### Days

`generateDailyFacts` looks at every day in the window: the 31 days to today, by default. For each day that has a value, it makes a candidate fact for every combination of:

- **Measure:** each series.
- **Direction:** `highest` and `lowest`. Rain has only `highest`, and a dry day gets no facts at all, or every dry day would be "the equal wettest" of something. For a change, `highest` is the biggest rise and `lowest` the biggest drop. A rise gets only `highest` facts, a drop only `lowest`, and no change none, so a rise is never "the biggest drop".
- **Comparison:** which days count as comparable.
  - `all`: every day.
  - `year`: the days of the same year so far.
  - `season`: the days of the same season in every year. Seasons are meteorological, so December is summer.
  - `month`: the days of the same month in every year.
  - `calendarDate`: the same date in every year. A minimum is credited to the date its night ends on, but the site names the night by its evening, so for this comparison a night is keyed by its evening (`dayKey`). The night of 28 February is then compared only with other nights of 28 February, whether they ended on 29 February or 1 March.
  - `dayOfWeek`: the same day of the week, Monday to Sunday alike, for the maximum, the minimum and rain only (`comparisonsFor`), since those are what people plan their days around. A night is keyed by its evening, as for the calendar date, and so is a day's rain, by the day its 24 hours start: most of it falls before midnight, and the forecast's day credited to that 9am is that day too (see Rain on each day). So the rain to 9am Sunday is Saturday's.

That's a few thousand candidates per location. Each is judged only against the comparable days **up to and including** its own date, so a day keeps the rank it had at the time. Each candidate records:

- `rank`: 1 plus the number of earlier comparable days that beat it. Tied values share a rank.
- `ties`: earlier comparable days with exactly the same value. A non-zero value means "equal".
- `compared`: the comparable days with a value, including this one.
- `since`: the most recent earlier comparable day that matched or beat it. It is null for an outright record.
- `comparedSince`: the comparable days with a value after `since`, including this one.
- `beatenBy`: the first later comparable day that strictly beat it, in the window or a running value after it. A running value can only go on beating what it beats (a maximum, rain total or gust only rises, a minimum only falls), so it counts only in that direction: today's 13.8 mm of rain since 9 am beats yesterday's 6.6 mm "wettest since 4 November", but a running minimum of 12 °C doesn't beat the warmest night of 9 °C, since it may fall. A later day that only equals it doesn't count. For the day of the week, any later day counts, or in a cold week every day could be "the coldest of its day of the week".
- `missingDays` and `gaps`: the comparable days with no value, and the runs of at least 7 missing days that include a comparable day.

For example, if the maximums so far are 30, 35, 28, 33, then the 33 is the 2nd highest of 4. Its since is the 35, and its `comparedSince` is 2.

### Periods

`generatePeriodFacts` ranks periods longer than a day the same way, with the same fields. A period is named by its last day, its `date`, and also has a `from`. Every period compared with it has the same kind, so the dates in its why are last days too.

| Period                                      | Measures                       | Facts for                                    | Comparisons                          |
| ------------------------------------------- | ------------------------------ | -------------------------------------------- | ------------------------------------ |
| `rolling`: the 3 or 7 days to a day         | total rain, mean max, mean min | every day in the window                      | all, season, month (of its last day) |
| `month`, complete                           | the measures below             | each that ended in the last 365 days         | all months, the same month           |
| `season`, complete                          | the same                       | the same                                     | the same season                      |
| `year`, complete                            | the same                       | each that ended in the last 365 days         | all years                            |
| `month`, `season`, `year` so far (`toDate`) | the same                       | the current one, to the measure's latest day | the same days of every earlier year  |

- **Measures of a calendar period:** total rain, rain days (`rainDays`), mean maximum, mean minimum, mean temperature (`meanTemp`), mean solar exposure, mean wind speed and mean humidity (`meanRelHum`). The first two are totals and need every day, and the rest are means (see Missing days). Solar, wind and humidity come from the FTP daily files, so they start in 2009 (2011 at Olympic Park), and Observatory Hill has no wind and no solar from 2018-04 to 2020-07, so its periods over those months have no value.
- **Complete** means the period's last day is no later than the measure's latest day. Until then, it is a period so far. A period so far needs at least 7 days, and a season or year so far must be past its first month, or it would only repeat a shorter one. On its last day, a period is complete instead.
- **So far** compares, for example, 1–10 November with 1–10 November of every earlier year. 29 February is compared with the 28th in other years.
- **As it stood:** each complete month and season is ranked against the periods up to and including its own, like a day, so a month that a later one beat (`beatenBy`) isn't shown.
- **Directions:** both for calendar periods ("the wettest October", "the driest October") and for temperature runs of days ("the hottest", "the coldest"). Rain runs have only `highest`, since a dry week is not news.

#### Missing days

A period with too many missing days has no value. It isn't compared, and counts towards the fact's `missingDays` and `gaps`, as a missing day does. Nothing is filled in.

- **Rain and rain days** must have every day: a missing day might have been the wettest, or a rain day. A multi-day total counts when it falls wholly inside the period. One that crosses the period's start or end leaves the period incomplete.
- **Means** (temperature, solar, wind, humidity) are averaged over the days that have values for calendar periods. In each calendar month the period covers, at most a sixth of the days may be missing (5 of 30 or 31, 4 of 28), and no more than 3 in a row. This follows the WMO's rule for monthly means. Rolling temperature runs (3 and 7 days) require every day, as rain does, since a missing day might have been the hottest or coldest. The multi-day temperature values are left out, as for days. Sydney Airport's multi-day rain totals over 1 mm leave those months without a rain-day count.
- Means are rounded to 0.1, as BOM does for temperature, and rain totals to 0.1 mm.

#### Runs of days

Runs of days overlap, so they need three rules of their own:

- **Spells:** a run gets facts only if each endpoint beats its baseline in the fact's direction and no single day holds two thirds or more of the total excess over it (`largestDayShare`). For rain the baseline is 0 mm (starts and ends wet, no day holding two thirds of the rain). For maximum and minimum temperatures the baseline is the mean of all days in the same calendar month before the window, with no hand-set degrees. That keeps a single hot day padded with ordinary or barely warm ones from being "the hottest 3 days". Otherwise it would repeat a shorter run, or one extreme day.
- **Overlaps:** a run that an overlapping earlier run matched or beat gets no facts. During a long wet spell, only the runs that set a new peak count.
- **Rank:** earlier runs that beat it are counted once per spell, that is, once per stretch of consecutive end days. A week of heavy rain counts once, not once for each run that holds it. `compared` and `comparedSince` count runs, one per day, so a run scores on the same scale as a day.

#### The 2020 Observatory Hill station change

066214 reads about 0.3°C warmer than 066062 for maximums and 0.3°C cooler for minimums (`reads` in `locations.ts`). A mean over a month is much more sensitive to that than a day's extreme. So a mean temperature is compared twice: as measured, and with each period's average station offset taken out. A period beats another only if it does so both ways, and it is matched if either way matches it. This only ever makes a fact weaker: to 29 October 2026, Observatory Hill's start to the year is the 3rd hottest rather than the hottest, because 2013's and 2019's were within the offset. The mean temperature's offset is the average of the two, about 0°C, so the second comparison rarely changes it. Rain days, solar, wind and humidity have no offset, since no overlap has been measured for them (see T23's research). Pass `offsets: stationOffsets(location)`.

### Values still running

The live feed has four values that build up through their window: the maximum to 9pm, the minimum to 9am, the rain since 9am, which is part of the 24 hours to 9am tomorrow, and the day's strongest gust, to midnight. While its window is open, a value is a floor or a ceiling: the day's maximum, rain and gust can only rise, and the night's minimum only fall. `parseRunningValues` reads them, `withoutRunning` takes them out of the saved observations (the maximum is saved from 4pm) and `withoutRunningGust` out of the saved gusts, and `generateRunningFacts` ranks each as its day's value, with the status `partial` and the time it was read as `observedAt`.

- **One way only:** a running maximum, rain total or gust gives only "highest" facts, and a running minimum only "lowest" ones. "The hottest day since February" stays true however the day goes on; "the coolest" might not. Its rank can only get stronger.
- **Single days only:** the series leave a running value out, so it gives no range, day-to-day change, runs of days or calendar periods. Those treat the day as not in yet. Later forecast days of the same measure do count a running value in its settled direction (when it isn't beaten by that day's forecast), so a forecast that can't beat the running value won't claim the same "since".
- **The same day's forecast** (`withoutOvertaken` and `repeatsRunning`): a forecast fact about the day is dropped once the running value has reached the forecast, or when it leads with the same comparison and `since` date (or same rank and ties) as the running fact, since the running fact then says it already. A forecast change or temperature range is dropped once the running value has reached that day's forecast temperature. A "what it would take" fact is kept only while the day hasn't got there yet, and in the other direction while the day can still get there: with 31 °C so far, a top of 32 °C would still make a record, but a top of 28 °C can no longer happen.

### Forecasts

`generateForecastFacts` ranks the 7-day forecast as if it comes true, and works out what it would take to do better. Pass the forecast to `generateCandidates` as `forecast: { days, from: forecastStart(now) }`.

#### Maximums and minimums

Each forecast maximum and minimum is ranked like an observed day, with the same comparisons and fields, and the status `forecast`.

- **Which days:** from `forecastStart`: today until 9pm Sydney time, when the live maximum's window closes (`maxWindowClosesHour`), and tomorrow after that. So the runs to 8:30pm say "if today reaches…" and the 10:30pm run starts from tomorrow. Until then today's running maximum only settles how hot the day is, so on a cold day the forecast still says how cold it might be, and on a hot day `withoutOvertaken` drops the forecast once the running maximum reaches it. A day the series already has a value for is left out, and so are the forecast's blanks: today's minimum, and in the afternoon issue today's maximum.
- **Comparable days:** the observed ones, and the forecast's earlier days as if they come true. So if Wednesday is forecast 38°C and Thursday 37°C, Thursday is only "the hottest since Wednesday", and Wednesday's fact ends ", until Thursday" if Thursday is forecast hotter.

#### Day-to-day changes

Each forecast day's change in maximum and minimum temperature (`maxTempChange` and `minTempChange`) is worked out from the series with the forecast added (`forecastSeries` and `changeSeries`), so the first forecast day is compared with the last observed day and every later one with the forecast day before. Each is ranked against the observed changes and the forecast's earlier ones, with the status `forecast`. Changes have no "what it would take" facts, because a change moves with two values and the 2°C reach applies to one. A forecast change is dropped by `withoutOvertaken` once the running maximum or minimum for that day reaches the day's forecast temperature.

#### Temperature range

Each forecast day's temperature range (`range`) is worked out from the maximum and minimum series with the forecast added (`forecastSeries` and `rangeSeries`), so today's range uses the observed minimum and forecast maximum, and later days use both forecast values. Each is ranked in both directions against the observed ranges and the forecast's earlier ones, with the status `forecast`. Ranges have no "what it would take" facts, because a range moves with two values and the 2°C reach applies to one. A forecast range is dropped by `withoutOvertaken` once the running maximum or minimum for that day reaches the day's forecast temperature.

#### Rain on each day

Each day's rain with a 50% chance is ranked like an observed day's rain, against the observed days and the forecast's earlier days, with the same crediting and the same treatment of a missing range as the 7 days below. It starts from the day after the last observed rain, whatever day the temperatures start from, so the 10:30pm run can still give the rain to 9am tomorrow if BOM gives today's.

Its conditional fact is a **chance** (`rainChances`): BOM's range ends at the amount with a 25% chance, so the day is ranked at exactly that amount, against the observed days and the forecast's earlier days at their 50% amounts. There is one whenever that amount does better than the 50% amount, even if the 50% amount is 0 mm and the day has no forecast fact of its own, as on most showery days: "The 24 hours to 9 am Monday have a 25% chance of being the wettest since 4 November, with 20 mm or more". On 9 November 2026, a showery week, the best of these scored about 3.1, below the 4 a conditional fact needs, so none was shown.

#### Rain over 3 and 7 days

The rain amounts with a 50% chance are totalled over every run of 3 forecast days and over the forecast's first 7 days, and ranked as runs of days, against all runs, the same season and the same month. Forecast runs start the day after the last observed rain, so they never mix observed and forecast amounts.

- **Crediting:** observed rain is the 24 hours to 9am, but a forecast day is midnight to midnight. Most of a forecast day's rain falls before 9am the next day, so each day's amount counts towards the next day. The runs then start from the day after the last observed rain, with no overlap.
- **No range:** BOM gives no rain range on days with a low chance of rain. Below a 50% chance, the amount with a 50% chance must be 0 mm, and below 25% so must the amount with a 25% chance. So a day with a chance from 25% to 49% counts as 0 mm towards a total, but leaves what it would take unknown, and there is no conditional fact. A day with no range and a chance of 50% or more, or no chance either, leaves any run holding it unknown, and there is no fact for that run.
- **No spell rules:** the forecast's runs have no spell rules (see Runs of days), since which of their days are wet is too uncertain. A dry run gets no fact.

#### What it would take

For every forecast fact except changes and temperature ranges, a **conditional** fact gives the most notable rank and since within reach, at the least value that gets them: "a top of 36.6 °C would make it the hottest November day since records began in 1859".

- **Within reach:** 2°C beyond the forecast temperature, either way, and for a 3-day or 7-day rain run up to the total of the amounts with a 25% chance. That total is much less likely than 1 in 4, so the fact never says 25%. A single day's rain is a chance instead (see Rain on each day).
- **Least value:** `boundariesBetween` in `thresholds.ts` gives the earlier values that the forecast doesn't beat but the limit does. A value 0.1 beyond the furthest of them gets the same rank and since as the limit itself.
- If nothing within reach beats what the forecast already gets, there is no conditional fact.

## 3. Scoring

### The idea

Every score is the log of "how many comparable days pass for each fact like this one":

- **A rank:** a day is at least as extreme as the top `r` of `n` days about `r / n` of the time. So a rank scores `log(n / r)`. Here `r` is `rank + ties`, so being one of 300 days at 100% humidity is worth nothing.
- **A since:** a day is the most extreme of the last `m` comparable days about `1 / m` of the time. So a since scores `log(m)`, where `m` is `comparedSince`.

The two are on the same scale. A fact takes the larger, and its wording **leads** with that one. For scale, a once-a-year fact among all days scores about log(365), or 5.9. A once-a-week fact scores about log(7), or 1.9.

### Adjustments

Periods score the same way, counting comparable periods instead of days. A run of days ends on every day, so it is already on the days' scale, with no penalty against single days. Month-so-far facts compete directly with single days in Past month, so they are scaled from years to comparable days by their span (`daysBetween(from, date) + 1`). Other calendar periods aren't: a record October in Past year scores log(160), not log(160 × 31), because they are shown apart from the days (see Selection) and only compete with each other.

These keep ranks easy to set from scoring too high:

- **Rank limit:** a rank scores 0 if `rank + ties` is above 10 (`lowestRank`), because "the 23rd hottest" isn't worth saying.
- **Short records:** a rank below the top is multiplied by the cube root of (years of record / 30), capped at 1 (`fullStrengthYears`). This doesn't apply to the year so far. Olympic Park's 15 years give 0.79. An outright record, with no ties, keeps its full score however short the record: a record over the last n comparable days is a since of at least n, and a since isn't shortened. At Observatory Hill and Sydney Airport, the days from 2021 that were records among the days since August 2011 score 1.03 to 1.53 times log(n) on the full record, and never less. Ranks 2 to 10 among those days score 0.73 to 1.2 times, about what the cube root gives. So Olympic Park's "the coldest 9 November since records began in 2011" scores log(16) × 0.9, about 2.5. A past-year series says "in the past year" rather than claiming a long record, so it needs only a whole year (`pastYearFullStrengthDays`): the cube root of (days compared from / 365). Sydney Airport's strongest gust from November 2025 to November 2026, 93 km/h on 26 September 2026, ranked first of 330 days and scores 4.49 (5.05 when gusts weighed 0.9). With the 30-year rule it scored about 1.6, so no past-year record was ever shown.
- **Missing days:** a rank is multiplied by the share of comparable days that have a value. The missing days might have held something better.
- **Sinces that don't count:** there is no since score for `year`, because its since is always the same day as the `all` since. There is none when a gap falls after the since day, since the gap might have held a day that matched it. A day's or run's since for `month` or `season` counts only if it reaches back before the same month or season last year (`previousOccurrence`): "the coldest November night since 13 November 2025" covers only about 20 November days, but sounds like a year. A since for the day of the week counts only if it reaches back more than 52 weeks, since "the wettest Saturday since 31 October" is only a week.
- **Sinces for changes:** a since for a day-to-day change is multiplied by 0.8 (`changeSinceWeight`). "The biggest day-to-day drop in minimum temperature since 12 April" doesn't tell the reader whether that is unusual, as "the equal third biggest of the year so far" does.
- **Comparison weight:** all, season and month 1, year 0.85, calendar date 0.5, day of the week 0.35 (`comparisonWeights`). A comparison matched to the time of year counts in full: "the coldest November day since 2023" compares like with like over about 100 days, where "the hottest day since 21 March" among all days is partly the season turning, so a month or a season isn't marked down for being narrower. The year so far isn't matched to the season, so it weighs a little less. The calendar date and the day of the week are about the day, not the weather: "the fifth hottest 23 November" or "the wettest Saturday since 2022" is worth little beside "the warmest night since 12 March". They weigh so little that they show only for a real record, and otherwise the strongest of the day's other comparisons does (only the strongest comparison per measure and direction shows). They were 0.9 and 0.7 until 23 November 2026, when Sydney Airport's Today had 3 date facts among its 7. Replaying 144 days (the 5th and 19th of each month in 2024 and 2025, at Observatory Hill, Sydney Airport and Olympic Park) at weights of 0.9 and 0.7, there were 41 of Today's 205 facts, 156 of Past week's 849 and 67 of Past month's 930 about a date or day of the week, and Today was empty on 16 days. At 0.6 and 0.4 there were 3, 1 and 0; at 0.5 and 0.35, and lower, none, and Today was empty on 28 days: Past week had 726 facts and Past month 865.
- **Measure weight:** 1 for temperature and rain, 0.9 for wind, solar and rain days, 0.8 for gusts, mean humidity and 9am and 3pm temperature, down to 0.75 for 9am and 3pm humidity and the temperature range (`measureWeights`). The range says less than the temperatures it comes from: "the hottest day since 25 October" beats "the biggest temperature range since 12 October". Changes weigh less than their measures: 0.9 for the maximum and 0.85 for the minimum.

### Worked examples

- **2013-01-18 at Observatory Hill**, 45.8°C: the highest of 55,916 days, with 349 missing. That gives log(55,916) × 1 for the record length × 0.994 for coverage, which is **10.86**. It leads with the rank: "the hottest day since records began in 1859".
- **2026-10-13 at Observatory Hill**, a 1.3°C range: only 148th smallest of all days, so the rank scores 0. But no day since 8 February matched it, about 247 comparable days. That gives log(247) × 0.75 for the range weight, which is **4.13**. It leads with the since: "the smallest temperature range since 8 February".
- **2026-10-13 at Observatory Hill**, a 14.9°C drop in maximum (34.8°C to 19.9°C): only the equal 21st biggest October drop, but no October day since 2017 matched it, about 259 comparable days. That gives log(259) × 0.9 for the change in maximum × 0.8 for a change's since, which is 4.00. It was also the biggest drop on any 13 October, of 168. That gives log(168) × 0.5 for the calendar date × 0.9 × 0.99 for coverage, only 2.29. So the fact is the since, and it leads with it: "the biggest day-to-day drop in maximum temperature in October since 2017".

## 4. Selection

`selectFacts` scores every candidate. For each date, it keeps only the strongest fact per measure, direction and kind of period. That leaves one comparison per measure: "hottest this month" and "hottest this year" aren't both shown. The kinds are single days, runs of days, and calendar periods, so the 3 and 7 days to a day compete, and so do a month, a season and a year so far that end on the same day. Related measures don't compete: a day can show its maximum, its 3pm temperature and the day-to-day change in its maximum, and all four humidities. Forecast, conditional and observed facts are kept apart.

The measures are grouped into **families** of those that say much the same thing, which only spells and conditional facts use:

- max and 3pm temperature
- min and 9am temperature
- rain
- range
- humidity (all four)
- wind: the average and the gusts
- solar
- changes in maximum and minimum

Calendar periods are grouped more widely: a period's rain total and rain days say much the same, so for each date, direction and kind of period only the strongest of the two shows (`calendarFamilies` in `selection.ts`). Its mean maximum, mean minimum and mean temperature don't compete, and nor do solar, wind and humidity.

A run of days is a **spell**, and stands for weaker overlapping runs in the same family and direction. Single-day facts are kept alongside it, since a day's own extreme says something different from a multi-day stretch. This applies to observed, forecast and conditional spells, each within its own kind (using the conditional bar for conditional spells), so overlapping 3-day and 7-day forecast rain runs show only the strongest. The spell must score enough for its section, or it drops nothing.

It then fills the sections of a page for one date (`sectionRules`, with the bars for a day's further facts in `furtherFactScores` in `src/shared/facts.ts`; the site's standout marks use their own `standoutFloors` in `src/site/arrange.ts`). Each run makes a page for its own date and one for the next, and the site shows the page for the viewer's date (`pageFor` in `src/site/arrange.ts`), or the latest if the updates have stopped. So the page turns over at midnight, and the 10:30pm run's page for tomorrow is the one seen until the 6:30am run.

The average wind, solar and humidity are never in Today (`leftOutOfToday`): a day's facts about them wait for Past week, but the day's strongest gust, running or not, can be in Today, which starts the next day, and they don't count towards `latest`.

Today has the newest observations: the day facts of `latest`, the last date with any confirmed or provisional fact. A running value's facts don't count towards `latest`, so a running maximum doesn't push yesterday's maximum out of Today before the night is in. They are in Today while their 9am is on or after the page's date (`partialSection`): a running night stays there after midnight, and is dropped once its 9am has passed, by when a later run has settled it. On the page for the date after it, which is the 10:30pm run's page seen after midnight and the 6:30am and 8:30am runs' pages, Today keeps only the values still running at 9am on the page's date (`observationDay`). Those are the maximum and the day's other values, since the official maximum runs to 9am the next day. The night and the rain to 9am are over by 9am on their date, so they move to Past week. All of the day's facts move there once the 10:30am run brings the next date's. Every other day goes in the section its date falls in, counting back from the page's date, and a run of days in the section its first day falls in, so the 3 days to today are in Past week:

| Section    | Days before the page's date | First fact needs | Further facts need |
| ---------- | --------------------------- | ---------------- | ------------------ |
| Today      | the newest observations     | 1.75             | 2.5                |
| Past week  | 1–6                         | 2.75             | 2.75               |
| Past month | 7–30                        | 4                | 4                  |
| Past year  | see below                   | 4                | 4                  |

Each section shows at most 10 facts (`maxSectionFacts`), keeping the highest-scoring ones before putting them in its display order. In Today and the coming week, conditional ("what it would take") facts fill only the slots left after actual observed, daylight and forecast facts, so a hypothetical never pushes out a real one. Nothing limits how many facts a single day or period may have inside a section. The bars were set to keep a section short, and each was set from one day's output, so a quiet or a remarkable stretch can make a section longer or shorter than it was when set (see T18).

A score of 1.75 is a since of about 6 days, so "the warmest day since last Tuesday" can show in Today. Past week asks 2.75, or it fills with the short sinces of a quiet week: on 16 November 2026, with a bar of 1.75, every location's Past week had 12 or more, the 12th scoring about 2.4, and at 2.75 they had 6, 9 and 6. Past week asks no more of a day's later facts than of its first. A score of 4 is a since of about 2 months, which is what an older day needs: on 22 November 2026 a bar of 3 gave Past month 10 to 24 facts per location, and 4 gives 5 to 10.

The month so far goes in Past month after its days, with the same bar of 4 as its days (`monthSoFarRule`). Every other calendar period goes in a section of its own, **Past year** (`thisYear` in `sectionRules`): the complete months and seasons that ended in the last 365 days, the complete year, until a year after it ends, and the season and year so far. Its bar is 4, about a once-in-55-years period. On 22 November 2026 a bar of 3 gave 29 facts at Observatory Hill, 24 at Sydney Airport, 3 at Olympic Park, 10 at Norah Head and 6 at Newcastle Nobbys, and a bar of 4 gives 12, 10, 1, 0 and 2, plus the records of short records (below). The month, season and year so far end on the same day but say different things, so none of them replaces another. Complete periods that end on the same day, such as a month and the season ending with it, do compete, so only the strongest fact per measure and direction stands. Months and seasons that end on different days don't: on 2026 data, a record June and a record winter are both shown. A complete month is also compared with every month of any name ("the hottest month since February 1983"), but a season only with the same season.

An **all-time record** meets any section's minimum score, however little it scores (`isAllTimeRecord`), It is an outright record, with no ties, among all days or runs, or for a calendar period among its own comparison: "the wettest spring since records began", "the hottest November so far". In practice this only matters for calendar periods over a short record. In Past year a record must still score at least log(12), about 2.48 (`minimumRecordScore`), so a record among fewer than 12 periods isn't shown: Olympic Park's records over 15 comparable periods, scoring 2.64 to 2.71, are in, and its weak ones, such as "the least humid since 2011" (1.97 to 2.17), are out. Olympic Park's 15 springs or years make even a record score at most log(15), about 2.7, so on 9 November 2026 its "warmest nights since records began in 2011" would otherwise be left out. A day's record among all days scores well above any minimum anyway, and records for a calendar date or the year so far, which some measure sets nearly every day, keep to their scores. A record in a past-year series isn't an all-time record either, and keeps to its score: each measure and direction sets one about once a year, and early in January it outscores the year so far, so it would otherwise always get in.

Forecast and conditional facts go in Today and a fourth section, the **coming week**, chosen together by the coming week's rules (`forecastSection`). Today has the forecasts that end by 9am tomorrow: today's maximum, tonight's low and the rain to 9am tomorrow, and the "what it would take" for each. After midnight, that includes the 10:30pm run's forecast for the night under way, until the 10:30am run brings it as observed. The 6:30am and 8:30am runs' forecast has no minimum for the night under way, so they have no fact about it. The rest go in the coming week, as does the 7-day rain, and a forecast about a day before the page's date is left out. Forecast, conditional and observed facts are kept apart when choosing the strongest per family, and a spell only stands for facts of its own kind.

- **Forecast facts:** every one scoring at least 2, a since of about a week, for a day's first fact and its later ones alike. An ordinary week's forecast scores low (on 23 November 2026 the best ranged from 1.6 to 3.4 across the five locations), and it is what is coming, so the bar is below Past week's.
- **Conditional facts** have an allowance of their own (`conditionalRule`), since nearly every forecast has a notable value within reach, and nearby days have much the same one: each scores at least 4. They score well above the forecast's own facts, because they are ranked at the best value within reach, so at the forecast's bar an ordinary week would show only them. Each must also score at least log(2) more than the strongest forecast fact of its family and direction on any day the page shows (`conditionalGain`), so it is at least twice as rare as what the forecast already gets. A low of 21 °C on Friday night that would be the warmest since 7 March says little beside Saturday night's forecast of the warmest since 19 March, and it couldn't come true without undoing that.

Daylight facts have an allowance of their own (see Daylight), so they never take the place of a weather fact.

A fact that a later day beat (its `beatenBy`) is never shown, since it would only send the reader to that day's. A weaker fact about the same day that nothing beat can still show.

Today's observed and daylight facts run strongest first, followed by its forecasts. Every other section starts nearest to the page's date: Past week and Past month run newest first (`newestFirst`), and the coming week soonest first (`soonestFirst`). So the page reads back from Today to a month ago in one line. A fact goes by when it ends, so a run of days sits with the day it ended. Past year runs newest first by the day each period ends, and strongest first among those that end together (`newestThenStrongest`), so the year so far, which ends today, starts the list. Past month's days come first, then its month so far (`calendarLast`). A night and the rain to 9am (`overnightMeasures`) end on the morning of their date, then the 9am readings are taken, then comes that date's daytime values (`endsBefore`): newest first, Saturday's maximum comes before Saturday's 9am reading, and that before Friday night, which is dated Saturday. The 9am reading and the change in minimum temperature are named by their day, "yesterday", so they never sit below the night that ended with them, however strong the night. Facts that end together run strongest first, with forecast facts before conditional ones, and daylight last.

## 5. Wording

`describeFact` writes what the day was, without naming the day, its value or its status: e.g. "the second hottest October day since records began in 1859". The site makes a sentence of it for when the page is viewed (see The sentence, below).

- **Rank:** "the hottest", "the second hottest", "the equal third hottest".
- **Comparison:**
  - "day", "spring day", "October day", or "6 November".
  - The year so far: "day of the year so far".
  - The noun follows the measure: "temperature range", "9 am" and so on. Humidity always says so ("the lowest 9 am humidity", "the highest peak humidity"), never "driest", which on the site means rain.
  - The minimum and rain have no noun, because the site names their day "last night" or "the 24 hours to 9 am Friday", and "Last night was the coldest night" says night twice: "the coldest", "the wettest in October", "the coldest of the year so far", "the wettest for 9 November". A night for the date is named by its evening, as the site names the night itself: "Last night was the coldest for the night of 8 November since 1999", and with its noun, in a conditional fact, "A low of 10 °C tonight would make it the coldest night of 9 November". Its since is the year of its evening, so a night of 31 December 1999 is "since 1999". A day's rain keeps its date, since its subject names the 9 am it ends at: "the wettest for 4 November".
  - A change is "the biggest day-to-day rise in maximum temperature" or "drop in minimum temperature". Its comparison follows it: "in spring", "in October", "on 13 October".
  - The day of the week names the day it is keyed by: "the hottest Saturday", "the coldest Friday night", and for a day's rain, whose subject names the 9am it ends at, "the wettest from a Saturday" ("The 24 hours to 9 am Sunday were the wettest from a Saturday since 2022"). Its since is worded as among all days, from the day it is keyed by: "since October 2025", "since 2022".
- **Scope:**
  - A rank-led fact says "since records began in 1859", or "since 2009" when the series doesn't go back to when records began. In a past-year series it says "in the past year" ("the warmest 9 am in the past year"), or, for a day with less than a year of readings before it, since the series began ("since November 2025").
  - A since-led fact drops the rank and says "since 8 February", "since 20 December 2025", "since August 2024" or "since 2018", depending on how far back it reaches. For a `month` or `calendarDate` comparison it is always the year: "in November since 2024", never "since November 2024", and "the coldest 9 November since 1999".
- **Gaps:** a rank-led fact with under 95% coverage names its longest gap, e.g. "(no records from March 2018 to July 2020)". A period says how many earlier ones it left out: "(not counting 16 years with gaps)". At Observatory Hill these are years between 1864 and 1948 with a month or so missing.
- **Periods:**
  - The site names calendar periods, so one compared with its own kind has no noun: "the wettest" for an October among Octobers, a spring or a month so far. "October was the wettest October" would say it twice. Rolling runs keep their span so the reader knows what is being compared: "the wettest 3-day stretch since 18 October", "the equal second warmest 7-night stretch in December since records began in 1939".
  - Months among all months and years keep theirs: "the third hottest month", "the hottest year", and for the year so far "so far the third hottest year", since "start to the year" reads oddly by November.
  - A period's minimum is its nights: "the warmest nights" (the site says "October had…"), or "the month with the coldest nights" among all months. Its rain days are the same: "the most rain days", "the month with the fewest rain days".
  - The others have no noun: "the warmest" and "the coldest" for the mean temperature, "the sunniest" and "the gloomiest" for solar, "the windiest" and "the calmest", and "the most humid" and "the least humid" ("humid", never "driest", which means rain).
  - A since is a day for a run of days ("since 8 February"). For months among all months it is a month ("since March", "since March 2025") or a year. Everything else is compared once a year, so its since is a year.

### The sentence

`sentence` in `src/site/naming.ts` makes the sentence for when the page is viewed, in Sydney time. It has three parts, so the page can set the day apart.

- **Subject:** "Today", "Yesterday", its day of the week within 6 days, otherwise a date ("12 October"). A minimum is for the 24 hours to 9am, so it names the night that ends on its date by its evening: "Last night", "Tonight", "Thursday night", "The night of 2 November". A forecast or a running value for last night is for the night still under way after midnight, so it is named by its day of the week: "Sunday night is forecast to be…", "Sunday night is the coldest since 2007". A day's rain is "The 24 hours to 9 am Friday", except the rain still falling, named by when it began and worded as it stands: "Rain since 9 am has reached 13.8 mm, the most since 4 November", or "Rain since 9 am yesterday" after midnight. A fact for the day of the week would say the day twice ("Thursday was the hottest Thursday"), so a day or night that would be named by its day of the week is named by its date instead: "5 November was the hottest Thursday since 2019", "The night of 5 November was the coldest Thursday night". Today, yesterday, tomorrow, last night, tonight and tomorrow night keep their names, and so does a day's rain, whose day of the week is the day before its 9am. Periods are "October", "October 2025" in another year, "The 3 days to Tuesday", "November so far", "Spring", "2026" for the year so far, and "2025".
- **Verb:** "is" or "was" by whether the day is over. A night, the rain to 9am and the 9am readings are over by the time the page shows them, unless the value is still running, which isn't over until its 9am. Rain days and runs of days take "were". Measures that aren't a kind of day take "had": changes, ranges, humidity and the 9am and 3pm readings ("Thursday had the lowest peak humidity"). A period's nights and rain days take "had", "has had" or, for the year so far, "has so far had". Forecasts are "is forecast to be", or "is forecast to have" for measures that take "had".
- **Value**, with its unit from the measure: "with a top of 23.6 °C", "with a low of 11.6 °C", "with 49.6 mm", "up 6.7 °C" for a change, "at 79%", "with an average wind speed of 25.6 km/h", "with a gust of 85 km/h", "with an average top of 23.6 °C" for a period, and likewise "an average low", "an average temperature of 21.4 °C", "an average of 22.3 MJ/m² a day", "an average humidity of 63.5%", and "with 14 days" for rain days. Observed values show one decimal, apart from humidity and gusts, which BOM gives in whole numbers, and forecasts show whole degrees as BOM gives them.
- **Provisional:** shown exactly like a confirmed fact, with no words and the same dot ("Observed" in the legend). The live feed is treated as fact.
- **Partial:** worded like an observed fact, with no words of its own: "Today is the hottest day since February, with a top of 31.2 °C". Its dot is a ring with a smaller dot inside, an observed dot not yet filled out ("So far" in the legend). The headline has no dot, so a running headline has the mark and "So far" beneath it, with the ripple its dot would have in a list. Screen readers hear "So far" before the sentence.
- **Conditional:** built around what it needs: "A low of 10 °C tonight (forecast 12 °C) would make it the coldest night in November since 2006", "A top of 36.6 °C on Thursday (forecast 35 °C) would make it…", "90.1 mm in the 7 days to Sunday (forecast 70–140 mm) would make it the wettest 7-day stretch since 2022". A single day's rain is a chance: "The 24 hours to 9 am Monday have a 25% chance of being the wettest since 4 November, with 20 mm or more".

### Standout marks

The site marks the facts that stand out in their section by their dot (`standout` in `src/site/arrange.ts`), more strongly the higher they score. A fact is **notable** if it scores at least log(2) more than a day's further facts need in the section it was chosen for, so it is at least twice as rare as the section asks: from about 3.19 in Today, 3.44 in Past week and the coming week, and 4.69 in Past month and Past year. Any fact scoring 6.5 or more is **exceptional**. That is about a once-in-2-years day for one measure, but across every measure a location has one about every 3 months. On one day a month from 2021 to 2025, an exceptional fact showed somewhere on the page on 21 of 61 days at Observatory Hill, 22 at Sydney Airport and 14 at Olympic Park. Between the two, a fact's strength runs smoothly from 0 at its section's notable score to 1 at 6.5, and on to 1.5 at most, so an all-time record still stands out from an ordinary exceptional fact. That strength is all the code keeps (`--standout` on the page). Screen readers can't hear a smooth scale, so they hear one of three words for it (`standoutWord` in `src/site/naming.ts`), with **remarkable** from a strength of 0.5, halfway between notable and exceptional: about 4.85 in Today, 4.97 in Past week and the coming week, and 5.60 in Past month and Past year. A forecast in Today keeps the coming week's scores, and so does a conditional fact, which is marked like any forecast: it may never happen, but Coming week is mostly made of them, and without marks the section would never stand out. These are raw scores, the same for a day and a calendar period. Past week and Past month run in date order, so the marks are what pick out their strongest facts. A calendar period scores too little to be exceptional, even as an all-time record.

A marked dot has a steady glow, and every 6 seconds it sends out a thin ring that spreads and fades, like a shockwave. The ring catches the eye, and the glow, which stays, shows which dot it came from. The page gives each one its strength as `--standout`, and the glow grows wider and brighter with it. The ring goes further and starts brighter too: from 5 px and half bright at a strength of 0 to about 14 px at 0.9. Then an exceptional fact gets a boost, there to be impossible to miss: between 0.9 and 1 its ring grows to about 65 px and thicker, past its panel, and its glow to nearly twice the size, so it is far bigger than everything else on the page. A second ring just after the first fades in from a strength of 0.6 and is at full brightness from 1.1. The page is built in one go, so its rings start together and stay in step rather than shimmering. A conditional fact has no ring, in motion or still, and only 60% of the glow, since it may never happen and a week often has one or two. The ring sits outside the dot, so its shape still shows the fact's status. It pauses when the tab is hidden, and with reduced motion it stands still, as a ring that is further out and brighter the stronger the fact, with the second ring around it, kept to its size without the boost so it doesn't cover the text. The headline has no dot, since its size already shows its score, apart from a running headline's So far mark (see Partial above). Screen readers hear "Notable", "Remarkable" or "Exceptional" before the sentence, including on the headline. On the snapshot windows these mark 59 of 79 facts, 9 of them exceptional, since the windows were chosen for their extremes. On 16 November 2026, an ordinary week, 7 dots on each location's page rippled: 2 or 3 of its 6 to 9 facts in Past week, 2 of them remarkable, and 3 to 5 of its 6 or 7 in Past month, 1 or 2 of them remarkable, with none exceptional.

Each fact also has a `why` for the site:

- the value, rank, ties and days compared, and for a conditional fact the forecast value as `forecast` (its `value` is what the day would need), plus `forecastUpper` for a 7-day rain fact's summed upper bound
- the record start, missing days and gaps
- the previous record holder (the best earlier comparable day)
- the since day
- the 10 best comparable days or periods up to the fact's date, counting overlapping runs of days once

## Daylight

`generateDaylightFacts` in `daylight-facts.ts` finds the turning points in the year's daylight: the earliest and latest sunrise, the earliest and latest sunset, and the longest and shortest day. They come from the year's own curve, not from ranks against past years, and every location has the same six each year, give or take a day.

- **Sunrise and sunset** come from `sunTimes` in `src/shared/sun.ts`, NOAA's solar calculator equations, worked out from the location's latitude and longitude. They match the US Naval Observatory's published times to the minute. Sunrise and sunset are when the sun's top edge is on the horizon, allowing for refraction (a zenith of 90.833°).
- **Turning points:** a day is one if its sunrise, sunset or day length is further out than the day before's, and at least as far as the day after's. They are found on the sun's own time, unrounded and without daylight saving, so the curve is smooth and each has exactly one day. At Observatory Hill in 2026 they are the latest sunset on 7 January, the earliest sunset on 12 June, the shortest day on 21 June, the latest sunrise on 30 June, the earliest sunrise on 6 December and the longest day on 22 December.
- **Of the year or the season:** on the clock, daylight saving moves sunrise and sunset an hour. The sunrises just before it starts in October are earlier than December's (5:30am on 3 October 2026, against 5:37am), and those just before it ends in April later than July's. So a turning point is "of the year" only if no other day of its calendar year beats it on the clock, and otherwise "of" its season, if nothing in the season does: "the earliest sunrise of summer", "the latest sunrise of winter". Day lengths don't change with the clock, so the solstices are always of the year.
- **Scoring:** six turning points a year make each about a once-in-61-days fact, so they score log(365.25 / 6), or 4.11 (`scoreDaylight` in `scoring.ts`). Sunrises and sunsets weigh 0.9, since the solstices are the turning points people know, and one of only its season weighs 0.85 more (`seasonDaylightWeight`). So the scores are 4.11, 3.70 and 3.14. That beats an everyday fact, so a solstice can lead Today, but not a record.
- **Selection:** a turning point is news for about a week either side. It goes in Today on the page's date, in Past week for the 6 days before, and in the coming week for the 7 days after the window's end (`daylightAround`), never in Past month. Turning points are at least 9 days apart, so each section has room for every one in its days, on top of its weather facts.
- **Wording:** `describeDaylight` gives "the longest day of the year" or "the earliest sunrise of summer". The site's `daylightSentence` adds the day and its value: "Thursday has the earliest sunrise of summer, at 5:37 am", "Friday had the latest sunset of the year, at 8:10 pm". A solstice gives its daylight: "Today is the longest day of the year, with 14 hours 25 minutes of daylight".
- **On the page:** a daylight fact has its own mark, a half-filled dot ("Daylight" in the legend), since it is neither observed nor forecast. It never gets a standout mark, since it comes round every year. It has no `why`: `facts.json` gives its `event`, `scope`, and its day's `sunrise` and `sunset` to the minute.

Every fact in `facts.json` has a `kind`: `record` for the ranked facts above, and `daylight`.

## Trying it out

- `npm run smoke:facts [location-id] [date] [max-rank]` prints one day's candidate facts.
- `npm run smoke:sections [location-id] [date]` prints the three sections for the 31 days to a date, with day, period and daylight facts.
- `npm run smoke:forecast [location-id]` downloads the live forecast and prints the coming week. With a date as well, it prints the coming week that a 10:30am run that day would have seen, if the forecast had matched what was observed: the data stops the day before, and the rain amounts with a 25% chance are 1.5 times the observed rain.
- The snapshot tests in `test/selection.test.ts` record the sections for five real windows, so any change to the scoring shows up as a diff to review.
