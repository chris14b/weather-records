import {
  changingMeasure,
  isChangeMeasure,
  type ChangingMeasure,
  type DayValue,
  type Direction,
  type FactMeasure,
} from "../shared/facts.ts";
import type { CandidateFact } from "./candidates.ts";
import {
  beats,
  dayKey,
  generateDailyFacts,
  rank,
  type SettledValue,
} from "./daily-facts.ts";
import { addDays, daysBetween, sydneyDate, sydneyHour } from "./dates.ts";
import type { ForecastDay } from "./forecast.ts";
import { maxWindowClosesHour } from "./observations.ts";
import { rollingComparisons, runRanker } from "./period-facts.ts";
import {
  changeSeries,
  rangeSeries,
  type Series,
  type SeriesDay,
} from "./series.ts";
import { boundariesBetween, justBeyond } from "./thresholds.ts";

/** A location's forecast, and the first day whose temperatures it gives facts about. */
export interface ForecastInput {
  days: readonly ForecastDay[];
  /** From `forecastStart`. */
  from: string;
}

export interface ForecastFactsRequest {
  locationId: string;
  series: readonly Series[];
  forecast: ForecastInput;
  /** Running values that count as earlier days for later forecasts in their settled direction. */
  settled?: readonly SettledValue[];
}

/** How far beyond a forecast temperature a conditional fact may reach, in °C. */
const temperatureReach = 2;

const forecastRunDays = [3, 7] as const;

/**
 * BOM gives no rain range on days with a low chance of rain. Below a 25% chance, the
 * amount with a 25% chance is 0 mm, and so is the amount with a 50% chance.
 */
const noRangeChance = 25;

/**
 * The first day of the forecast to give temperature facts about: today until the live
 * maximum's window closes at 9pm, then tomorrow. Before then, today's running maximum
 * settles only how hot the day is, so the forecast still says how cold it might be.
 */
export function forecastStart(now: Date): string {
  const today = sydneyDate(now);
  return sydneyHour(now) < maxWindowClosesHour ? today : addDays(today, 1);
}

/**
 * Ranks the forecast's maximums and minimums from its start, their day-to-day changes,
 * its temperature ranges, its rain on each day, and its rain over 3-day and 7-day runs,
 * against the observed days and the forecast's earlier days. Each except changes and
 * ranges also gets a conditional fact for the most notable value within reach. See
 * docs/facts.md.
 */
export function generateForecastFacts({
  locationId,
  series,
  forecast,
  settled = [],
}: ForecastFactsRequest): CandidateFact[] {
  return series.flatMap((source) => [
    ...dayFacts(locationId, source, forecast, series, settled),
    ...(source.measure === "rain"
      ? rainFacts(locationId, source, forecast.days)
      : []),
  ]);
}

type ForecastMeasure = "maxTemp" | "minTemp";

function isForecastMeasure(measure: string): measure is ForecastMeasure {
  return measure === "maxTemp" || measure === "minTemp";
}

/**
 * A maximum, minimum, rain, change or range series with the forecast's values added after
 * the last observed day: temperatures from the forecast's start, changes and ranges from
 * the matching series in `allSeries` with the forecast added, and the rain with a 50%
 * chance. Any other series is unchanged.
 */
