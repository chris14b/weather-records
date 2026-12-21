import type {
  CalendarPeriod,
  Comparison,
  DateRange,
  DayValue,
  Direction,
  FactMeasure,
  Period,
  ValueStatus,
} from "../shared/facts.ts";
import type { StationOffset } from "../shared/locations.ts";
import type { CandidateFact, CandidatesRequest } from "./candidates.ts";
import { beats, comparisonKey } from "./daily-facts.ts";
import { addDays } from "./dates.ts";
import type { Series } from "./series.ts";

// The mean temperature comes first, so it stands in for its maximum and minimum when it
// scores as well as either.
const periodMeasures: readonly FactMeasure[] = [
  "rain",
  "rainDays",
  "meanTemp",
  "maxTemp",
  "minTemp",
  "solar",
  "wind",
  "meanRelHum",
];

/** Totalled over a period, which then needs every day. The rest are averaged. */
const totalledMeasures: ReadonlySet<FactMeasure> = new Set([
  "rain",
  "rainDays",
]);

/** Measures that get 3-day and 7-day rolling run facts. */
const rollingMeasures: ReadonlySet<FactMeasure> = new Set([
  "rain",
  "maxTemp",
  "minTemp",
]);

/** Rain totals over this many days to each day. */
const rollingDays = [3, 7];

const calendarPeriods: readonly CalendarPeriod[] = ["month", "season", "year"];

const completeComparisons: Record<CalendarPeriod, readonly Comparison[]> = {
  month: ["all", "month"],
  season: ["season"],
  year: ["all"],
};

// A period so far is compared with the same days of earlier years, so it has one comparison.
const toDateComparison: Record<CalendarPeriod, Comparison> = {
  month: "month",
  season: "season",
  year: "all",
};

export const rollingComparisons: readonly Comparison[] = [
  "all",
  "season",
  "month",
];

/** A run of days is a spell only if no one day holds this share of its rain. */
const largestDayShare = 2 / 3;

/** A complete month, season or year has facts for this many days after it ends. */
const calendarWindowDays = 365;

/** A period so far needs this many days to say anything a day can't. */
const minimumToDateDays = 7;

/** A mean may miss this share of each month's days, and no more than `longestMissingRun` in a row. */
const missingShare = 1 / 6;
const longestMissingRun = 3;

/** A period's value, or null if too many of its days are missing. */
interface PeriodValue {
  from: string;
  to: string;
  fromDay: number;
  toDay: number;
  value: number | null;
  status: ValueStatus;
  /** The mean station offset over its days, for comparing across a station change. */
  offset: number;
}

type ValuedPeriod = PeriodValue & { value: number };

/**
 * Ranks rain totals and mean maximum/minimum temperatures over the 3 and 7 days to each
 * day in the window, and the totals and means of every complete month, season and year
 * that ended in the last year, and the current month, season and year so far. See
 * docs/facts.md.
 */
