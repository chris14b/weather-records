import {
  isChangeMeasure,
  isForecastStatus,
  overnightMeasures,
  readingMeasures,
  type DaylightEvent,
  type DaylightFact,
  type FactMeasure,
  type FactWhy,
  type RecordFact,
} from "../shared/facts.ts";
import { type Coordinates, sunTimes } from "../shared/sun.ts";

const daysOfWeek = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

// 1 January 1970, day 0, was a Thursday.
const epochDayOfWeek = 3;

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const sydneyDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Australia/Sydney",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The date in Sydney at an instant, as YYYY-MM-DD. */
export function sydneyDate(instant: Date): string {
  return sydneyDateFormat.format(instant);
}

interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

function parse(date: string): CalendarDate {
  const [year = NaN, month = NaN, day = NaN] = date.split("-").map(Number);
  return { year, month, day };
}

function utcDay({ year, month, day }: CalendarDate): number {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function daysFrom(today: string, date: string): number {
  return utcDay(parse(date)) - utcDay(parse(today));
}

function monthName(month: number): string {
  return months[month - 1] ?? "";
}

/**
 * A day named as it reads mid-sentence from the viewer's today: "today", "yesterday",
 * "tomorrow", its day of the week within 6 days either way unless `byDayOfWeek` is false, otherwise
 * "12 October", with the year when it isn't this year's.
 */
export function dayName(
  date: string,
  today: string,
  byDayOfWeek = true,
): string {
  const offset = daysFrom(today, date);
  if (offset === 0) return "today";
  if (offset === -1) return "yesterday";
  if (offset === 1) return "tomorrow";

  const parsed = parse(date);
  if (byDayOfWeek && Math.abs(offset) <= 6) return dayOfWeek(parsed);
  return dateName(date, today);
}

/** "12 October", with the year when it isn't this year's. */
function dateName(date: string, today: string): string {
  const parsed = parse(date);
  return parsed.year === parse(today).year
    ? dayAndMonth(parsed)
    : `${dayAndMonth(parsed)} ${String(parsed.year)}`;
}

function dayOfWeek(date: CalendarDate): string {
  const index = (((utcDay(date) + epochDayOfWeek) % 7) + 7) % 7;
  return daysOfWeek[index] ?? "";
}

/** "Monday". */
export function dayOfWeekName(date: string): string {
  return dayOfWeek(parse(date));
}

function dayAndMonth({ day, month }: CalendarDate): string {
  return `${String(day)}\u00a0${monthName(month)}`;
}

/** A date with its day of the week: "Monday 9 November". */
export function dayOfWeekDate(date: string): string {
  const parsed = parse(date);
  return `${dayOfWeek(parsed)} ${dayAndMonth(parsed)}`;
}

/** A date in full: "Monday 9 November 2026". */
export function longDate(date: string): string {
  return `${dayOfWeekDate(date)} ${String(parse(date).year)}`;
}

function seasonName(month: number): string {
  if (month === 12 || month <= 2) return "summer";
  if (month <= 5) return "autumn";
  if (month <= 8) return "winter";
  return "spring";
}

type Named = Pick<RecordFact, "period" | "from" | "date"> &
  Partial<Pick<RecordFact, "measure" | "status" | "comparison">>;

/** What the site needs of a fact to make a sentence of it. */
export type Phrased = Named &
  Pick<
    RecordFact,
    "status" | "text" | "measure" | "direction" | "comparison"
  > & {
    why: Pick<FactWhy, "value" | "forecast" | "forecastUpper">;
  };

/**
 * A night named by the evening it starts, mid-sentence: "last night", "tonight", "Thursday
 * night", "the night of 2 November". A minimum is for the 24 hours to 9 am, so the night
 * that ends on `date`. A forecast or a running value for last night is for the night still
 * under way, after midnight, so it is named by its day of the week, unless `byDayOfWeek` is false.
 */
export function nightName(
  date: string,
  today: string,
  isForecast = false,
  byDayOfWeek = true,
): string {
  const evening = addDays(date, -1);
  const offset = daysFrom(today, evening);
  if (offset === 0) return "tonight";
  if (offset === -1 && !isForecast) return "last night";
  if (offset === 1) return "tomorrow night";
  if (!byDayOfWeek || Math.abs(offset) > 6) {
    return `the night of ${dateName(evening, today)}`;
  }
  return `${dayOfWeek(parse(evening))} night`;
}

/** What a fact is about, named mid-sentence: "today", "last night", "the 3 days to Tuesday", "November so far". */
export function periodName(
  { period, from, date, measure, status, comparison }: Named,
  today: string,
): string {
  const start = parse(from);
  // "Thursday was the hottest Thursday" says it twice. A day's rain names its 9 am, and the
  // day before is its day of the week.
  const byDayOfWeek = comparison !== "dayOfWeek";
  switch (period.kind) {
    case "day":
      if (measure === "minTemp") {
        return nightName(
          date,
          today,
          status !== undefined &&
            (isForecastStatus(status) || status === "partial"),
          byDayOfWeek,
        );
      }
      if (measure === "rain") {
        return `the 24 hours to 9\u00a0am ${dayName(date, today)}`;
      }
      return dayName(date, today, byDayOfWeek);
    case "rolling":
      return `the ${String(period.days)} ${measure === "minTemp" ? "nights" : "days"} to ${dayName(date, today)}`;
    case "month": {
      const month = monthName(start.month);
      if (period.toDate) return `${month} so far`;
      return start.year === parse(today).year
        ? month
        : `${month} ${String(start.year)}`;
    }
    case "season": {
      const season = seasonName(start.month);
      if (period.toDate) return `${season} so far`;
      // A season that ended before this year is named by its year, or by both for summer.
      const end = parse(date);
      if (end.year === parse(today).year) return season;
      const years =
        end.year === start.year
          ? String(start.year)
          : `${String(start.year)}\u2013${String(end.year).slice(2)}`;
      return `${season} ${years}`;
    }
    case "year":
      return String(start.year);
  }
}

export function addDays(date: string, days: number): string {
  return new Date((utcDay(parse(date)) + days) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function verb(fact: Phrased, today: string): string {
  const plural = fact.period.kind === "rolling" || isRainDay(fact);
  if (fact.status === "forecast") {
    if (isHad(fact)) return "is forecast to have";
    return `${plural ? "are" : "is"} forecast to be`;
  }
  const ongoing = isOngoing(fact, today);
  if (isHad(fact)) return ongoing ? "has" : "had";
  if (hasPeriodNoun(fact)) {
    if (!ongoing) return "had";
    return fact.period.kind === "year" ? "has so far had" : "has had";
  }
  if (ongoing) return plural ? "are" : "is";
  return plural ? "were" : "was";
}

function isOngoing(fact: Phrased, today: string): boolean {
  if ("toDate" in fact.period) return fact.period.toDate;
  if (readingMeasures.has(fact.measure)) return false;
  // A value still running isn't over until its 9am, even a night's.
  if (overnightMeasures.has(fact.measure) && fact.status !== "partial") {
    return fact.date > today;
  }
  return fact.date >= today;
}

// A day can be "the hottest day", but it has "the lowest peak humidity" or "the coldest 9 am".
function isHad({ measure, direction, period }: Phrased): boolean {
  if (period.kind !== "day") return false;
  if (isChangeMeasure(measure)) return true;
  switch (measure) {
    case "maxTemp":
    case "minTemp":
    case "rain":
    case "wind":
    case "gust":
    case "solar":
      return false;
    case "minRelHum":
      return direction === "lowest";
    default:
      return true;
  }
}

// "October had the warmest nights since 2019", but "was the month with the warmest nights".
// The same goes for rain days.
function hasPeriodNoun({ period, measure, comparison }: Phrased): boolean {
  if (measure !== "minTemp" && measure !== "rainDays") return false;
  if (period.kind === "day" || period.kind === "rolling") return false;
  return !(period.kind === "month" && comparison === "all");
}

function isRainDay({ period, measure }: Phrased): boolean {
  return period.kind === "day" && measure === "rain";
}

const decimal = new Intl.NumberFormat("en-AU", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const whole = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 });

const units: Record<FactMeasure, string> = {
  maxTemp: "°C",
  minTemp: "°C",
  rain: "mm",
  range: "°C",
  maxRelHum: "%",
  minRelHum: "%",
  wind: "km/h",
  gust: "km/h",
  solar: "MJ/m²",
  temp9am: "°C",
  relHum9am: "%",
  temp3pm: "°C",
  relHum3pm: "%",
  maxTempChange: "°C",
  minTempChange: "°C",
  meanTemp: "°C",
  rainDays: "days",
  meanRelHum: "%",
};

const isHumidity = (measure: FactMeasure) => units[measure] === "%";

/**
 * A value with its unit: "23.6 °C", "49.6 mm", "79%". Forecasts, humidity and gusts are
 * whole numbers, so they stay that way. The Style Manual spaces every unit but the
 * percentage sign.
 */
export function amount(
  measure: FactMeasure,
  value: number,
  forecast = false,
): string {
  const humidity = isHumidity(measure);
  const format =
    forecast || humidity || measure === "gust" || measure === "rainDays"
      ? whole
      : decimal;
  const unit =
    measure === "rainDays" && Math.abs(value) === 1 ? "day" : units[measure];
  return `${format.format(Math.abs(value))}${humidity ? "" : "\u00a0"}${unit}`;
}

function valueClause({ measure, period, direction, status, why }: Phrased) {
  const value = amount(measure, why.value, isForecastStatus(status));
  if (period.kind !== "day") {
    if (measure === "maxTemp") return `with an average top of ${value}`;
    if (measure === "minTemp") return `with an average low of ${value}`;
    if (measure === "meanTemp")
      return `with an average temperature of ${value}`;
    if (measure === "solar") return `with an average of ${value} a day`;
    if (measure === "meanRelHum") return `with an average humidity of ${value}`;
    if (measure === "rainDays") return `with ${value}`;
  }
  if (isChangeMeasure(measure)) {
    return `${direction === "highest" ? "up" : "down"} ${value}`;
  }
  switch (measure) {
    case "maxTemp":
      return `with a top of ${value}`;
    case "minTemp":
      return `with a low of ${value}`;
    case "rain":
      return `with ${value}`;
    case "wind":
      return `with an average wind speed of ${value}`;
    case "gust":
      return `with a gust of ${value}`;
    case "minRelHum":
      if (direction === "highest") return `never below ${value}`;
  }
  return `at ${value}`;
}

export function forecastRange(
  measure: FactMeasure,
  low: number,
  high: number | undefined,
): string {
  if (high === undefined || high <= low) return amount(measure, low, true);
  const humidity = isHumidity(measure);
  return `${whole.format(Math.abs(low))}\u2013${whole.format(Math.abs(high))}${humidity ? "" : "\u00a0"}${units[measure]}`;
}

// "A low of 10 °C tonight (forecast 12 °C) would make it…". BOM's rain range ends at the
// amount with a 25% chance, which a rain day's fact is ranked at: "The 24 hours to 9 am
// Monday have a 25% chance of being the wettest since 4 November, with 20 mm or more".
function conditional(fact: Phrased, today: string): Sentence {
  const { measure, why } = fact;
  if (isRainDay(fact)) {
    return {
      before: "",
      subject: capitalise(periodName(fact, today)),
      after: ` have a 25% chance of being ${fact.text}, with ${amount(measure, why.value, true)} or more`,
    };
  }
  const forecast = why.forecast ?? why.value;
  const needs = amount(measure, why.value, true);
  const what =
    measure === "maxTemp"
      ? `A top of ${needs}`
      : measure === "minTemp"
        ? `A low of ${needs}`
        : needs;
  const when = periodName(fact, today);
  const rolling = fact.period.kind === "rolling";
  const preposition = rolling
    ? "in "
    : /^(today|tomorrow|tonight|last night|tomorrow night)$/.test(when)
      ? ""
      : "on ";
  return {
    before: `${what} ${preposition}`,
    subject: when,
    after: ` (forecast ${forecastRange(measure, forecast, why.forecastUpper)}) would make it ${fact.text}`,
  };
}

/**
 * A sentence in three parts, so the site can set the day or period apart: "Last night" +
 * " was the coldest night since 15 October, with a low of 11.6 °C".
 */
export interface Sentence {
  before: string;
  subject: string;
  after: string;
}

// Rain still falling is named by when it began, since the 24 hours to 9 am it is part of
// hasn't ended and "tomorrow" would read as a forecast: "Rain since 9 am has reached…".
function runningRain(fact: Phrased, today: string): Sentence | undefined {
  if (!isRainDay(fact) || fact.status !== "partial") return undefined;
  const started = daysFrom(today, fact.date) - 1;
  if (started !== 0 && started !== -1) return undefined;
  return {
    before: "",
    subject: `Rain since 9\u00a0am${started === -1 ? " yesterday" : ""}`,
    after: ` has reached ${amount(fact.measure, fact.why.value)}, ${fact.text.replace("wettest", "most")}`,
  };
}

/** A fact as a sentence for the viewer's today, without its full stop. */
export function sentence(fact: Phrased, today: string): Sentence {
  if (fact.status === "conditional") return conditional(fact, today);
  const running = runningRain(fact, today);
  if (running) return running;
  return {
    before: "",
    subject: capitalise(periodName(fact, today)),
    after: ` ${verb(fact, today)} ${fact.text}, ${valueClause(fact)}`,
  };
}

const clockFormat = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h12",
});