export function forecastSeries<Measure extends FactMeasure>(
  source: Series<Measure>,
  forecast: ForecastInput,
  allSeries: readonly Series[] = [],
): Series<Measure> {
  if (isChangeMeasure(source.measure)) {
    const baseMeasure = changingMeasure(source.measure);
    const base = allSeries.find(
      (candidate): candidate is Series<ChangingMeasure> =>
        candidate.measure === baseMeasure,
    );
    if (base === undefined) return source;
    const baseObservedTo = base.days.at(-1)?.date ?? "";
    const forecastDays = changeSeries(forecastSeries(base, forecast))
      .days.filter((day) => day.date > baseObservedTo)
      .map((day): SeriesDay => ({ ...day, status: "forecast" }));
    return { ...source, days: [...source.days, ...forecastDays] };
  }
  if (source.measure === "range") {
    const max = allSeries.find((candidate) => candidate.measure === "maxTemp");
    const min = allSeries.find((candidate) => candidate.measure === "minTemp");
    if (max === undefined || min === undefined) return source;
    const maxObservedTo = max.days.at(-1)?.date ?? "";
    const minObservedTo = min.days.at(-1)?.date ?? "";
    const forecastDays = rangeSeries(
      forecastSeries(max, forecast),
      forecastSeries(min, forecast),
    )
      .days.filter(
        (day) => day.date > maxObservedTo || day.date > minObservedTo,
      )
      .map((day): SeriesDay => ({ ...day, status: "forecast" }));
    return { ...source, days: [...source.days, ...forecastDays] };
  }
  const observedTo = source.days.at(-1)?.date ?? "";
  const forecastDays = forecast.days.flatMap((day): SeriesDay[] => {
    const value = forecastValue(source.measure, day, forecast.from);
    return value === undefined || value.date <= observedTo
      ? []
      : [{ ...value, status: "forecast" }];
  });
  return { ...source, days: [...source.days, ...forecastDays] };
}

function forecastValue(
  measure: Series["measure"],
  day: ForecastDay,
  from: string,
): DayValue | undefined {
  if (measure === "rain") {
    const rain = forecastRain(day);
    return rain === undefined ? undefined : creditRain(day, rain.rain50);
  }
  if (!isForecastMeasure(measure) || day.date < from) return undefined;
  const value = day[measure];
  return value === null ? undefined : { date: day.date, value };
}

/** Observed rain is the 24 hours to 9am, so most of a forecast day's rain counts towards the next day's. */
function creditRain(day: ForecastDay, value: number): DayValue {
  return { date: addDays(day.date, 1), value };
}

function dayFacts(
  locationId: string,
  source: Series,
  forecast: ForecastInput,
  allSeries: readonly Series[],
  settled: readonly SettledValue[],
): CandidateFact[] {
  // Each day is compared with the forecast's earlier days too, as if they come true.
  const extended = forecastSeries(source, forecast, allSeries);
  const relevant = settled.filter((value) => value.measure === source.measure);
  if (relevant.length === 0) {
    return dayFactsFor(locationId, extended, source.days.length, forecast.days);
  }
  const directions: readonly Direction[] =
    source.measure === "rain" ? ["highest"] : ["highest", "lowest"];
  return directions.flatMap((direction) => {
    const withRunning = withSettled(
      extended,
      source.days.length,
      relevant,
      direction,
    );
    return dayFactsFor(
      locationId,
      withRunning,
      source.days.length,
      forecast.days,
      direction,
    );
  });
}

function dayFactsFor(
  locationId: string,
  extended: Series,
  observedDays: number,
  days: readonly ForecastDay[],
  onlyDirection?: Direction,
): CandidateFact[] {
  const facts = forecastDayFacts(locationId, extended, observedDays).filter(
    (fact) =>
      fact.status === "forecast" &&
      (onlyDirection === undefined || fact.direction === onlyDirection),
  );
  if (extended.measure === "rain") {
    return [...facts, ...rainChances(locationId, extended, observedDays, days)];
  }
  // Changes and ranges move with two values, so the single-day 2 °C reach doesn't apply.
  if (isChangeMeasure(extended.measure) || extended.measure === "range") {
    return facts;
  }
  return facts.flatMap((fact) => {
    const earlier = comparableEarlier(extended, fact);
    const value = conditionalValue(
      earlier.map((day) => day.value),
      fact.value,
      reach(fact.value, temperatureReach, fact.direction),
      fact.direction,
    );
    if (value === undefined) return [fact];
    return [
      fact,
      {
        ...fact,
        ...rank({ date: fact.date, value }, earlier, fact.direction),
        value,
        status: "conditional",
        beatenBy: null,
        forecast: fact.value,
      },
    ];
  });
}