export function generatePeriodFacts({
  locationId,
  series,
  windowEnd,
  windowDays = 31,
  offsets = [],
}: CandidatesRequest): CandidateFact[] {
  const windowStart = dayNumber(addDays(windowEnd, 1 - windowDays));
  const calendarStart = dayNumber(addDays(windowEnd, 1 - calendarWindowDays));
  return periodMeasures.flatMap((measure) => {
    const source = series.find((s) => s.measure === measure);
    const first = source?.days[0];
    if (source === undefined || first === undefined) return [];
    const daily = dailyValues(source, offsets);
    const last = source.days.findLast(({ date }) => date <= windowEnd);
    if (last === undefined || dayNumber(last.date) < windowStart) return [];
    const lastDay = dayNumber(last.date);

    const fact = (
      period: Period,
      comparison: Comparison,
      periods: readonly PeriodValue[],
      candidate: ValuedPeriod,
      direction: Direction,
    ): CandidateFact[] => {
      const comparable = periods.filter(
        (p) => key(p, comparison) === key(candidate, comparison),
      );
      const ranking = rankPeriod(
        comparable,
        comparable.indexOf(candidate),
        direction,
      );
      if (ranking === undefined) return [];
      return [
        {
          locationId,
          date: candidate.to,
          from: candidate.from,
          period,
          measure,
          direction,
          value: candidate.value,
          status: candidate.status,
          comparison,
          ...ranking,
          recordStart: first.date,
          fullRecord: source.fullRecord,
        },
      ];
    };

    const rolling = rollingMeasures.has(measure)
      ? rollingDays.flatMap((days) => {
          const period: Period = { kind: "rolling", days };
          const periods = allPeriods(daily, period, lastDay);
          const directions: readonly Direction[] =
            measure === "rain" ? ["highest"] : ["highest", "lowest"];
          return directions.flatMap((direction) => {
            const candidates = periods
              .filter(isValued)
              .filter(
                (p) =>
                  p.toDay >= windowStart &&
                  isSpell(daily, p, direction, measure, windowStart),
              );
            return rollingComparisons.flatMap((comparison) =>
              candidates.flatMap((candidate) =>
                fact(period, comparison, periods, candidate, direction),
              ),
            );
          });
        })
      : [];

    const calendar = calendarPeriods.flatMap((kind) =>
      [false, true].flatMap((toDate) => {
        const period: Period = { kind, toDate };
        if (toDate && !hasToDate(kind, lastDay)) return [];
        const periods = allPeriods(daily, period, lastDay);
        const candidates = toDate
          ? periods.slice(-1)
          : periods.filter((p) => p.toDay >= calendarStart);
        const comparisons = toDate
          ? [toDateComparison[kind]]
          : completeComparisons[kind];
        return candidates
          .filter(isValued)
          .flatMap((candidate) =>
            comparisons.flatMap((comparison) =>
              (["highest", "lowest"] as const).flatMap((direction) =>
                fact(period, comparison, periods, candidate, direction),
              ),
            ),
          );
      }),
    );

    return [...rolling, ...calendar];
  });
}

/**
 * The periods a fact is compared with, up to and including its own, oldest first, for its
 * "why". Each has a null value if too many of its days are missing.
 */
export function comparablePeriods(
  series: Series,
  { period, comparison, date }: CandidateFact,
): { from: string; date: string; value: number | null }[] {
  const daily = dailyValues(series, []);
  const target = comparisonKey(date, comparison);
  return allPeriods(daily, period, dayNumber(date))
    .filter((p) => key(p, comparison) === target)
    .map(({ from, to, value }) => ({ from, date: to, value }));
}

/** A run of days whose total isn't in the series, such as a forecast's. */
export interface Run {
  from: string;
  date: string;
  value: number;
}

export interface RunRanker {
  /** The totals of the earlier runs comparable with one ending on `date`. */
  earlierValues: (date: string, comparison: Comparison) => number[];
  rank: (
    run: Run,
    comparison: Comparison,
    direction: Direction,
  ) => Ranking | undefined;
}

/**
 * Ranks runs of `days` days that start after the series ends, such as a forecast's,
 * against every run of that length in the series.
 */
export function runRanker(series: Series, days: number): RunRanker {
  const daily = dailyValues(series, []);
  const lastDay = dayNumber(series.days.at(-1)?.date ?? "1970-01-01");
  const periods = allPeriods(daily, { kind: "rolling", days }, lastDay);
  const comparable = (date: string, comparison: Comparison) =>
    periods.filter(
      (period) => key(period, comparison) === comparisonKey(date, comparison),
    );
  return {
    earlierValues: (date, comparison) =>
      comparable(date, comparison)
        .filter(isValued)
        .map(({ value }) => value),
    rank: (run, comparison, direction) => {
      const fromDay = dayNumber(run.from);
      if (fromDay <= lastDay) {
        throw new Error(`A run from ${run.from} overlaps the series`);
      }
      const candidate: PeriodValue = {
        from: run.from,
        to: run.date,
        fromDay,
        toDay: dayNumber(run.date),
        value: run.value,
        status: "forecast",
        offset: 0,
      };
      const runs = [...comparable(run.date, comparison), candidate];
      return rankPeriod(runs, runs.length - 1, direction);
    },
  };
}

/**
 * Whether a run of days says something its days don't: each endpoint beats the baseline
 * in `direction` (0 mm for rain, the calendar month's mean before the window for
 * temperature), so it isn't a shorter run padded with ordinary days, and no single day
 * holds `largestDayShare` or more of the total excess.
 */
