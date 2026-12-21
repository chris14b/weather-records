import {
  isPeriodOnlyMeasure,
  type ChangingMeasure,
  type DateRange,
  type DayMeasure,
  type DaylightEvent,
  type Direction,
  type FactMeasure,
  type Lead,
  type Period,
} from "../shared/facts.ts";
import type { CandidateFact } from "./candidates.ts";
import { comparisonKey, dayKey, keyedDate } from "./daily-facts.ts";
import { addDays, daysBetween, yearBefore } from "./dates.ts";
import type { DaylightCandidate } from "./daylight-facts.ts";
import { coverage, minimumCoverage } from "./scoring.ts";

interface Phrase {
  superlative: string;
  noun: string;
  /** Whether the comparison follows the noun ("in October") rather than leading it. */
  periodAfter?: boolean;
  /** Whether it is a night, which BOM credits to the date it ends on. */
  night?: boolean;
}

const changing: Record<ChangingMeasure, string> = {
  maxTemp: "maximum temperature",
  minTemp: "minimum temperature",
};

function changePhrases(measure: ChangingMeasure): Record<Direction, Phrase> {
  const phrase = (change: string) => ({
    superlative: "biggest",
    noun: `day-to-day ${change} in ${changing[measure]}`,
    periodAfter: true,
  });
  return { highest: phrase("rise"), lowest: phrase("drop") };
}

const phrases: Record<DayMeasure, Record<Direction, Phrase>> = {
  maxTemp: {
    highest: { superlative: "hottest", noun: "day" },
    lowest: { superlative: "coldest", noun: "day" },
  },
  // The site names the night ("last night") and a day's rain ("the 24 hours to 9 am
  // Friday"), so they need no noun.
  minTemp: {
    highest: {
      superlative: "warmest",
      noun: "",
      periodAfter: true,
      night: true,
    },
    lowest: {
      superlative: "coldest",
      noun: "",
      periodAfter: true,
      night: true,
    },
  },
  rain: {
    highest: { superlative: "wettest", noun: "", periodAfter: true },
    lowest: { superlative: "driest", noun: "", periodAfter: true },
  },
  range: {
    highest: { superlative: "biggest", noun: "temperature range" },
    lowest: { superlative: "smallest", noun: "temperature range" },
  },
  maxRelHum: {
    highest: { superlative: "highest", noun: "peak humidity" },
    lowest: { superlative: "lowest", noun: "peak humidity" },
  },
  minRelHum: {
    highest: { superlative: "most humid", noun: "day" },
    lowest: { superlative: "lowest", noun: "humidity" },
  },
  wind: {
    highest: { superlative: "windiest", noun: "day" },
    lowest: { superlative: "calmest", noun: "day" },
  },
  gust: {
    highest: { superlative: "gustiest", noun: "day" },
    lowest: { superlative: "least gusty", noun: "day" },
  },
  solar: {
    highest: { superlative: "sunniest", noun: "day" },
    lowest: { superlative: "gloomiest", noun: "day" },
  },
  temp9am: {
    highest: { superlative: "warmest", noun: "9\u00a0am" },
    lowest: { superlative: "coldest", noun: "9\u00a0am" },
  },
  temp3pm: {
    highest: { superlative: "warmest", noun: "3\u00a0pm" },
    lowest: { superlative: "coldest", noun: "3\u00a0pm" },
  },
  relHum9am: {
    highest: { superlative: "highest", noun: "9\u00a0am humidity" },
    lowest: { superlative: "lowest", noun: "9\u00a0am humidity" },
  },
  relHum3pm: {
    highest: { superlative: "highest", noun: "3\u00a0pm humidity" },
    lowest: { superlative: "lowest", noun: "3\u00a0pm humidity" },
  },
  maxTempChange: changePhrases("maxTemp"),
  minTempChange: changePhrases("minTemp"),
};

const periodSuperlatives: Partial<
  Record<FactMeasure, Record<Direction, string>>
> = {
  rain: { highest: "wettest", lowest: "driest" },
  rainDays: { highest: "most", lowest: "fewest" },
  maxTemp: { highest: "hottest", lowest: "coldest" },
  minTemp: { highest: "warmest", lowest: "coldest" },
  meanTemp: { highest: "warmest", lowest: "coldest" },
  solar: { highest: "sunniest", lowest: "gloomiest" },
  wind: { highest: "windiest", lowest: "calmest" },
  meanRelHum: { highest: "most humid", lowest: "least humid" },
};

// A period's measure that needs saying, since the site names only the period: "October had
// the warmest nights", "the month with the most rain days".
const periodNouns: Partial<Record<FactMeasure, string>> = {
  minTemp: "nights",
  rainDays: "rain days",
};

