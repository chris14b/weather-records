# NSW weather records

A static website that shows obscure weather records for the current and recent weather in New South Wales, for example "the warmest night of the year so far" or "the 7 days to Sunday are forecast to be the wettest 7 days since 2022". It is built entirely by AI sessions, one task from [docs/plan.md](docs/plan.md) per session.

## How to work in this repo

- Each session does **one** task from `docs/plan.md`: the first one that isn't deferred or blocked and whose dependencies are all finished, unless told otherwise. Don't start the next task.
- Tasks have permanent IDs such as `T15`, never reused and never with a letter after them. Their order in the plan is their priority. The plan's own introduction has the rules.
- When a task is finished, delete it from the plan. First move what later sessions need into the open tasks, [docs/pipeline.md](docs/pipeline.md), [docs/facts.md](docs/facts.md), [docs/decisions.md](docs/decisions.md) or this file. If a task is left unfinished, update its status and notes instead. If a decision below changes, update this file in the same session.
- Decisions recorded here and in [docs/decisions.md](docs/decisions.md) are settled. Don't reopen them without asking.
- Before finishing, `npm test`, `npm run typecheck`, `npm run lint` and `npm run format:check` must all pass.
- File names in `docs/` are lowercase. Only `AGENTS.md`, `CLAUDE.md` and `README.md` are capitalised, because tools look for those names. Keep `AGENTS.md` under 24 KB (Antigravity's per-file rule limit); move longer settled details into [docs/decisions.md](docs/decisions.md).
- When a change affects the UI, leave the dev server running when you finish, so the user can explore it themselves: run `npm run build:data` if `facts.json` is stale, start the dev server (`npm run dev -- --port 5173 --strictPort`, or the `site` server from `.claude/launch.json` in Claude), and give the address, `http://localhost:5173/weather-records/`. Don't stop it, and don't make the user ask.
- When a task is finished, ask the user whether to commit it. One commit per task keeps the history readable.
- The 2-hourly deploy runs commit `data/recent/` to `main`. Run `git pull --rebase` before starting work that inspects recent data, and before pushing.
- Git uses the personal account `chris14b` (GitHub: `chris14b/weather-records`), set in this repository's own git config. Never use `gh` here or change any global git config: both belong to the work account.

## Stack

- TypeScript throughout, on the current Node LTS (26, in `.nvmrc`), with npm.
- Vitest for tests, Vite for the website.
- The data pipeline and the website share the type definitions for `facts.json`.
- Node runs the pipeline's `.ts` files directly through type stripping, with no build step. So `erasableSyntaxOnly` is on (no enums, namespaces or parameter properties), and relative imports use the `.ts` extension.
- Type-checking uses two projects under `tsconfig.json`: `tsconfig.node.json` (pipeline, shared code, tests and config files; Node types, no DOM) and `tsconfig.site.json` (site and shared code; DOM, no Node types). So `src/shared/` must use neither Node nor DOM APIs.
- TypeScript is pinned to `~6.0`, because `typescript-eslint` supports only `<6.1`. Move to TypeScript 7 once it does.
- ESLint uses `typescript-eslint`'s `strictTypeChecked` and `stylisticTypeChecked`, configured in `eslint.config.js` (a `.ts` config would need `jiti`).
- Vite's root is `src/site`, and it builds to `dist/`. Vitest has its own `vitest.config.ts` so it doesn't inherit that root. Tests live in `test/` or next to the code as `*.test.ts`.

## Website and hosting

Settled UI, sky, icon, dev-preview (`?sky`), GitHub Pages, `deploy.yml` and 2-hourly update decisions live in [docs/decisions.md](docs/decisions.md). Read it before changing `src/site/` or `.github/workflows/deploy.yml`.

## Locations

| Location                  | Stations (joined by date)                            | Forecast area                     |
| ------------------------- | ---------------------------------------------------- | --------------------------------- |
| Sydney - Observatory Hill | 066062 until 2020-08-31, then 066214 from 2020-09-01 | Sydney (`NSW_PT131`)              |
| Sydney Airport            | 066037 (Sydney Airport AMO)                          | Mascot (`NSW_PT272`)              |
| Sydney Olympic Park       | 066212 (Sydney Olympic Park AWS, Archery Centre)     | Sydney Olympic Park (`NSW_PT132`) |
| Norah Head                | 061366 (Norah Head AWS)                              | The Entrance (`NSW_PT216`)        |
| Newcastle Nobbys          | 061055 (Newcastle Nobbys Signal Station AWS)         | Newcastle (`NSW_PT102`)           |
| Perisher Valley           | 071075 (Perisher Valley AWS)                         | Perisher Valley (`NSW_PT115`)     |
| Broken Hill Airport       | 047048 (Broken Hill Airport AWS)                     | Broken Hill (`NSW_PT021`)         |

- Use BOM's own names and identifiers. A location is named by its current station's `description` in the observations feed, and its forecast area is matched by AAC code. Never name a location after a nearby suburb, in code, docs or on the site.
- The joins are defined in config, not by merging files. Joining is by fixed cutover date. Never fill one station's gaps with another station's values.
- The Observatory Hill stations differ: the new one reads about 0.3 °C warmer for maximums and cooler for minimums. The site carries a note about the 2020 station change, and one saying that Observatory Hill has no wind instrument, with BOM measuring Sydney Harbour's wind at Fort Denison. A location's notes are `locationNotes` in `src/site/notes.ts`.
- The dropdown lists the locations alphabetically by name. The Locations table's order is the default: its first, Observatory Hill, opens when the address and the remembered choice name none.
- Norah Head's forecast area is The Entrance, the nearest BOM has, as Sydney Airport's is Mascot. The location is named after the station, never the forecast area.
- Newcastle Nobbys' rain starts in 1862 and its temperatures in 1957. Norah Head's record starts in 1995, so its ranks below the top are worth less, as Olympic Park's are. Neither has more than one station in its ZIPs.
- Perisher Valley (1738 m) is the cold location and Broken Hill Airport the hot one. Both have a live station, readings and a forecast area, and neither has more than one station in its ZIPs. Perisher's record starts in 2010, so its ranks below the top are worth less. Its rain includes snow as its water equivalent, and the site has no snow measure.
- Broken Hill Airport's ZIPs have temperatures from 1957 and rain from 1947, but with gaps of years (no temperature from 1963 to mid-1990, no rain from 1991 to early 1995), so "since records began" would be untrue. Its `usableFrom` in config starts its history on 1995-01-01, and its rain starts in May 1995.
- Broken Hill Airport is on Adelaide time, half an hour behind Sydney all year. The pipeline treats every location's clock as Sydney's, so its 9am and 3pm readings, its windows and its midnight are a half hour out. This is known and left for now, as T53.
- Thredbo Top Station (071032, 1957 m, in the `thredbo` folder) was considered and left out, so Perisher Valley is the cold location. Its daily files are too unreliable: since 2021 they have skipped 148 days with no row and left many more blank (in 2026, 69 days with no row and about 50 with no temperature), and skipped days are never filled in later. Every skipped day that config doesn't list fails the build, which stops every location's update.
- The Olympic Park record starts in 2011. Ranks below the top from such a short record are worth less, and scoring must reflect that. An outright record isn't: a record since 2011 is a since of the whole record, so it scores as one.

## Data sources

Use only these. **Never fetch from `www.bom.gov.au` or `api.weather.bom.gov.au` in code.** BOM blocks automated access to its website, and its app API forbids reuse. How the pipeline reads and saves each source, and the quirks of BOM's files, are in [docs/pipeline.md](docs/pipeline.md).

1. **History:** the Climate Data Online ZIPs in `data/raw/`, downloaded by hand and replaced when refreshed. The download links and steps are in [docs/refreshing-history.md](docs/refreshing-history.md). Filenames are `IDCJAC0009_<station>_1800.zip` (rainfall), `IDCJAC0010_…` (max temperature) and `IDCJAC0011_…` (min temperature). Read them directly as ZIPs, and find them by product code and station number. The CSV columns are product, station, year, month, day, value, period in days, and quality (`Y` = checked, `N` = not yet checked).
2. **Recent daily values:** monthly CSVs at `ftp://ftp.bom.gov.au/anon/gen/clim_data/IDCKWCDEA0/tables/nsw/<folder>/<folder>-YYYYMM.csv`. The folders are `sydney_(observatory_hill)`, `sydney_airport_amo`, `sydney_olympic_park_(archery_centre)`, `newcastle_nobbys_signal_station`, `norah_head`, `perisher_valley` and `broken_hill_airport`. These files run one to two days behind and cover 2009 onwards (August 2011 onwards at Olympic Park, May 2010 onwards at Perisher Valley). Blank cells mean missing. They also have each day's highest and lowest relative humidity, its average 10 m wind speed and its solar radiation. The ZIPs have none of those four, so their history is backfilled from these files into `data/ftp-history/` and never pruned. Each folder's first month and any months it has no file for are set in config: the Observatory Hill folder has none from 2018-04 to 2020-07, so those measures are missing there for that period. Any other missing month fails the build. A file may also leave out whole days, with no row, while a station was off (Nobbys, Norah Head, Perisher Valley and Broken Hill do): config lists each such run of days as `omitted`, and a day left out that isn't listed fails the build. Observatory Hill has no anemometer (BOM measures the harbour's wind at Fort Denison), so its files give a wind of `0.00` every day. A wind of `0.00` is missing, never calm, so Observatory Hill has no wind facts.
3. **Live observations:** `ftp://ftp.bom.gov.au/anon/gen/fwo/IDN60920.xml` (latest observations for every NSW station). It includes the running max for 6am–9pm, the overnight min for 6pm–9am, rain to 9am, and the day's strongest gust so far (`maximum_gust_kmh`, midnight to midnight). Each run saves the gust so far as its day's, in `data/recent/gusts/`. No run comes late enough to see the day's gust settle, so where the DWO has a day's gust, it wins. Gusts are kept as long as the readings, 13 months. Observatory Hill has no gusts: its station has no anemometer (`measuresWind: false`), the feed has none for it, and Sydney's DWO takes its wind from Fort Denison, another station.
4. **9am and 3pm readings:** `ftp://ftp.bom.gov.au/anon/gen/fwo/IDN60910.tgz`. It holds one JSON file per NSW station, named by WMO number (`IDN60910.<wmo>.json`), with the last 72 hours of half-hourly observations. The WMO numbers are 94768 (Observatory Hill), 94767 (Sydney Airport) 95765 (Sydney Olympic Park), 94774 (Newcastle Nobbys), 95770 (Norah Head), 94915 (Perisher Valley) and 94691 (Broken Hill Airport). Save the temperature (`air_temp`) and relative humidity (`rel_hum`) from the 09:00 and 15:00 readings only. The run also reads today's `rain_trace` from the 00:00 and 09:00 readings and the latest one, for the rain since midnight shown in Today, and saves none of it. BOM's Daily Weather Observations (DWO) keep the last 13 months of these on its website, as `IDCJDW2124` (Sydney, whose temperature and humidity are Observatory Hill's), `IDCJDW2125` (Sydney Airport) `IDCJDW2061` (Sydney Olympic Park), `IDCJDW2097` (Newcastle Nobbys, whose pressure and cloud are Williamtown's) `IDCJDW2099` (Norah Head), `IDCJDW2112` (Perisher Valley) and `IDCJDW2168` (Broken Hill Airport). They also have each day's strongest gust. The user downloads them by hand to backfill or fill a gap, and `npm run import:dwo` adds them to the saved readings and gusts ([refreshing-history.md](docs/refreshing-history.md)). So the saved readings cover at most the last 13 months: prune anything older.
5. **Forecast:** `ftp://ftp.bom.gov.au/anon/gen/fwo/IDN11060.xml` (the 7-day forecast for NSW towns). Rain comes as a range; the lower bound is the amount with a 50% chance, and the upper bound the amount with a 25% chance.
6. **Sunrise and sunset:** calculated from each station's latitude and longitude. No API is used.