function isSpell(
  daily: DailyValues,
  { fromDay, toDay }: ValuedPeriod,
  direction: Direction,
  measure: FactMeasure,
  windowStart: number,
): boolean {
  const baseline = (day: number) =>
    measure === "rain" ? 0 : daily.monthMean(day, windowStart);
  const excess = (day: number) => {
    const base = baseline(day);
    const val = daily.value(day);
    return direction === "highest" ? val - base : base - val;
  };
  const first = excess(fromDay);
  const last = excess(toDay);
  if (!(first > 0 && last > 0)) return false;
  let total = 0;
  let largest = 0;
  for (let day = fromDay; day <= toDay; day++) {
    const dayExcess = excess(day);
    total += dayExcess;
    if (dayExcess > largest) largest = dayExcess;
  }
  return total > 0 && largest < total * largestDayShare;
}

function key(period: PeriodValue, comparison: Comparison): string {
  return comparisonKey(period.to, comparison);
}

function isValued(period: PeriodValue): period is ValuedPeriod {
  return period.value !== null;
}

export type Ranking = Pick<
  CandidateFact,
  | "rank"
  | "ties"
  | "compared"
  | "since"
  | "comparedSince"
  | "beatenBy"
  | "missingDays"
  | "gaps"
>;

/**
 * Ranks a period against the earlier ones in its list, which is in date order. Rolling
 * periods overlap, so a run of them ending on consecutive days counts as one spell, and a
 * period that an overlapping earlier one matched or beat isn't a fact at all.
 */
function rankPeriod(
  periods: readonly PeriodValue[],
  index: number,
  direction: Direction,
): Ranking | undefined {
  const period = periods[index];
  if (period === undefined || !isValued(period)) return undefined;
  const earlier = periods.slice(0, index);
  const valued = earlier.filter(isValued);
  const { beatsEither, matchesOrBeats, equalsEither } = comparers(direction);

  if (
    valued.some(
      (other) => other.toDay >= period.fromDay && matchesOrBeats(other, period),
    )
  )
    return undefined;

  let rank = 1;
  let ties = 0;
  let lastBeat = -Infinity;
  let lastTie = -Infinity;
  for (const other of valued) {
    if (beatsEither(other, period)) {
      if (other.toDay !== lastBeat + 1) rank++;
      lastBeat = other.toDay;
    } else if (equalsEither(other, period)) {
      if (other.toDay !== lastTie + 1) ties++;
      lastTie = other.toDay;
    }
  }

  const sinceIndex = valued.findLastIndex((other) =>
    matchesOrBeats(other, period),
  );
  const missing = earlier.filter((other) => !isValued(other));
  return {
    rank,
    ties,
    compared: valued.length + 1,
    since: dayValue(valued[sinceIndex]),
    comparedSince: valued.length - sinceIndex,
    beatenBy: dayValue(
      periods
        .slice(index + 1)
        .filter(isValued)
        .find((other) => beatsEither(other, period)),
    ),
    missingDays: missing.length,
    gaps: mergedRanges(missing),
  };
}

// Across a station change, a period only beats another if it does so both as measured and
// with the stations' offsets taken out, so neither reading can make a fact untrue.
function comparers(direction: Direction) {
  const adjusted = ({ value, offset }: ValuedPeriod) =>
    Math.round((value - offset) * 100) / 100;
  const beatsEither = (a: ValuedPeriod, b: ValuedPeriod) =>
    beats(a.value, b.value, direction) ||
    beats(adjusted(a), adjusted(b), direction);
  const equalsEither = (a: ValuedPeriod, b: ValuedPeriod) =>
    a.value === b.value || adjusted(a) === adjusted(b);
  return {
    beatsEither,
    equalsEither,
    matchesOrBeats: (a: ValuedPeriod, b: ValuedPeriod) =>
      !(
        beats(b.value, a.value, direction) &&
        beats(adjusted(b), adjusted(a), direction)
      ),
  };
}

function dayValue(period: ValuedPeriod | undefined): DayValue | null {
  return period === undefined ? null : { date: period.to, value: period.value };
}

function mergedRanges(periods: readonly PeriodValue[]): DateRange[] {
  const ranges: (DateRange & { toDay: number })[] = [];
  for (const { from, to, fromDay, toDay } of periods) {
    const previous = ranges.at(-1);
    if (previous !== undefined && fromDay <= previous.toDay + 1) {
      previous.to = to;
      previous.toDay = toDay;
    } else {
      ranges.push({ from, to, toDay });
    }
  }
  return ranges.map(({ from, to }) => ({ from, to }));
}

