import {
  isChangeMeasure,
  isForecastStatus,
  type DaylightFact,
  type FactMeasure,
  type RecordFact,
} from "../shared/facts.ts";
import { sunTimes, type Coordinates } from "../shared/sun.ts";
import {
  addDays,
  amount,
  capitalise,
  clockTime,
  daylightMinutes,
  duration,
  forecastRange,
  longDate,
} from "./naming.ts";

const numberFormat = new Intl.NumberFormat("en-AU");

const smallOrdinals = [
  "",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
];

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "fourth", "10th", "22nd", "113th" (Style Manual: words up to ninth). */
export function ordinal(rank: number): string {
  const word = smallOrdinals[rank];
  if (word !== undefined) return word;
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${numberFormat.format(rank)}th`;
  switch (rank % 10) {
    case 1:
      return `${numberFormat.format(rank)}st`;
    case 2:
      return `${numberFormat.format(rank)}nd`;
    case 3:
      return `${numberFormat.format(rank)}rd`;
    default:
      return `${numberFormat.format(rank)}th`;
  }
}

/** Compact date for leader rows and metadata: "21 Dec 2017". */
export function shortDate(date: string): string {
  const [year = "", month = "1", day = "1"] = date.split("-");
  const monthName = shortMonths[Number(month) - 1] ?? "";
  return `${String(Number(day))}\u00a0${monthName} ${year}`;
}

export interface LeaderBar {
  date: string;
  dateLabel: string;
  rank: number;
  value: number;
  valueLabel: string;
  isCurrent: boolean;
  isTarget?: boolean;
  forecastValue?: number;
  forecastLabel?: string;
}

export interface ExtraBar {
  rank: number;
  label: string;
  value: number;
  valueLabel: string;
  forecastValue?: number;
  forecastLabel?: string;
}

export interface LeadersChart {
  title: string;
  bars: LeaderBar[];
  extraBar: ExtraBar | null;
  min: number;
  max: number;
  note: string;
}

export interface WhyView {
  mode: "pastYear" | "allTime";
  valueLabel: string;
  forecastLabel: string | null;
  observedLabel: string | null;
  rankTitle: string;
  rankLabel: string;
  tiesLabel: string | null;
  recordTitle: string;
  record: {
    valueLabel: string;
    dateLabel: string;
    gapLabel: string | null;
  } | null;
  sinceTitle: string;
  since: {
    valueLabel: string;
    dateLabel: string;
  } | null;
  coverageLabel: string | null;
  chart: LeadersChart;
}

function sinceTitleFor(fact: RecordFact): string {
  const { measure, direction } = fact;
  const low = direction === "lowest";
  switch (measure) {
    case "maxTemp":
    case "minTemp":
    case "meanTemp":
    case "temp9am":
    case "temp3pm":
      return low ? "Last as cold" : "Last as hot";
    case "rain":
    case "rainDays":
      return low ? "Last as dry" : "Last as wet";
    case "wind":
      return low ? "Last as calm" : "Last as windy";
    case "gust":
      return low ? "Last as calm" : "Last as gusty";
    case "solar":
      return low ? "Last as gloomy" : "Last as sunny";
    default:
      return "Last matched or beaten";
  }
}

function recordGapLabel(
  fact: RecordFact,
  record: { date: string; value: number } | null,
  ties: number,
  isPastYear: boolean,
): string | null {
  const { why, measure, direction } = fact;
  if (record === null) return null;
  const diff = Math.abs(record.value - why.value);
  const word = isPastYear
    ? direction === "lowest"
      ? "lowest"
      : "highest"
    : "record";
  if (diff < 1e-9) {
    return ties > 0 ? `Equals the ${word}` : `New ${word}`;
  }
  const distance = amount(
    measure,
    diff,
    isForecastStatus(fact.status) && measure !== "minTemp",
  );
  if (fact.status === "conditional") {
    return `${distance} from ${word}`;
  }
  const isTemp =
    measure === "maxTemp" ||
    measure === "minTemp" ||
    measure === "meanTemp" ||
    measure === "temp9am" ||
    measure === "temp3pm";
  if (isTemp) {
    if (isPastYear) {
      return direction === "highest"
        ? `${distance} cooler than highest`
        : `${distance} warmer than lowest`;
    }
    return direction === "highest"
      ? `${distance} short of record`
      : `${distance} above record`;
  }
  return `${distance} short of ${word}`;
}

function barMagnitude(measure: FactMeasure, value: number): number {
  return isChangeMeasure(measure) ? Math.abs(value) : value;
}

function chartScale(
  measure: FactMeasure,
  values: number[],
): { min: number; max: number } {
  if (values.length === 0) return { min: 0, max: 1 };
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const startsAtZero =
    measure === "rain" ||
    measure === "rainDays" ||
    measure === "wind" ||
    measure === "gust" ||
    measure === "solar" ||
    measure === "range" ||
    isChangeMeasure(measure);
  if (startsAtZero) {
    const min = Math.min(0, lo);
    const max = hi <= min ? min + 1 : hi * 1.04;
    return { min, max };
  }
  const span = Math.max(hi - lo, 0.5);
  return {
    min: lo - span * 0.25,
    max: hi + span * 0.08,
  };
}

function signedAmount(
  measure: FactMeasure,
  value: number,
  forecast = false,
): string {
  const formatted = amount(measure, value, forecast);
  return value < 0 ? `\u2212${formatted}` : formatted;
}

function leaderDateLabel(fact: RecordFact, date: string): string {
  const year = date.slice(0, 4);
  if (fact.period.kind === "month" || fact.period.kind === "year") {
    return year;
  }
  if (fact.period.kind === "season") {
    const month = Number(date.slice(5, 7));
    if (month <= 2) {
      const prevYear = String(Number(year) - 1);
      return `${prevYear}\u2013${year.slice(2)}`;
    }
    return year;
  }
  return shortDate(date);
}

function chartTitle(fact: RecordFact, isPastYear: boolean): string {
  const extreme = fact.direction === "lowest" ? "Lowest" : "Highest";
  if (isPastYear) return `${extreme} values in the past year`;
  if ("toDate" in fact.period && fact.period.toDate) {
    const [, month = "1", day = "1"] = fact.date.split("-");
    const cutoff = `${String(Number(day))}\u00a0${shortMonths[Number(month) - 1] ?? ""}`;
    if (fact.period.kind === "year") return `Years to ${cutoff}`;
    if (fact.period.kind === "season") return `Seasons to ${cutoff}`;
    return `Months to ${cutoff}`;
  }
  return `${extreme} comparable values`;
}

function isCurrentLeader(
  fact: RecordFact,
  leader: RecordFact["why"]["leaders"][number],
): boolean {
  return (
    leader.date === fact.date && Math.abs(leader.value - fact.why.value) < 1e-9
  );
}

function buildChart(
  fact: RecordFact,
  leaders: RecordFact["why"]["leaders"],
  rank: number,
  isPastYear: boolean,
): LeadersChart {
  const { why, measure } = fact;
  const isConditional = fact.status === "conditional";
  const currentInLeaders = leaders.some((l) => isCurrentLeader(fact, l));

  const targetForecast =
    isConditional && why.forecast !== undefined
      ? {
          forecastValue: barMagnitude(measure, why.forecast),
          forecastLabel: forecastRange(
            measure,
            why.forecast,
            why.forecastUpper,
          ),
        }
      : {};

  const bars: LeaderBar[] = leaders.map((leader) => {
    const isCurrent = isCurrentLeader(fact, leader);
    const isTarget = isCurrent && isConditional;
    return {
      date: leader.date,
      dateLabel: leaderDateLabel(fact, leader.date),
      rank: leader.rank,
      value: barMagnitude(measure, leader.value),
      valueLabel: signedAmount(measure, leader.value, false),
      isCurrent,
      ...(isTarget ? { isTarget: true, ...targetForecast } : {}),
    };
  });

  const extraBar: ExtraBar | null = currentInLeaders
    ? null
    : {
        rank,
        label: leaderDateLabel(fact, fact.date),
        value: barMagnitude(measure, why.value),
        valueLabel: signedAmount(measure, why.value, false),
        ...targetForecast,
      };

  const allValues = [
    ...bars.flatMap((b) =>
      b.forecastValue === undefined ? [b.value] : [b.value, b.forecastValue],
    ),
    ...(extraBar === null
      ? []
      : extraBar.forecastValue === undefined
        ? [extraBar.value]
        : [extraBar.value, extraBar.forecastValue]),
  ];
  const { min, max } = chartScale(measure, allValues);

  const note = bars.length === 0 ? "No earlier comparable values" : "";

  return {
    title: chartTitle(fact, isPastYear),
    bars,
    extraBar,
    min,
    max,
    note,
  };
}

function coverageSummary(fact: RecordFact, isPastYear: boolean): string | null {
  const { why } = fact;
  if (why.pastYear || isPastYear) return null;
  const startYear = why.recordStart.slice(0, 4);
  const base = why.fullRecord
    ? `Records since ${startYear}`
    : `Data since ${startYear}`;
  if (why.missingDays === 0) return base;
  const missing = `${numberFormat.format(why.missingDays)} missing day${why.missingDays === 1 ? "" : "s"}`;
  if (why.gaps.length === 0) return `${base} · ${missing}`;
  const gaps = `${numberFormat.format(why.gaps.length)} gap${why.gaps.length === 1 ? "" : "s"}`;
  return `${base} · ${missing} · ${gaps}`;
}

/** Builds all display strings and chart data for a record fact's "why" card. */
export function whyView(fact: RecordFact): WhyView {
  const { why, measure, status, direction } = fact;
  const forecast = isForecastStatus(status);
  const usePastYearContext =
    fact.lead === "since" && why.pastYearContext !== undefined;
  const isPastYear = why.pastYear === true || usePastYearContext;
  const active =
    usePastYearContext && why.pastYearContext !== undefined
      ? why.pastYearContext
      : why;

  const valueLabel = signedAmount(measure, why.value, forecast);
  const forecastLabel =
    status === "conditional" && why.forecast !== undefined
      ? forecastRange(measure, why.forecast, why.forecastUpper)
      : null;
  const observedLabel =
    status === "partial" && fact.observedAt !== undefined
      ? `${valueLabel} by ${clockTime(fact.observedAt)}`
      : null;

  const rankWord = ordinal(active.rank);
  const rankCore = `${active.ties > 0 ? "equal " : ""}${rankWord}`;
  const rankBase = isPastYear
    ? rankCore
    : `${rankCore} of ${numberFormat.format(active.compared)}`;
  const rankLabel =
    status === "conditional" ? `Would be ${rankBase}` : capitalise(rankBase);

  const tiesLabel =
    active.ties === 0
      ? null
      : `${numberFormat.format(active.ties)} earlier tie${active.ties === 1 ? "" : "s"}`;

  const recordTitle = isPastYear
    ? direction === "lowest"
      ? "Past-year lowest"
      : "Past-year highest"
    : "Record";

  const record =
    active.record === null
      ? null
      : {
          valueLabel: signedAmount(measure, active.record.value, false),
          dateLabel: longDate(active.record.date),
          gapLabel: recordGapLabel(
            fact,
            active.record,
            active.ties,
            isPastYear,
          ),
        };

  const since =
    why.since === null
      ? null
      : {
          valueLabel: signedAmount(measure, why.since.value, false),
          dateLabel: longDate(why.since.date),
        };

  return {
    mode: isPastYear ? "pastYear" : "allTime",
    valueLabel,
    forecastLabel,
    observedLabel,
    rankTitle: isPastYear ? "Past-year rank" : "Rank",
    rankLabel,
    tiesLabel,
    recordTitle,
    record,
    sinceTitle: sinceTitleFor(fact),
    since,
    coverageLabel: coverageSummary(fact, isPastYear),
    chart: buildChart(fact, active.leaders, active.rank, isPastYear),
  };
}

/** Computes a clamped 0..100 percentage width for a bar inside a chart scale. */
export function barPercent(value: number, min: number, max: number): number {
  if (max <= min) return 100;
  return Math.max(4, Math.min(100, ((value - min) / (max - min)) * 100));
}

export interface DaylightDayRow {
  date: string;
  dateLabel: string;
  value: number;
  valueLabel: string;
  isCurrent: boolean;
}

export interface DaylightWhyView {
  sunriseLabel: string;
  sunsetLabel: string;
  daylightLabel: string;
  title: string;
  rows: DaylightDayRow[];
  min: number;
  max: number;
}

const clockSecondsFormat = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h12",
});

function roundToSecond(instant: Date): Date {
  return new Date(Math.round(instant.getTime() / 1000) * 1000);
}

function clockSeconds(instant: Date): number {
  const sydney = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(roundToSecond(instant));
  const hour = Number(sydney.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(sydney.find((p) => p.type === "minute")?.value ?? 0);
  const second = Number(sydney.find((p) => p.type === "second")?.value ?? 0);
  return hour * 3600 + minute * 60 + second;
}

function clockTimeWithSeconds(instant: Date): string {
  const parts = clockSecondsFormat.formatToParts(roundToSecond(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const period = part("dayPeriod").toLowerCase();
  return `${part("hour")}:${part("minute")}:${part("second")}\u00a0${period}`;
}

function shortDayMonth(date: string): string {
  const [, month = "1", day = "1"] = date.split("-");
  return `${String(Number(day))}\u00a0${shortMonths[Number(month) - 1] ?? ""}`;
}

function durationWithSeconds(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours)}\u00a0h ${String(minutes)}\u00a0m ${String(seconds)}\u00a0s`;
}

