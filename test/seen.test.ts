import { describe, expect, test } from "vitest";
import type {
  DaylightFact,
  FactsFile,
  LocationFacts,
  PageFacts,
  RecordFact,
} from "../src/shared/facts.ts";
import {
  createSeenTracker,
  factKey,
  maxNewAgeMs,
  type KeyValueStorage,
} from "../src/site/seen.ts";

class MemoryStorage implements KeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

const t0 = new Date("2026-12-21T01:00:00.000Z");
const after = (ms: number): Date => new Date(t0.getTime() + ms);
const dayMs = 24 * 60 * 60 * 1000;

const record = (changes: Partial<RecordFact> = {}): RecordFact => ({
  kind: "record",
  date: "2026-12-21",
  from: changes.date ?? "2026-12-21",
  period: { kind: "day" },
  measure: "maxTemp",
  direction: "highest",
  comparison: "all",
  status: "confirmed",
  lead: "since",
  score: 3,
  text: "the hottest day since 13 December",
  why: {
    value: 33,
    rank: 1,
    ties: 0,
    compared: 100,
    recordStart: "2009-01-01",
    fullRecord: false,
    missingDays: 0,
    gaps: [],
    record: null,
    since: null,
    leaders: [],
  },
  ...changes,
});

const solstice: DaylightFact = {
  kind: "daylight",
  date: "2026-12-22",
  event: "longestDay",
  scope: "year",
  sunrise: "2026-12-21T18:41:00.000Z",
  sunset: "2026-12-22T09:06:00.000Z",
  score: 4.11,
  text: "the longest day of the year",
};

const page = (sections: Partial<PageFacts> = {}): PageFacts => ({
  date: "2026-12-21",
  today: [],
  pastWeek: [],
  pastMonth: [],
  thisYear: [],
  comingWeek: [],
  ...sections,
});

const file = (locations: LocationFacts[]): FactsFile => ({
  generatedAt: "2026-12-21T01:30:00.000Z",
  locations,
});

const locationFacts = (
  locationId: string,
  pages: PageFacts[],
): LocationFacts => ({
  locationId,
  pages,
  forecast: [],
  swing: {
    measure: "maxTemp",
    date: "2026-12-21",
    from: 18,
    current: 26,
    forecast: 29,
  },
  rainToday: { date: "2026-12-21", soFar: 0 },
});

describe("factKey", () => {
  test("treats partial, provisional and confirmed observations as the same fact", () => {
    const partial = record({ status: "partial" });
    const provisional = record({ status: "provisional" });
    const confirmed = record({ status: "confirmed" });

    expect(factKey(partial)).toBe(factKey(provisional));
    expect(factKey(provisional)).toBe(factKey(confirmed));
  });

  test("distinguishes forecast, conditional and observed facts for the same day", () => {
    const conditional = record({ status: "conditional" });
    const forecast = record({ status: "forecast" });
    const confirmed = record({ status: "confirmed" });

    expect(factKey(conditional)).not.toBe(factKey(forecast));
    expect(factKey(forecast)).not.toBe(factKey(confirmed));
  });

  test("keeps a period-so-far stable as its end date advances day by day", () => {
    const yesterday = record({
      from: "2026-01-01",
      date: "2026-12-20",
      period: { kind: "year", toDate: true },
      measure: "meanTemp",
    });
    const today = record({
      from: "2026-01-01",
      date: "2026-12-21",
      period: { kind: "year", toDate: true },
      measure: "meanTemp",
    });

    expect(factKey(yesterday)).toBe(factKey(today));
  });

  test("identifies daylight events by date and event", () => {
    expect(factKey(solstice)).toBe("daylight:2026-12-22:longestDay");
  });
});