/** Every period of a kind that ends by `lastDay`, in date order. */
function allPeriods(
  daily: DailyValues,
  period: Period,
  lastDay: number,
): PeriodValue[] {
  switch (period.kind) {
    case "day":
      throw new Error("A single day is not a period");
    case "rolling": {
      const periods: PeriodValue[] = [];
      for (
        let toDay = daily.firstDay + period.days - 1;
        toDay <= lastDay;
        toDay++
      ) {
        periods.push(daily.aggregate(toDay - period.days + 1, toDay, true));
      }
      return periods;
    }
    default:
      return period.toDate
        ? toDatePeriods(daily, period.kind, lastDay)
        : completePeriods(daily, period.kind, lastDay);
  }
}

function completePeriods(
  daily: DailyValues,
  kind: CalendarPeriod,
  lastDay: number,
): PeriodValue[] {
  const periods: PeriodValue[] = [];
  const first = dateOf(daily.firstDay);
  let from = periodStart(kind, first);
  if (from < first) from = nextPeriodStart(kind, from);
  for (; ; from = nextPeriodStart(kind, from)) {
    const toDay = dayNumber(nextPeriodStart(kind, from)) - 1;
    if (toDay > lastDay) return periods;
    periods.push(daily.aggregate(dayNumber(from), toDay));
  }
}

/** The current period so far, and the same days of every earlier year. */
function toDatePeriods(
  daily: DailyValues,
  kind: CalendarPeriod,
  lastDay: number,
): PeriodValue[] {
  const last = dateOf(lastDay);
  const start = periodStart(kind, last);
  const periods: PeriodValue[] = [];
  for (let years = 0; ; years++) {
    const from = shiftYears(start, -years);
    if (dayNumber(from) < daily.firstDay) return periods.reverse();
    periods.push(
      daily.aggregate(dayNumber(from), dayNumber(shiftYears(last, -years))),
    );
  }
}

/**
 * Whether the period holding `day` is under way but not complete, and far enough in to
 * say more than a shorter one: a season after its first month, and a year after January.
 */
function hasToDate(kind: CalendarPeriod, day: number): boolean {
  const date = dateOf(day);
  const start = periodStart(kind, date);
  const end = dayNumber(nextPeriodStart(kind, start)) - 1;
  if (day === end || day - dayNumber(start) + 1 < minimumToDateDays)
    return false;
  return kind === "month" || date.slice(0, 7) !== start.slice(0, 7);
}

function periodStart(kind: CalendarPeriod, date: string): string {
  const month = Number(date.slice(5, 7));
  switch (kind) {
    case "month":
      return `${date.slice(0, 7)}-01`;
    case "year":
      return `${date.slice(0, 4)}-01-01`;
    case "season":
      // Summer starts in December, so January and February belong to the year before's.
      return addMonths(`${date.slice(0, 7)}-01`, -(month % 3));
  }
}

function nextPeriodStart(kind: CalendarPeriod, start: string): string {
  return addMonths(start, { month: 1, season: 3, year: 12 }[kind]);
}

/** The first of the month `months` after a first of the month. */
function addMonths(start: string, months: number): string {
  const index = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1;
  const shifted = index + months;
  const month = String((shifted % 12) + 1).padStart(2, "0");
  return `${String(Math.floor(shifted / 12))}-${month}-01`;
}

/** The same date `years` later, with 29 February becoming the 28th in other years. */
function shiftYears(date: string, years: number): string {
  const shifted = `${String(Number(date.slice(0, 4)) + years)}${date.slice(4)}`;
  return shifted.endsWith("-02-29") && dateOf(dayNumber(shifted)) !== shifted
    ? `${shifted.slice(0, 8)}28`
    : shifted;
}

interface DailyValues {
  firstDay: number;
  /** A day's single-day value, or NaN if it has none. */
  value: (day: number) => number;
  /** The mean of earlier days in the same calendar month before `beforeDay`. */
  monthMean: (day: number, beforeDay: number) => number;
  aggregate: (
    fromDay: number,
    toDay: number,
    requireAllDays?: boolean,
  ) => PeriodValue;
}

/**
 * Indexes a series by day. Rain is totalled, counting a multi-day total that falls wholly
 * inside the period, and must have every day. Temperatures are averaged, and may miss a
 * few days in each month.
 */