/**
 * Adds running values after the observed days when they match `direction` and are at
 * least as extreme as any forecast for the same day.
 */
function withSettled(
  extended: Series,
  observedDays: number,
  settled: readonly SettledValue[],
  direction: Direction,
): Series {
  const relevant = settled.filter((value) => value.direction === direction);
  if (relevant.length === 0) return extended;
  const observed = extended.days.slice(0, observedDays);
  const observedTo = observed.at(-1)?.date ?? "";
  const forecastByDate = new Map(
    extended.days.slice(observedDays).map((day) => [day.date, day]),
  );
  for (const { date, value } of relevant) {
    if (date <= observedTo) continue;
    const existing = forecastByDate.get(date);
    if (existing === undefined || beats(value, existing.value, direction)) {
      forecastByDate.set(date, { date, value, status: "partial" });
    }
  }
  const days = [...forecastByDate.values()].toSorted((a, b) =>
    a.date.localeCompare(b.date),
  );
  return { ...extended, days: [...observed, ...days] };
}

/** The facts about the days a series has from the forecast, after its observed ones. */
function forecastDayFacts(
  locationId: string,
  series: Series,
  observedDays: number,
): CandidateFact[] {
  const forecastDays = series.days.slice(observedDays);
  const [first, last] = [forecastDays[0], forecastDays.at(-1)];
  if (first === undefined || last === undefined) return [];
  return generateDailyFacts({
    locationId,
    series: [series],
    windowEnd: last.date,
    windowDays: daysBetween(first.date, last.date) + 1,
  });
}

function comparableEarlier(
  series: Series,
  { date, comparison, measure }: CandidateFact,
): SeriesDay[] {
  const key = dayKey(date, comparison, measure);
  return series.days.filter(
    (day) => day.date < date && dayKey(day.date, comparison, measure) === key,
  );
}

/**
 * BOM's rain range ends at the amount with a 25% chance, so each day's chance of doing
 * better than its forecast is ranked at that amount, even when the amount with a 50%
 * chance is 0 mm. Earlier days are compared at what they're forecast.
 */
function rainChances(
  locationId: string,
  extended: Series,
  observedDays: number,
  days: readonly ForecastDay[],
): CandidateFact[] {
  const upper = new Map(
    days.flatMap((day) => {
      const rain25 = forecastRain(day)?.rain25;
      return rain25 === undefined || rain25 === null
        ? []
        : [[creditRain(day, rain25).date, rain25] as const];
    }),
  );
  const atUpper: Series = {
    ...extended,
    days: extended.days.flatMap((day, index) => {
      if (index < observedDays) return [day];
      const value = upper.get(day.date);
      return value === undefined ? [] : [{ ...day, value }];
    }),
  };
  const forecastValues = new Map(
    extended.days.slice(observedDays).map(({ date, value }) => [date, value]),
  );
  return forecastDayFacts(locationId, atUpper, observedDays).flatMap((fact) => {
    const forecastValue = forecastValues.get(fact.date);
    if (forecastValue === undefined) return [];
    const earlier = comparableEarlier(extended, fact);
    const values = earlier.map((day) => day.value);
    if (
      boundariesBetween(values, forecastValue, fact.value, "highest").length ===
      0
    ) {
      return [];
    }
    return [
      {
        ...fact,
        ...rank({ date: fact.date, value: fact.value }, earlier, "highest"),
        status: "conditional",
        beatenBy: null,
        forecast: forecastValue,
      },
    ];
  });
}

