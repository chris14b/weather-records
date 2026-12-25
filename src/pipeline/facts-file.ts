import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FactsFile, LocationFacts } from "../shared/facts.ts";
import {
  currentStation,
  locations as allLocations,
  type Location,
  stationOffsets,
} from "../shared/locations.ts";
import { generateCandidates } from "./candidates.ts";
import { addDays, sydneyDate } from "./dates.ts";
import { daylightAround } from "./daylight-facts.ts";
import { forecastStart } from "./forecast-facts.ts";
import {
  forecastMaxSchema,
  forecastRainSchema,
  parseForecast,
  savedForecastMax,
  savedForecastRain,
  withSavedMax,
  withSavedRain,
} from "./forecast.ts";
import { type Ftp, withDownloadCache } from "./ftp.ts";
import { updateFtpHistory } from "./ftp-history.ts";
import { withoutRunningGust } from "./gusts.ts";
import { updateDailyFiles } from "./recent.ts";
import {
  type DataDirs,
  dataDirs,
  historyEnd,
  loadHistories,
  seriesFromSources,
} from "./saved-series.ts";
import { mergeRows, readSavedRows, writeSavedRows } from "./saved-table.ts";
import { parseObservationTime, parseRunningValues } from "./observations.ts";
import { parseRainSinceMidnight } from "./readings.ts";
import { withoutRunning } from "./running-facts.ts";
import { selectFacts } from "./selection.ts";
import { temperatureSwing } from "./swing.ts";
import {
  downloadLiveFeeds,
  type LiveFeeds,
  updateSnapshot,
} from "./snapshots.ts";

/** Inside Vite's public directory, so the site serves it in development and the build copies it. */
export const factsPath = join(import.meta.dirname, "../site/public/facts.json");

export interface BuildRequest {
  ftp: Ftp;
  now: Date;
  locations?: readonly Location[];
  dirs?: DataDirs;
  log?: ((message: string) => void) | undefined;
}

/**
 * Fetches what's new from BOM, saves it over the data on disk, and chooses each
 * location's facts as they stand at `now`.
 */
export async function buildFactsFile({
  ftp,
  now,
  locations = allLocations,
  dirs = dataDirs,
  log,
}: BuildRequest): Promise<FactsFile> {
  const cached = withDownloadCache(ftp);
  const feeds = await downloadLiveFeeds(cached);
  const facts: LocationFacts[] = [];
  for (const location of locations) {
    facts.push(
      await buildLocationFacts({
        ftp: cached,
        feeds,
        location,
        now,
        dirs,
        log,
      }),
    );
  }
  return { generatedAt: now.toISOString(), locations: facts };
}

interface LocationBuild {
  ftp: Ftp;
  feeds: LiveFeeds;
  location: Location;
  now: Date;
  dirs: DataDirs;
  log?: ((message: string) => void) | undefined;
}

async function buildLocationFacts({
  ftp,
  feeds,
  location,
  now,
  dirs,
  log,
}: LocationBuild): Promise<LocationFacts> {
  const today = sydneyDate(now);
  const histories = await loadHistories(dirs.raw, location);
  const end = historyEnd(histories);
  const daily = await updateDailyFiles({
    ftp,
    dir: dirs.daily,
    location,
    historyEnd: end,
    today,
  });
  const ftpHistory = await updateFtpHistory({
    ftp,
    dir: dirs.ftpHistory,
    location,
    today,
  });
  const snapshot = await updateSnapshot({
    feeds,
    snapshotDir: dirs.snapshots,
    readingsDir: dirs.readings,
    gustsDir: dirs.gusts,
    location,
    historyEnd: end,
    today,
  });

  const running = parseRunningValues(feeds.observations, location);
  const series = seriesFromSources({
    histories,
    daily,
    snapshot: withoutRunning(snapshot.observations, running),
    ftpHistory,
    readings: snapshot.readings,
    gusts: withoutRunningGust(snapshot.gusts, running),
  });
  const parsed = parseForecast(feeds.forecast, location.forecastArea);
  const { issuedAt } = parsed;
  const station = currentStation(location).station;
  const forecastRainPath = join(dirs.forecastRain, `${station}.csv`);
  const savedRain = mergeRows(
    forecastRainSchema,
    await readSavedRows(forecastRainPath, forecastRainSchema),
    savedForecastRain(parsed.days),
  ).filter(({ date }) => date >= today);
  await writeSavedRows(forecastRainPath, forecastRainSchema, savedRain);
  const forecastMaxPath = join(dirs.forecastMax, `${station}.csv`);
  const savedMax = mergeRows(
    forecastMaxSchema,
    await readSavedRows(forecastMaxPath, forecastMaxSchema),
    savedForecastMax(parsed.days),
  ).filter(({ date }) => date >= today);
  await writeSavedRows(forecastMaxPath, forecastMaxSchema, savedMax);
  const days = withSavedMax(withSavedRain(parsed.days, savedRain), savedMax);
  if (log !== undefined) {
    const obsAt = parseObservationTime(feeds.observations, location);
    const latestDaily = daily.at(-1)?.date ?? "none";
    const [day0] = days;
    const day0Rain =
      day0 === undefined
        ? "none"
        : `${day0.date} chance=${String(day0.rainChance)} range=${String(day0.rain50)}-${String(day0.rain25)}`;
    log(
      `${location.id}: obs=${obsAt} daily=${latestDaily} forecast=${issuedAt} day0(${day0Rain})`,
    );
  }
  const forecast = { days, from: forecastStart(now) };
  const facts = generateCandidates({
    locationId: location.id,
    series,
    windowEnd: today,
    offsets: stationOffsets(location),
    forecast,
    running,
  });
  return {
    locationId: location.id,
    pages: [today, addDays(today, 1)].map((date) =>
      selectFacts({
        date,
        facts,
        series,
        forecast,
        daylight: daylightAround(location, date),
      }),
    ),
    forecast: days.map(({ date, iconCode, precis }) => ({
      date,
      iconCode,
      precis,
    })),
    swing: temperatureSwing({ now, forecast: days, series, running }),
    rainToday: {
      date: today,
      soFar: parseRainSinceMidnight(feeds.readings, location, today),
    },
  };
}

/** Writes the file whole or not at all, so a failed run leaves the last one in place. */
export async function writeFactsFile(
  path: string,
  file: FactsFile,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  await writeFile(partial, `${JSON.stringify(file, null, 2)}\n`);
  await rename(partial, path);
}