function dailyValues(
  series: Series,
  offsets: readonly StationOffset[],
): DailyValues {
  const { measure } = series;
  const firstDay = dayNumber(series.days[0]?.date ?? "1970-01-01");
  const values: number[] = [];
  const provisional: boolean[] = [];
  for (const { date, value, status } of series.days) {
    values[dayNumber(date) - firstDay] = value;
    provisional[dayNumber(date) - firstDay] = status === "provisional";
  }
  const multiDay = (series.multiDay ?? []).map((total) => ({
    ...total,
    fromDay: dayNumber(total.from),
    toDay: dayNumber(total.date),
  }));
  const offsetOn = (date: string) => {
    const offset = offsets.findLast((o) => o.from <= date);
    if (offset === undefined) return 0;
    switch (measure) {
      case "maxTemp":
        return offset.maxTemp;
      case "minTemp":
        return offset.minTemp;
      case "meanTemp":
        return (offset.maxTemp + offset.minTemp) / 2;
      default:
        return 0;
    }
  };
  const value = (day: number) => values[day - firstDay] ?? Number.NaN;

  const sum = (fromDay: number, toDay: number) => {
    let total = 0;
    let isProvisional = false;
    for (let day = fromDay; day <= toDay; day++) {
      const dayValue = value(day);
      if (!Number.isNaN(dayValue)) {
        total += dayValue;
        isProvisional ||= provisional[day - firstDay] === true;
        continue;
      }
      const covering = multiDay.find((m) => m.fromDay <= day && m.toDay >= day);
      if (
        covering === undefined ||
        covering.fromDay < fromDay ||
        covering.toDay > toDay
      )
        return null;
      if (covering.toDay === day) total += covering.value;
    }
    return { value: Math.round(total * 10) / 10, isProvisional, offset: 0 };
  };

  const mean = (fromDay: number, toDay: number, requireAllDays: boolean) => {
    let total = 0;
    let count = 0;
    let offset = 0;
    let isProvisional = false;
    let monthDays = 0;
    let monthMissing = 0;
    let run = 0;
    for (let day = fromDay; day <= toDay; day++) {
      const date = dateOf(day);
      if (day > fromDay && date.endsWith("-01")) {
        monthDays = monthMissing = run = 0;
      }
      monthDays++;
      const dayValue = value(day);
      if (Number.isNaN(dayValue)) {
        if (requireAllDays) return null;
        monthMissing++;
        run++;
      } else {
        run = 0;
        total += dayValue;
        count++;
        offset += offsetOn(date);
        isProvisional ||= provisional[day - firstDay] === true;
      }
      const monthEnd = day === toDay || dateOf(day + 1).endsWith("-01");
      if (
        run > longestMissingRun ||
        (monthEnd && monthMissing > Math.floor(monthDays * missingShare))
      )
        return null;
    }
    return {
      value: Math.round((total / count) * 10) / 10,
      isProvisional,
      offset: Math.round((offset / count) * 100) / 100,
    };
  };

  let cachedBefore = Number.NaN;
  let monthMeans: number[] = [];
  const monthMean = (day: number, beforeDay: number) => {
    if (beforeDay !== cachedBefore) {
      cachedBefore = beforeDay;
      const sums = Array<number>(12).fill(0);
      const counts = Array<number>(12).fill(0);
      for (const { date, value: dayValue } of series.days) {
        if (dayNumber(date) >= beforeDay) break;
        const month = Number(date.slice(5, 7)) - 1;
        sums[month] = (sums[month] ?? 0) + dayValue;
        counts[month] = (counts[month] ?? 0) + 1;
      }
      monthMeans = sums.map((total, month) => {
        const count = counts[month] ?? 0;
        return count === 0 ? Number.NaN : total / count;
      });
    }
    const month = Number(dateOf(day).slice(5, 7)) - 1;
    return monthMeans[month] ?? Number.NaN;
  };

  return {
    firstDay,
    value,
    monthMean,
    aggregate: (fromDay, toDay, requireAllDays = false) => {
      const result = totalledMeasures.has(measure)
        ? sum(fromDay, toDay)
        : mean(fromDay, toDay, requireAllDays);
      return {
        from: dateOf(fromDay),
        to: dateOf(toDay),
        fromDay,
        toDay,
        value: result?.value ?? null,
        status: result?.isProvisional === true ? "provisional" : "confirmed",
        offset: result?.offset ?? 0,
      };
    },
  };
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

function dateOf(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}