/** An instant as Sydney's clocks show it: "5:41 am", "8:10 pm", "midday". */
export function clockTime(instant: string): string {
  const parts = clockFormat.formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const period = part("dayPeriod").toLowerCase();
  if (part("hour") === "12" && part("minute") === "00") {
    return period === "am" ? "midnight" : "midday";
  }
  return `${part("hour")}:${part("minute")}\u00a0${period}`;
}

function count(n: number, unit: string): string {
  return `${String(n)} ${unit}${n === 1 ? "" : "s"}`;
}

/** A length of time in words: "14 hours 25 minutes", "10 hours". */
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    hours === 0 ? "" : count(hours, "hour"),
    rest === 0 ? "" : count(rest, "minute"),
  ]
    .filter((words) => words !== "")
    .join(" ");
}

/**
 * A day's daylight rounded to the nearest minute, from the unrounded sun times when
 * `place` is given so rounding sunrise and sunset separately can't shift it by a minute.
 */
export function daylightMinutes(
  fact: DaylightFact,
  place?: Coordinates,
): number {
  const exact = place && sunTimes(fact.date, place);
  const start = exact ? exact.sunrise.getTime() : Date.parse(fact.sunrise);
  const end = exact ? exact.sunset.getTime() : Date.parse(fact.sunset);
  return Math.round((end - start) / 60_000);
}

