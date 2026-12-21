import {
  type Fact,
  isForecastStatus,
  type PageFacts,
  type Section,
} from "../shared/facts.ts";
import {
  factType,
  factTypes,
  type FactFilter,
  type FactType,
} from "./fact-types.ts";

/** How sections order their facts: chronologically (default) or most unusual (by score) first. */
export type SortOrder = "date" | "unusual";

export interface ArrangeOptions {
  filter?: FactFilter;
  sort?: SortOrder;
}

/** A location's facts as the page lays them out. */
export interface Page {
  date: string;
  /** Today's strongest observed fact, or failing that its strongest forecast. */
  headline: Fact | undefined;
  /** Today's other facts, observed first, then its forecast and conditional facts. */
  today: Fact[];
  comingWeek: Fact[];
  pastWeek: Fact[];
  pastMonth: Fact[];
  thisYear: Fact[];
  /** The facts that stand out, judged in the section the pipeline chose them for. */
  standouts: ReadonlyMap<Fact, number>;
  /** How many facts of each type appear anywhere on this date's unfiltered page. */
  counts: Readonly<Record<FactType, number>>;
}

function strongest(facts: readonly Fact[]): Fact | undefined {
  return facts.reduce<Fact | undefined>(
    (best, fact) =>
      best === undefined || fact.score > best.score ? fact : best,
    undefined,
  );
}

/**
 * The page for the viewer's today, or if the updates have stopped, the latest one. The
 * page for a date would only be missing before it if the viewer's clock were wrong.
 */
export function pageFor(
  pages: readonly PageFacts[],
  viewerToday: string,
): PageFacts | undefined {
  return pages.findLast(({ date }) => date <= viewerToday) ?? pages[0];
}

function countByType(facts: PageFacts): Record<FactType, number> {
  const counts = Object.fromEntries(
    factTypes.map(({ type }) => [type, 0]),
  ) as Record<FactType, number>;
  for (const section of sections) {
    for (const fact of facts[section]) {
      counts[factType(fact)] += 1;
    }
  }
  return counts;
}

function matching(facts: readonly Fact[], filter: FactFilter): Fact[] {
  return filter === "all"
    ? [...facts]
    : facts.filter((fact) => factType(fact) === filter);
}

function ordered(facts: readonly Fact[], sort: SortOrder): Fact[] {
  return sort === "unusual"
    ? facts.toSorted((a, b) => b.score - a.score)
    : [...facts];
}

/** Lays out a page's sections, leading Today with its headline, filtered and sorted as chosen. */
export function arrange(facts: PageFacts, options: ArrangeOptions = {}): Page {
  const { filter = "all", sort = "date" } = options;

  const standouts = new Map<Fact, number>();
  for (const section of sections) {
    for (const fact of facts[section]) {
      const strength = standout(fact, section);
      if (strength !== undefined) standouts.set(fact, strength);
    }
  }

  const todayMatching = matching(facts.today, filter);
  const headline =
    strongest(todayMatching.filter((fact) => !isForecast(fact))) ??
    strongest(
      todayMatching.filter(
        (fact) => fact.kind === "record" && fact.status === "forecast",
      ),
    );

  return {
    date: facts.date,
    headline,
    today: ordered(
      todayMatching.filter((fact) => fact !== headline),
      sort,
    ),
    comingWeek: ordered(matching(facts.comingWeek, filter), sort),
    pastWeek: ordered(matching(facts.pastWeek, filter), sort),
    pastMonth: ordered(matching(facts.pastMonth, filter), sort),
    thisYear: ordered(matching(facts.thisYear, filter), sort),
    standouts,
    counts: countByType(facts),
  };
}

/** The headline's font size in rem, from 1.75 for an everyday fact to 5.5 for a record. */
export function headlineSize(score: number): number {
  const size = 1.75 + (score - 2) * 0.75;
  return Math.min(5.5, Math.max(1.75, Math.round(size * 100) / 100));
}

const sections: readonly Section[] = [
  "today",
  "pastWeek",
  "pastMonth",
  "thisYear",
  "comingWeek",
];

/**
 * Score where a fact starts to glow/ripple in each section. Decoupled from `furtherFactScores`
 * so quiet months still get marks while exceptional months don't mark most of a section.
 */
const standoutFloors: Readonly<Record<Section, number>> = {
  today: 3.2,
  pastWeek: 4,
  pastMonth: 5.5,
  thisYear: 4.7,
  comingWeek: 4,
};

/** About a once-in-2-years day for one measure, and every 3 months or so across them all. */
const exceptionalScore = 6.5;
const maxStrength = 1.5;

/**
 * How far a fact stands out in its section, if it does: from 0 at the section's standout floor
 * to 1 at the same exceptional score everywhere, and on to 1.5. Forecasts, conditional or not,
 * keep to the coming week's floor, even in Today. Daylight comes round every year.
 */
export function standout(fact: Fact, section: Section): number | undefined {
  if (fact.kind === "daylight") return undefined;
  const floor = standoutFloors[isForecast(fact) ? "comingWeek" : section];
  if (fact.score < floor) return undefined;
  const strength = Math.min(
    maxStrength,
    (fact.score - floor) / (exceptionalScore - floor),
  );
  return Math.round(strength * 100) / 100;
}

function isForecast(fact: Fact): boolean {
  return fact.kind === "record" && isForecastStatus(fact.status);
}