/**
 * What a fact's day or period was, without naming it, its value, its status or what beat
 * it: e.g. "the
 * second hottest October day since records began in 1859" or "the wettest 7 days since 2022".
 */
export function describeFact(fact: CandidateFact, lead: Lead): string {
  const ranked = lead === "rank" ? rankWords(fact) : "";
  return [
    fact.period.kind === "day"
      ? dayHead(fact, ranked)
      : periodHead(fact, fact.period, ranked),
    lead === "rank" ? rankScope(fact) : sinceScope(fact),
    lead === "rank" ? caveat(fact) : "",
  ].join("");
}

const daylightPhrases: Record<DaylightEvent, string> = {
  earliestSunrise: "the earliest sunrise",
  latestSunrise: "the latest sunrise",
  earliestSunset: "the earliest sunset",
  latestSunset: "the latest sunset",
  longestDay: "the longest day",
  shortestDay: "the shortest day",
};

/** What a turning point in the daylight is, without naming its day: e.g. "the latest sunrise of winter". */
export function describeDaylight({
  event,
  scope,
  date,
}: DaylightCandidate): string {
  const of = scope === "year" ? "the year" : comparisonKey(date, "season");
  return `${daylightPhrases[event]} of ${of}`;
}

const ordinalWords = [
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

/** "first" to "ninth" in words, then "10th", "11th", "21st"…, as the Style Manual has it. */
export function ordinal(n: number): string {
  const word = ordinalWords[n - 1];
  if (word !== undefined) return word;
  const lastTwo = n % 100;
  const suffix =
    lastTwo >= 11 && lastTwo <= 13
      ? "th"
      : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${String(n)}${suffix}`;
}

// A conditional fact names its night only in passing ("A low of 10 °C tonight would make
// it…"), so it needs the noun.
function dayPhrase({ measure, direction, status }: CandidateFact): Phrase {
  if (isPeriodOnlyMeasure(measure)) {
    throw new Error(`There are no day facts about ${measure}`);
  }
  const phrase = phrases[measure][direction];
  return measure === "minTemp" && status === "conditional"
    ? { ...phrase, noun: "night" }
    : phrase;
}

function dayHead(fact: CandidateFact, ranked: string): string {
  const phrase = dayPhrase(fact);
  return [`the ${ranked}${phrase.superlative}`, subject(fact, phrase)]
    .filter((words) => words !== "")
    .join(" ");
}

// The site names calendar periods, so a month, season or year compared with its own kind
// needs no noun: "October was the wettest since 2019". Its minimum and rain days need
// saying: "had the warmest nights". Rolling runs keep their length so the reader knows
// what is being compared: "the wettest 3-day stretch since 18 October".
function periodHead(
  { measure, direction, comparison, date }: CandidateFact,
  period: Exclude<Period, { kind: "day" }>,
  ranked: string,
): string {
  const superlative = periodSuperlatives[measure]?.[direction];
  if (superlative === undefined) {
    throw new Error(`There are no period facts about ${measure}`);
  }
  const head = `the ${ranked}${superlative}`;
  const amongAllMonths = period.kind === "month" && comparison === "all";
  const noun = period.kind === "rolling" ? undefined : periodNouns[measure];
  if (noun !== undefined) {
    return amongAllMonths
      ? `the month with the ${ranked}${superlative} ${noun}`
      : `${head} ${noun}`;
  }
  switch (period.kind) {
    case "rolling": {
      const span = `${String(period.days)}-${measure === "minTemp" ? "night" : "day"} stretch`;
      const headWithSpan = `${head} ${span}`;
      if (comparison === "season") {
        return `${headWithSpan} in ${comparisonKey(date, "season")}`;
      }
      return comparison === "month"
        ? `${headWithSpan} in ${format(date, { month: "long" })}`
        : headWithSpan;
    }
    case "year":
      return period.toDate ? `so far ${head} year` : `${head} year`;
    case "month":
      return amongAllMonths ? `${head} month` : head;
    case "season":
      return head;
  }
}

function rankWords({ rank, ties }: CandidateFact): string {
  return `${ties > 0 ? "equal " : ""}${rank > 1 ? `${ordinal(rank)} ` : ""}`;
}

function subject(
  { comparison, date, measure }: CandidateFact,
  { noun, periodAfter = false, night = false }: Phrase,
): string {
  switch (comparison) {
    case "all":
      return noun;
    case "year":
      return [noun, "of the year so far"].filter((w) => w !== "").join(" ");
    case "season": {
      const season = comparisonKey(date, "season");
      return periodAfter ? after(noun, `in ${season}`) : `${season} ${noun}`;
    }
    case "month": {
      const month = format(date, { month: "long" });
      return periodAfter ? after(noun, `in ${month}`) : `${month} ${noun}`;
    }
    case "calendarDate": {
      // The site names a night by its evening ("last night", "the night of 2 November").
      if (night) {
        const evening = dayMonth(addDays(date, -1));
        return noun === ""
          ? `for the night of ${evening}`
          : `${noun} of ${evening}`;
      }
      const day = dayMonth(date);
      // The site names the 24 hours to 9 am that a day's rain is for.
      if (noun === "") return `for ${day}`;
      if (periodAfter) return after(noun, `on ${day}`);
      return noun === "day" ? day : `${day} ${noun}`;
    }
    case "dayOfWeek": {
      const day = dayKey(date, comparison, measure);
      if (night) return `${day} night`;
      // The site names the 9 am that a day's rain ends at, and it is keyed by the day before.
      if (noun === "") return `from a ${day}`;
      return noun === "day" ? day : `${day} ${noun}`;
    }
  }
}

function after(noun: string, words: string): string {
  return noun === "" ? words : `${noun} ${words}`;
}

function rankScope({
  comparison,
  fullRecord,
  pastYear,
  recordStart,
  date,
}: CandidateFact): string {
  if (comparison === "year") return "";
  if (fullRecord) return ` since records began in ${recordStart.slice(0, 4)}`;
  if (pastYear && recordStart === addDays(yearBefore(date), 1)) {
    return " in the past year";
  }
  const years = daysBetween(recordStart, date) / 365.25;
  return ` since ${recordStart.endsWith("-01-01") || years >= 3 ? recordStart.slice(0, 4) : monthYear(recordStart)}`;
}

function sinceScope({
  since,
  date,
  period,
  comparison,
  measure,
}: CandidateFact): string {
  if (since === null) throw new Error(`A fact for ${date} has no since`);
  switch (period.kind) {
    case "day":
    case "rolling":
      // "The biggest rise in November since November 2024" says November twice.
      if (comparison === "month") return ` since ${since.date.slice(0, 4)}`;
      // The night of 31 December 1999 ended in 2000.
      if (comparison === "calendarDate") {
        return ` since ${keyedDate(since.date, comparison, measure).slice(0, 4)}`;
      }
      return ` since ${earlierDay(
        keyedDate(since.date, comparison, measure),
        keyedDate(date, comparison, measure),
      )}`;
    case "month":
      if (!period.toDate && comparison === "all")
        return ` since ${earlierMonth(since.date, date)}`;
  }
  // Every other period is compared with one a year.
  return ` since ${since.date.slice(0, 4)}`;
}

function caveat(fact: CandidateFact): string {
  if (coverage(fact) >= minimumCoverage) return "";
  if (fact.period.kind !== "day") {
    return ` (not counting ${counted(fact.missingDays, missingUnit(fact))} with gaps)`;
  }
  const longest = fact.gaps.reduce<DateRange | undefined>(
    (best, gap) =>
      best === undefined || length(gap) > length(best) ? gap : best,
    undefined,
  );
  return longest === undefined
    ? ` (with ${counted(fact.missingDays, ["day", "days"])} missing)`
    : ` (no records from ${monthYear(longest.from)} to ${monthYear(longest.to)})`;
}

type Unit = readonly [singular: string, plural: string];

function counted(n: number, [singular, plural]: Unit): string {
  return `${String(n)} ${n === 1 ? singular : plural}`;
}

function missingUnit({ period, comparison }: CandidateFact): Unit {
  if (period.kind === "day") return ["day", "days"];
  if (period.kind === "rolling") return ["run of days", "runs of days"];
  if (period.toDate || comparison !== "all") return ["year", "years"];
  return [period.kind, `${period.kind}s`];
}

function length({ from, to }: DateRange): number {
  return daysBetween(from, to);
}

// A day of the week would be ambiguous here, since the page names the fact's own day.
function earlierDay(earlier: string, date: string): string {
  const days = daysBetween(earlier, date);
  if (earlier.slice(0, 4) === date.slice(0, 4)) return dayMonth(earlier);
  if (days < 365) return `${dayMonth(earlier)} ${earlier.slice(0, 4)}`;
  if (days < 3 * 365) return monthYear(earlier);
  return earlier.slice(0, 4);
}

function earlierMonth(earlier: string, date: string): string {
  if (earlier.slice(0, 4) === date.slice(0, 4)) {
    return format(earlier, { month: "long" });
  }
  return daysBetween(earlier, date) < 3 * 365
    ? monthYear(earlier)
    : earlier.slice(0, 4);
}

function dayMonth(date: string): string {
  return `${String(Number(date.slice(8, 10)))}\u00a0${format(date, { month: "long" })}`;
}

function monthYear(date: string): string {
  return format(date, { month: "long", year: "numeric" });
}

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-AU", {
    ...options,
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