function daylightValue(fact: DaylightFact, place?: Coordinates): string {
  const { event, sunrise, sunset } = fact;
  switch (event) {
    case "earliestSunrise":
    case "latestSunrise":
      return `at ${clockTime(sunrise)}`;
    case "earliestSunset":
    case "latestSunset":
      return `at ${clockTime(sunset)}`;
    case "longestDay":
    case "shortestDay":
      return `with ${duration(daylightMinutes(fact, place))} of daylight`;
  }
}

// A day is the longest, but it has the earliest sunrise.
const isDayLength = (event: DaylightEvent) =>
  event === "longestDay" || event === "shortestDay";

/**
 * A turning point in the daylight as a sentence for the viewer's today, without its full
 * stop: "Today is the longest day of the year, with 14 hours 25 minutes of daylight".
 */
export function daylightSentence(
  fact: DaylightFact,
  today: string,
  place?: Coordinates,
): Sentence {
  const [present, past] = isDayLength(fact.event)
    ? ["is", "was"]
    : ["has", "had"];
  const verb = fact.date >= today ? present : past;
  return {
    before: "",
    subject: capitalise(dayName(fact.date, today)),
    after: ` ${verb} ${fact.text}, ${daylightValue(fact, place)}`,
  };
}

/** A fact's standout strength as a screen reader hears it, since a smooth scale can't be read out. */
export function standoutWord(strength: number): string {
  if (strength >= 1) return "Exceptional";
  if (strength >= 0.5) return "Remarkable";
  return "Notable";
}