/** Builds the modal details for a daylight turning point using the days around it. */
export function daylightWhyView(
  fact: DaylightFact,
  place: Coordinates,
): DaylightWhyView {
  const isSunrise =
    fact.event === "earliestSunrise" || fact.event === "latestSunrise";
  const isSunset =
    fact.event === "earliestSunset" || fact.event === "latestSunset";
  const isEarliest =
    fact.event === "earliestSunrise" || fact.event === "earliestSunset";

  const rows: DaylightDayRow[] = [];
  for (let offset = -3; offset <= 3; offset += 1) {
    const date = addDays(fact.date, offset);
    const times = sunTimes(date, place);
    if (times === undefined) continue;
    const totalSeconds = Math.round(
      (times.sunset.getTime() - times.sunrise.getTime()) / 1000,
    );
    const value = isSunrise
      ? clockSeconds(times.sunrise)
      : isSunset
        ? clockSeconds(times.sunset)
        : totalSeconds;
    const valueLabel = isSunrise
      ? clockTimeWithSeconds(times.sunrise)
      : isSunset
        ? clockTimeWithSeconds(times.sunset)
        : durationWithSeconds(totalSeconds);
    rows.push({
      date,
      dateLabel: shortDayMonth(date),
      value,
      valueLabel,
      isCurrent: offset === 0,
    });
  }

  const values = rows.map((r) => r.value);
  const lo = values.length === 0 ? 0 : Math.min(...values);
  const hi = values.length === 0 ? 1 : Math.max(...values);
  const span = Math.max(hi - lo, 1);

  const title = isSunrise
    ? "Sunrise over the week"
    : isSunset
      ? "Sunset over the week"
      : "Daylight over the week";

  return {
    sunriseLabel: clockTime(fact.sunrise),
    sunsetLabel: clockTime(fact.sunset),
    daylightLabel: duration(daylightMinutes(fact, place)),
    title,
    rows,
    min: isEarliest ? lo - span * 0.2 : lo - span * 0.4,
    max: hi + span * 0.15,
  };
}