/** The rain in every 3-day and 7-day run of forecast days, credited as in `creditRain`. */
function rainFacts(
  locationId: string,
  source: Series,
  days: readonly ForecastDay[],
): CandidateFact[] {
  const first = source.days[0];
  const observedTo = source.days.at(-1)?.date ?? "";
  if (first === undefined) return [];
  const ahead = days.filter(({ date }) => addDays(date, 1) > observedTo);
  return forecastRunDays.flatMap((length) => {
    if (ahead.length < length) return [];
    const ranker = runRanker(source, length);
    const facts: CandidateFact[] = [];
    for (let start = 0; start <= ahead.length - length; start++) {
      facts.push(
        ...runRainFacts(
          locationId,
          source.fullRecord,
          first.date,
          ranker,
          ahead.slice(start, start + length),
          length,
        ),
      );
    }
    return facts;
  });
}

function runRainFacts(
  locationId: string,
  fullRecord: boolean,
  recordStart: string,
  ranker: ReturnType<typeof runRanker>,
  window: readonly ForecastDay[],
  length: number,
): CandidateFact[] {
  const amounts = window.flatMap((day) => forecastRain(day) ?? []);
  const [from, to] = [window[0], window.at(-1)];
  if (from === undefined || to === undefined || amounts.length < length) {
    return [];
  }
  const total = sum(amounts.map(({ rain50 }) => rain50));
  if (total === 0) return [];
  const uppers = amounts.flatMap(({ rain25 }) =>
    rain25 === null ? [] : [rain25],
  );
  const upperTotal = uppers.length === amounts.length ? sum(uppers) : undefined;
  const run = {
    from: addDays(from.date, 1),
    date: addDays(to.date, 1),
    value: total,
  };
  return rollingComparisons.flatMap((comparison) => {
    const ranking = ranker.rank(run, comparison, "highest");
    if (ranking === undefined) return [];
    const fact: CandidateFact = {
      locationId,
      date: run.date,
      from: run.from,
      period: { kind: "rolling", days: length },
      measure: "rain",
      direction: "highest",
      value: total,
      status: "forecast",
      comparison,
      ...ranking,
      recordStart,
      fullRecord,
    };
    const value =
      upperTotal === undefined
        ? undefined
        : conditionalValue(
            ranker.earlierValues(run.date, comparison),
            total,
            upperTotal,
            "highest",
          );
    const conditional =
      value === undefined
        ? undefined
        : ranker.rank({ ...run, value }, comparison, "highest");
    if (
      upperTotal === undefined ||
      value === undefined ||
      conditional === undefined
    ) {
      return [fact];
    }
    return [
      fact,
      {
        ...fact,
        ...conditional,
        value,
        status: "conditional",
        forecast: total,
        forecastUpper: upperTotal,
      },
    ];
  });
}

/**
 * A day's rain with a 50% and a 25% chance. Without a range, a chance below 25% makes both
 * 0 mm, and one below 50% makes the amount with a 50% chance 0 mm.
 */
function forecastRain({
  rain50,
  rain25,
  rainChance,
}: ForecastDay): { rain50: number; rain25: number | null } | undefined {
  if (rain50 !== null && rain25 !== null) return { rain50, rain25 };
  if (rainChance === null || rainChance >= 50) return undefined;
  return { rain50: 0, rain25: rainChance < noRangeChance ? 0 : null };
}

/**
 * The least value that gets the most notable rank and since within reach of the forecast,
 * or undefined if nothing within reach beats what the forecast gets.
 */
function conditionalValue(
  earlier: readonly number[],
  forecast: number,
  limit: number,
  direction: Direction,
): number | undefined {
  const furthest = boundariesBetween(earlier, forecast, limit, direction).at(
    -1,
  );
  return furthest === undefined ? undefined : justBeyond(furthest, direction);
}

function reach(value: number, by: number, direction: Direction): number {
  return direction === "highest" ? value + by : value - by;
}

function sum(values: readonly number[]): number {
  return (
    Math.round(values.reduce((total, value) => total + value, 0) * 10) / 10
  );
}