When sources disagree, the ZIPs win, then the FTP daily files, then the job's own live snapshots. The saved copies in `data/recent/` for dates the ZIPs now cover can be deleted.

The build must **fail loudly** in any of these cases rather than publish wrong facts:

- a ZIP is missing
- the station or product in a file doesn't match its name
- the column headers have changed
- there is a gap between the end of the ZIP history and the start of the recent data

## BOM data conventions

- Rain is the 24 hours to 9am, credited to the date on which those 24 hours end.
- The official maximum is for the 24 hours from 9am. The official minimum is for the 24 hours to 9am.
- The live feed's 6am–9pm maximum is close to the official figure but not identical. Treat it as **provisional** until the daily files confirm it.
- A rain value with a period longer than 1 day is a multi-day total. Sydney Airport has 17 of these. Never treat one as a single-day value.
- Missing days are missing. Never count a streak or a period total through a gap.

## Facts

How facts are made, ranked, chosen and worded is explained in [docs/facts.md](docs/facts.md). Keep it in step with the code.

- **Comparisons:** against all records, this year, the same month in every year, the same calendar date, and the same season. The maximum, the minimum and rain are also compared with the same day of the week ("the wettest Saturday since 2022"), all seven alike, for days only: a night and a day's rain by the day they start on. Such a fact never names its day by its day of the week, so it doesn't say it twice. In code and docs, "weekday" would mean Monday to Friday, so the comparison is `dayOfWeek` and weeks start on Monday.
- **Ranks:** a fact can give a rank, such as "the second coldest" or "the equal third wettest", not only "the coldest". Tied values share a rank.
- **Scoring:** narrow comparisons and short records score lower, because they make records easy to set, apart from an outright record. The year so far weighs a little less than a month. A calendar date and a day of the week are about the day and not the weather, so they weigh least and only show when nothing else says as much. An outright all-time record always shows, however short the record. Show a small number of the best facts, without near-duplicates.
- **Recent days:** facts cover the last 31 days, not just the latest, for the home page's Today, Past week and Past month sections, and months, seasons and years for Past year. Each day is judged against the data as it stood on that day, and a fact that a later day has beaten isn't shown.
- **Dates:** every fact carries the date it refers to. The page decides whether to say "today" or "yesterday", based on when it is viewed.
- **Values still running:** the maximum before 9pm, the minimum before 9am, the rain since 9am and the day's gust so far are `partial`. They give facts only the way the final value can't undo (the hottest, the coldest night, the wettest, the gustiest), for single days only, and are never saved as the day's value apart from the maximum from 4pm and the gust. They are worded like observed facts, with no "so far" or time, apart from the rain since 9 am, which is named by when it began ("Rain since 9 am has reached 13.8 mm, the most since 4 November"), so that "tomorrow" doesn't read as a forecast. They share the filled **Observed** badge and carry a quiet **So far** tag on the page (and screen readers hear "So far"). A forecast for the same day is dropped once the running value has reached it.
- **Today never has facts about the average wind, solar or humidity.** A day's facts about them wait for Past week, which starts the next day, so they are never the newest observations. The day's strongest gust, running or not, can be in Today.
- **Wording:** distinguish observed and forecast facts. The live feed is treated as fact: the page shows a provisional fact exactly like a confirmed one, as "Observed". `facts.json` keeps the `provisional` status. Sentences give the value with its unit, name a minimum by its night ("last night") and a day's rain as "the 24 hours to 9 am", say "since records began in 1859" rather than "on record", and don't repeat what the subject already says ("Last night was the coldest since…", "October was the wettest since…").
- **Style:** numbers, dates and times on the site follow the [Australian Government Style Manual](https://www.stylemanual.gov.au/grammar-punctuation-and-conventions/numbers-and-measurements). A non-breaking space (`\u00a0`) goes between a number and its unit ("23.6 °C", "49.6 mm", but "79%"), before "am" and "pm" ("9 am", "10:30 pm"), and between a day and its month ("9 November"). Times are "midday" and "midnight" rather than 12 pm and 12 am, and ordinals are words up to "ninth", then "10th". One deliberate exception: a sentence may start with a year ("2026 was the wettest year…").
- **Daylight:** the earliest and latest sunrise and sunset and the longest and shortest day are facts of their own, from the year's curve rather than ranks. They share the filled **Sun** badge and glyph on the page, never get a standout mark, and are "of the year" only if no other day of the year beats them on the clock, which daylight saving can do; otherwise they are "of" their season.
- **Attribution:** the data is © Bureau of Meteorology, licensed under CC BY 4.0. The site must credit it.