describe("createSeenTracker", () => {
  test("never marks any fact new for a brand-new visitor, even when switching stations", () => {
    const storage = new MemoryStorage();
    const sydneyPage = page({ today: [record({ measure: "maxTemp" })] });
    const airportPage = page({ today: [record({ measure: "rain" })] });
    const loaded = file([
      locationFacts("sydney-observatory-hill", [sydneyPage]),
      locationFacts("sydney-airport", [airportPage]),
    ]);

    const firstVisit = createSeenTracker(storage, t0);
    expect(
      firstVisit.observe(loaded, "sydney-observatory-hill", sydneyPage, t0)
        .size,
    ).toBe(0);
    expect(
      firstVisit.observe(loaded, "sydney-airport", airportPage, t0).size,
    ).toBe(0);
  });

  test("marks new facts for a visitor returning within a week, and clears them on the next visit", () => {
    const storage = new MemoryStorage();
    const oldFact = record({ date: "2026-12-20", measure: "minTemp" });
    const initialPage = page({ pastWeek: [oldFact] });
    const initialFile = file([
      locationFacts("sydney-observatory-hill", [initialPage]),
    ]);

    createSeenTracker(storage, t0).observe(
      initialFile,
      "sydney-observatory-hill",
      initialPage,
      t0,
    );

    const addedFact = record({ date: "2026-12-21", measure: "rain" });
    const updatedPage = page({ today: [addedFact], pastWeek: [oldFact] });
    const updatedFile = file([
      locationFacts("sydney-observatory-hill", [updatedPage]),
    ]);

    const t1 = after(2 * dayMs);
    const returnVisit = createSeenTracker(storage, t1);
    const firstRender = returnVisit.observe(
      updatedFile,
      "sydney-observatory-hill",
      updatedPage,
      t1,
    );
    expect([...firstRender]).toEqual([factKey(addedFact)]);

    // Re-rendering on filter/sort toggle during the same visit keeps the "New" badge.
    const secondRender = returnVisit.observe(
      updatedFile,
      "sydney-observatory-hill",
      updatedPage,
      after(2 * dayMs + 5_000),
    );
    expect([...secondRender]).toEqual([factKey(addedFact)]);

    const t2 = after(3 * dayMs);
    const thirdVisit = createSeenTracker(storage, t2);
    expect(
      thirdVisit.observe(
        updatedFile,
        "sydney-observatory-hill",
        updatedPage,
        t2,
      ).size,
    ).toBe(0);
  });

  test("does not mark facts new when a fact merely moves across sections", () => {
    const storage = new MemoryStorage();
    const movingObs = record({
      date: "2026-12-21",
      measure: "maxTemp",
      status: "partial",
    });
    const movingForecast = record({
      date: "2026-12-22",
      measure: "rain",
      status: "forecast",
    });
    const day1Page = page({
      today: [movingObs],
      comingWeek: [movingForecast, solstice],
    });
    createSeenTracker(storage, t0).observe(
      file([locationFacts("sydney-observatory-hill", [day1Page])]),
      "sydney-observatory-hill",
      day1Page,
      t0,
    );

    // Next day: Today's partial observation is now confirmed in Past week, and Coming week's
    // forecast and solstice have moved into Today.
    const day2Page = page({
      date: "2026-12-22",
      today: [movingForecast, solstice],
      pastWeek: [{ ...movingObs, status: "confirmed" }],
    });
    const t1 = after(dayMs);
    const nextDayVisit = createSeenTracker(storage, t1);
    expect(
      nextDayVisit.observe(
        file([locationFacts("sydney-observatory-hill", [day2Page])]),
        "sydney-observatory-hill",
        day2Page,
        t1,
      ).size,
    ).toBe(0);
  });

  test("suppresses all 'New' tags if the viewer has not visited in the last 7 days, while refreshing their baseline", () => {
    const storage = new MemoryStorage();
    const oldPage = page({
      today: [record({ date: "2026-12-21", measure: "minTemp" })],
    });
    createSeenTracker(storage, t0).observe(
      file([locationFacts("sydney-observatory-hill", [oldPage])]),
      "sydney-observatory-hill",
      oldPage,
      t0,
    );

    // Return 8 days later (> 7 days): no "New" tags should appear.
    const staleReturnTime = after(maxNewAgeMs + dayMs);
    const weekLaterFact = record({ date: "2026-12-29", measure: "rain" });
    const weekLaterPage = page({
      date: "2026-12-29",
      today: [weekLaterFact],
    });
    const weekLaterFile = file([
      locationFacts("sydney-observatory-hill", [weekLaterPage]),
    ]);

    const staleVisit = createSeenTracker(storage, staleReturnTime);
    expect(
      staleVisit.observe(
        weekLaterFile,
        "sydney-observatory-hill",
        weekLaterPage,
        staleReturnTime,
      ).size,
    ).toBe(0);

    // Returning again 1 day after that refreshed visit DOES show subsequent new facts.
    const freshReturnTime = after(maxNewAgeMs + 2 * dayMs);
    const nextDayFact = record({ date: "2026-12-30", measure: "maxTemp" });
    const nextDayPage = page({
      date: "2026-12-30",
      today: [nextDayFact],
      pastWeek: [weekLaterFact],
    });
    const activeVisit = createSeenTracker(storage, freshReturnTime);
    expect([
      ...activeVisit.observe(
        file([locationFacts("sydney-observatory-hill", [nextDayPage])]),
        "sydney-observatory-hill",
        nextDayPage,
        freshReturnTime,
      ),
    ]).toEqual([factKey(nextDayFact)]);
  });

  test("still shows 'New' tags right up to the 7-day boundary, and suppresses them on a station unviewed for over 7 days", () => {
    const storage = new MemoryStorage();
    const sydneyOld = record({ date: "2026-12-20", measure: "maxTemp" });
    const airportOld = record({ date: "2026-12-20", measure: "wind" });
    const initialFile = file([
      locationFacts("sydney-observatory-hill", [
        page({ pastWeek: [sydneyOld] }),
      ]),
      locationFacts("sydney-airport", [page({ pastWeek: [airportOld] })]),
    ]);

    createSeenTracker(storage, t0).observe(
      initialFile,
      "sydney-observatory-hill",
      initialFile.locations[0]?.pages[0],
      t0,
    );

    // Exactly 7 days later on Observatory Hill: still within the last week.
    const exactWeek = after(maxNewAgeMs);
    const sydneyNew = record({ date: "2026-12-28", measure: "rain" });
    const airportNew = record({ date: "2026-12-28", measure: "gust" });
    const sydneyPage = page({ today: [sydneyNew], pastWeek: [sydneyOld] });
    const airportPage = page({ today: [airportNew], pastWeek: [airportOld] });
    const updatedFile = file([
      locationFacts("sydney-observatory-hill", [sydneyPage]),
      locationFacts("sydney-airport", [airportPage]),
    ]);

    expect([
      ...createSeenTracker(storage, exactWeek).observe(
        updatedFile,
        "sydney-observatory-hill",
        sydneyPage,
        exactWeek,
      ),
    ]).toEqual([factKey(sydneyNew)]);

    // 2 days later (9 days since Sydney Airport was ever viewed, though Observatory Hill was
    // viewed 2 days ago): Sydney Airport re-seeds silently instead of dumping 9 days of tags.
    const day9 = after(maxNewAgeMs + 2 * dayMs);
    const day9Visit = createSeenTracker(storage, day9);
    expect(
      day9Visit.observe(updatedFile, "sydney-airport", airportPage, day9).size,
    ).toBe(0);
  });

  test("keeps unviewed stations' new facts pending when opened within a week", () => {
    const storage = new MemoryStorage();
    const sydneyOld = record({ date: "2026-12-19", measure: "maxTemp" });
    const airportOld = record({ date: "2026-12-19", measure: "wind" });
    const initialFile = file([
      locationFacts("sydney-observatory-hill", [
        page({ pastWeek: [sydneyOld] }),
      ]),
      locationFacts("sydney-airport", [page({ pastWeek: [airportOld] })]),
    ]);

    createSeenTracker(storage, t0).observe(
      initialFile,
      "sydney-observatory-hill",
      initialFile.locations[0]?.pages[0],
      t0,
    );

    const airportNew = record({ date: "2026-12-21", measure: "gust" });
    const sydneyPage = page({ pastWeek: [sydneyOld] });
    const airportPage = page({ today: [airportNew], pastWeek: [airportOld] });
    const updatedFile = file([
      locationFacts("sydney-observatory-hill", [sydneyPage]),
      locationFacts("sydney-airport", [airportPage]),
    ]);

    const t1 = after(dayMs);
    createSeenTracker(storage, t1).observe(
      updatedFile,
      "sydney-observatory-hill",
      sydneyPage,
      t1,
    );

    const t2 = after(2 * dayMs);
    const thirdVisit = createSeenTracker(storage, t2);
    const seenAtAirport = thirdVisit.observe(
      updatedFile,
      "sydney-airport",
      airportPage,
      t2,
    );
    expect([...seenAtAirport]).toEqual([factKey(airportNew)]);
  });

  test("seeds a newly configured station silently rather than marking its history new", () => {
    const storage = new MemoryStorage();
    const sydneyPage = page({ today: [record({ measure: "maxTemp" })] });
    createSeenTracker(storage, t0).observe(
      file([locationFacts("sydney-observatory-hill", [sydneyPage])]),
      "sydney-observatory-hill",
      sydneyPage,
      t0,
    );

    const perisherPage = page({
      pastMonth: [record({ date: "2026-12-02", direction: "lowest" })],
    });
    const withNewStation = file([
      locationFacts("sydney-observatory-hill", [sydneyPage]),
      locationFacts("perisher-valley", [perisherPage]),
    ]);

    const t1 = after(dayMs);
    const returnVisit = createSeenTracker(storage, t1);
    expect(
      returnVisit.observe(withNewStation, "perisher-valley", perisherPage, t1)
        .size,
    ).toBe(0);
  });

  test("handles missing or blocked storage gracefully without showing new tags", () => {
    const broken: KeyValueStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    const p = page({ today: [record()] });
    const f = file([locationFacts("sydney-observatory-hill", [p])]);

    expect(
      createSeenTracker(null, t0).observe(f, "sydney-observatory-hill", p, t0)
        .size,
    ).toBe(0);
    expect(
      createSeenTracker(broken, t0).observe(f, "sydney-observatory-hill", p, t0)
        .size,
    ).toBe(0);
  });
});
