import { describe, expect, test } from "vitest";
import type { CandidateFact } from "../src/pipeline/candidates.ts";
import { addDays, daysBetween } from "../src/pipeline/dates.ts";
import type { ForecastDay } from "../src/pipeline/forecast.ts";
import {
  forecastStart,
  generateForecastFacts,
} from "../src/pipeline/forecast-facts.ts";
import {
  changeSeries,
  rangeSeries,
  type Series,
} from "../src/pipeline/series.ts";
import type { Comparison, FactMeasure } from "../src/shared/facts.ts";

/** Every day from 2016 to `to` at `baseline`, except the days given. */
function series(
  measure: FactMeasure,
  to: string,
  baseline: number,
  values: Readonly<Record<string, number>> = {},
): Series {
  const days = Array.from(
    { length: daysBetween("2016-01-01", to) + 1 },
    (_, index) => {
      const date = addDays("2016-01-01", index);
      return {
        date,
        value: values[date] ?? baseline,
        status: "confirmed" as const,
      };
    },
  );
  return { measure, days, fullRecord: true };
}

/** A 7-day forecast from 2026-11-06, dry and mild unless changed. */
function forecastDays(
  changes: Readonly<Record<number, Partial<ForecastDay>>> = {},
): ForecastDay[] {
  return Array.from({ length: 7 }, (_, index) => ({
    date: addDays("2026-11-06", index),
    minTemp: index === 0 ? null : 15,
    maxTemp: 20,
    rainChance: 0,
    rain50: null,
    rain25: null,
    iconCode: null,
    precis: null,
    ...changes[index],
  }));
}

function factsFor(
  allSeries: readonly Series[],
  days: readonly ForecastDay[],
  from = "2026-11-06",
): CandidateFact[] {
  return generateForecastFacts({
    locationId: "test",
    series: allSeries,
    forecast: { days, from },
  });
}

function find(
  facts: readonly CandidateFact[],
  {
    date,
    status = "forecast",
    comparison = "all",
    direction = "highest",
  }: Partial<CandidateFact> & { comparison?: Comparison },
): CandidateFact | undefined {
  return facts.find(
    (fact) =>
      (date === undefined || fact.date === date) &&
      fact.status === status &&
      fact.comparison === comparison &&
      fact.direction === direction,
  );
}

const runs = (facts: readonly CandidateFact[], length = 7) =>
  facts.filter(
    ({ period }) => period.kind === "rolling" && period.days === length,
  );

const maxTemps = (values: Readonly<Record<string, number>> = {}) =>
  series("maxTemp", "2026-11-05", 20, values);

describe("forecastStart", () => {
  test.each([
    ["8:30am, with daylight saving", "2026-11-05T21:30:00Z", "2026-11-06"],
    ["8:59pm, with daylight saving", "2026-11-06T09:59:00Z", "2026-11-06"],
    ["9pm, with daylight saving", "2026-11-06T10:00:00Z", "2026-11-07"],
    ["10:30pm, with daylight saving", "2026-11-06T11:30:00Z", "2026-11-07"],
    ["8:59pm, without daylight saving", "2026-06-06T10:59:00Z", "2026-06-06"],
    ["9pm, without daylight saving", "2026-06-06T11:00:00Z", "2026-06-07"],
  ])("at %s (%s) is %s", (_, now, expected) => {
    expect(forecastStart(new Date(now))).toBe(expected);
  });
});

describe("generateForecastFacts", () => {
  test("ranks a forecast maximum against the observed days", () => {
    const facts = factsFor([maxTemps()], forecastDays({ 1: { maxTemp: 30 } }));

    expect(find(facts, { date: "2026-11-07" })).toMatchObject({
      measure: "maxTemp",
      value: 30,
      period: { kind: "day" },
      rank: 1,
      compared: daysBetween("2016-01-01", "2026-11-05") + 3,
      beatenBy: null,
    });
  });

  test("ranks a forecast minimum, from the first day that has one", () => {
    const facts = factsFor(
      [series("minTemp", "2026-11-06", 15)],
      forecastDays({ 2: { minTemp: 5 } }),
    );

    expect(facts.some(({ date }) => date === "2026-11-06")).toBe(false);
    expect(
      find(facts, { date: "2026-11-08", direction: "lowest" }),
    ).toMatchObject({ measure: "minTemp", value: 5, rank: 1 });
  });

  test("compares a forecast day with the forecast's earlier days too", () => {
    const facts = factsFor(
      [maxTemps()],
      forecastDays({
        1: { maxTemp: 38 },
        2: { maxTemp: 37 },
        3: { maxTemp: 39 },
      }),
    );

    expect(find(facts, { date: "2026-11-08" })).toMatchObject({
      rank: 2,
      since: { date: "2026-11-07", value: 38 },
      comparedSince: 1,
    });
    expect(find(facts, { date: "2026-11-07" })?.beatenBy).toEqual({
      date: "2026-11-09",
      value: 39,
    });
  });

  test("gives temperature facts from the day it starts at", () => {
    const days = forecastDays();
    const dates = (from: string) =>
      new Set(
        factsFor([maxTemps()], days, from)
          .filter(({ status }) => status === "forecast")
          .map(({ date }) => date),
      );

    expect(dates("2026-11-06").has("2026-11-06")).toBe(true);
    expect(dates("2026-11-07").has("2026-11-06")).toBe(false);
    expect(dates("2026-11-07").has("2026-11-07")).toBe(true);
  });

  test("leaves out days the series already has", () => {
    const facts = factsFor(
      [series("maxTemp", "2026-11-06", 20)],
      forecastDays({ 0: { maxTemp: 40 } }),
    );

    expect(facts.some(({ date }) => date === "2026-11-06")).toBe(false);
  });

  describe("what it would take", () => {
    const observed = maxTemps({ "2018-01-10": 31, "2020-01-10": 34.5 });

    test("finds the least value within reach that gets the most notable rank", () => {
      const facts = factsFor([observed], forecastDays({ 1: { maxTemp: 33 } }));

      expect(find(facts, { date: "2026-11-07" })).toMatchObject({
        value: 33,
        rank: 2,
        since: { date: "2020-01-10", value: 34.5 },
      });
      expect(
        find(facts, { date: "2026-11-07", status: "conditional" }),
      ).toMatchObject({
        value: 34.6,
        forecast: 33,
        rank: 1,
        ties: 0,
        since: null,
        beatenBy: null,
      });
    });

    test("reaches no more than 2°C beyond the forecast", () => {
      const facts = factsFor([observed], forecastDays({ 1: { maxTemp: 32 } }));

      expect(
        facts.filter(
          ({ date, status, direction }) =>
            date === "2026-11-07" &&
            status === "conditional" &&
            direction === "highest",
        ),
      ).toEqual([]);
    });

    test("reaches down as well as up", () => {
      const facts = factsFor(
        [maxTemps({ "2025-07-01": 12, "2024-07-01": 11.5 })],
        forecastDays({ 1: { maxTemp: 13 } }),
      );

      expect(
        find(facts, {
          date: "2026-11-07",
          status: "conditional",
          direction: "lowest",
        }),
      ).toMatchObject({ value: 11.4, forecast: 13, rank: 1 });
    });
  });

  describe("rain over the next 7 days", () => {
    const observed = series("rain", "2026-11-06", 0, {
      "2020-02-08": 30,
      "2020-02-09": 30,
      "2020-02-10": 30,
    });
    const noRange = { rain50: null, rain25: null };
    const wetWeek = (
      changes: Readonly<Record<number, Partial<ForecastDay>>> = {},
    ) =>
      forecastDays(
        Object.fromEntries(
          Array.from({ length: 7 }, (_, index) => [
            index,
            { rainChance: 80, rain50: 10, rain25: 20, ...changes[index] },
          ]),
        ),
      );

    test("totals the amounts with a 50% chance, each counted towards the next day", () => {
      const facts = runs(factsFor([observed], wetWeek()));

      expect(find(facts, {})).toMatchObject({
        from: "2026-11-07",
        date: "2026-11-13",
        period: { kind: "rolling", days: 7 },
        measure: "rain",
        value: 70,
        rank: 2,
        since: { date: "2020-02-14", value: 90 },
      });
    });

    test("finds what it would take, up to the amounts with a 25% chance", () => {
      const facts = runs(factsFor([observed], wetWeek()));

      expect(find(facts, { status: "conditional" })).toMatchObject({
        value: 90.1,
        forecast: 70,
        forecastUpper: 140,
        rank: 1,
        since: null,
      });
    });

    test("counts a day with a low chance and no rain range as 0 mm", () => {
      const days = wetWeek({ 0: { ...noRange, rainChance: 10 } });

      expect(find(runs(factsFor([observed], days)), {})?.value).toBe(60);
    });

    test("counts a day with a chance below 50% and no rain range as 0 mm, with nothing it could reach", () => {
      const facts = runs(
        factsFor([observed], wetWeek({ 3: { ...noRange, rainChance: 40 } })),
      );

      expect(find(facts, {})?.value).toBe(60);
      expect(find(facts, { status: "conditional" })).toBeUndefined();
    });

    test.each([
      ["no rain range and a chance of 50% or more", { rainChance: 60 }],
      ["no chance of rain either", { rainChance: null }],
    ])("gives no total when a day has %s", (_, change) => {
      const days = wetWeek({ 3: { ...noRange, ...change } });

      expect(runs(factsFor([observed], days))).toEqual([]);
    });

    test("gives no total for a dry week or a short forecast", () => {
      expect(factsFor([observed], forecastDays())).toEqual([]);
      expect(runs(factsFor([observed], wetWeek().slice(0, 6)))).toEqual([]);
    });
  });

  describe("rain over 3 days", () => {
    const observed = series("rain", "2026-11-06", 0, {
      "2020-02-08": 30,
      "2020-02-09": 30,
      "2020-02-10": 30,
    });
    const noRange = { rain50: null, rain25: null };

    test("ranks a wet 3-day run inside an otherwise dry week, with its conditional upper bound", () => {
      const days = forecastDays({
        3: { rainChance: 80, rain50: 20, rain25: 35 },
        4: { rainChance: 80, rain50: 25, rain25: 40 },
        5: { rainChance: 80, rain50: 20, rain25: 35 },
      });
      const facts = runs(factsFor([observed], days), 3);

      expect(find(facts, { date: "2026-11-12" })).toMatchObject({
        from: "2026-11-10",
        date: "2026-11-12",
        period: { kind: "rolling", days: 3 },
        measure: "rain",
        value: 65,
        rank: 2,
        since: { date: "2020-02-10", value: 90 },
      });
      expect(
        find(facts, { date: "2026-11-12", status: "conditional" }),
      ).toMatchObject({
        value: 90.1,
        forecast: 65,
        forecastUpper: 110,
        rank: 1,
        since: null,
      });
    });

    test("leaves only the 3-day runs holding an unknown day empty", () => {
      const days = forecastDays({
        0: { rainChance: 80, rain50: 15, rain25: 25 },
        1: { rainChance: 80, rain50: 15, rain25: 25 },
        2: { rainChance: 80, rain50: 15, rain25: 25 },
        3: { ...noRange, rainChance: 60 },
      });
      const threeDay = runs(factsFor([observed], days), 3);

      expect(find(threeDay, { date: "2026-11-09" })).toMatchObject({
        from: "2026-11-07",
        date: "2026-11-09",
        value: 45,
      });
      expect(threeDay.some(({ date }) => date === "2026-11-10")).toBe(false);
    });
  });

  describe("rain on each day", () => {
    const observed = series("rain", "2026-11-06", 0, { "2020-02-08": 30 });
    const wetDay = (change: Partial<ForecastDay>) =>
      forecastDays({
        2: { rainChance: 80, rain50: 40, rain25: 60, ...change },
      });
    const days = (facts: readonly CandidateFact[]) =>
      facts.filter(({ period }) => period.kind === "day");

    test("ranks the amount with a 50% chance as the 24 hours to 9am the next day", () => {
      const facts = days(factsFor([observed], wetDay({})));

      expect(find(facts, {})).toMatchObject({
        from: "2026-11-09",
        date: "2026-11-09",
        measure: "rain",
        value: 40,
        rank: 1,
        status: "forecast",
      });
    });

    test("ranks the amount with a 25% chance when it does better than the forecast", () => {
      const facts = days(
        factsFor([observed], wetDay({ rain50: 20, rain25: 35 })),
      );

      expect(find(facts, { status: "conditional" })).toMatchObject({
        date: "2026-11-09",
        value: 35,
        forecast: 20,
        rank: 1,
      });
    });

    test("ranks the amount with a 25% chance on a day forecast 0 mm", () => {
      const facts = days(
        factsFor([observed], wetDay({ rain50: 0, rain25: 35 })),
      );

      expect(find(facts, {})).toBeUndefined();
      expect(find(facts, { status: "conditional" })).toMatchObject({
        value: 35,
        forecast: 0,
        rank: 1,
      });
    });

    test("gives no chance when the amount with a 25% chance does no better", () => {
      const facts = days(
        factsFor([observed], wetDay({ rain50: 20, rain25: 20 })),
      );

      expect(find(facts, { status: "conditional" })).toBeUndefined();
    });

    test("starts from the day after the observed rain, whatever day the temperatures start from", () => {
      const evening = factsFor(
        [observed],
        forecastDays({ 0: { rain50: 5, rain25: 9 } }),
        "2026-11-07",
      );

      expect(days(evening)).toContainEqual(
        expect.objectContaining({ date: "2026-11-07", measure: "rain" }),
      );
    });

    test("leaves out a day with no rain range and a chance of 50% or more", () => {
      const facts = factsFor(
        [observed],
        wetDay({ rain50: null, rain25: null, rainChance: 60 }),
      );

      expect(days(facts)).toEqual([]);
    });
  });

  describe("day-to-day changes", () => {
    const withChanges = (
      base: Series<"maxTemp" | "minTemp">,
      days: readonly ForecastDay[],
      from = "2026-11-06",
    ) => factsFor([base, changeSeries(base)], days, from);

    const changes = (
      facts: readonly CandidateFact[],
      {
        date,
        status = "forecast",
        comparison = "all",
        direction = "highest",
        measure = "maxTempChange",
      }: Partial<CandidateFact> & { comparison?: Comparison },
    ) =>
      facts.find(
        (fact) =>
          fact.measure === measure &&
          (date === undefined || fact.date === date) &&
          fact.status === status &&
          fact.comparison === comparison &&
          fact.direction === direction,
      );

    test("ranks a forecast change from the last observed day", () => {
      const max: Series<"maxTemp"> = {
        ...series("maxTemp", "2026-11-05", 20, { "2026-11-05": 20.3 }),
        measure: "maxTemp",
      };
      const facts = withChanges(max, forecastDays({ 0: { maxTemp: 30 } }));

      expect(changes(facts, { date: "2026-11-06" })).toMatchObject({
        value: 9.7,
        status: "forecast",
        rank: 1,
        ties: 0,
        since: null,
      });
      expect(
        facts.filter(
          ({ measure, status }) =>
            measure === "maxTempChange" && status === "conditional",
        ),
      ).toEqual([]);
    });

    test("ranks a forecast change between two forecast days and compares with earlier forecast changes", () => {
      const max: Series<"maxTemp"> = {
        ...series("maxTemp", "2026-11-05", 20),
        measure: "maxTemp",
      };
      const facts = withChanges(
        max,
        forecastDays({
          0: { maxTemp: 28 },
          1: { maxTemp: 38 },
          2: { maxTemp: 22 },
        }),
      );

      expect(changes(facts, { date: "2026-11-06" })).toMatchObject({
        value: 8,
        rank: 1,
        beatenBy: { date: "2026-11-07", value: 10 },
      });
      expect(changes(facts, { date: "2026-11-07" })).toMatchObject({
        value: 10,
        rank: 1,
        since: null,
      });
      expect(
        changes(facts, { date: "2026-11-08", direction: "lowest" }),
      ).toMatchObject({
        value: -16,
        rank: 1,
        status: "forecast",
      });
      // Day 3 (2026-11-09) returns to 20 -> drop of -2, ranked 2nd after day 2's -16.
      expect(
        changes(facts, { date: "2026-11-09", direction: "lowest" }),
      ).toMatchObject({
        value: -2,
        rank: 2,
        since: { date: "2026-11-08", value: -16 },
      });
      // Day 4 stays at 20 -> change of 0 -> no fact.
      expect(
        facts.some(
          ({ measure, date }) =>
            measure === "maxTempChange" && date === "2026-11-10",
        ),
      ).toBe(false);
    });

    test("ranks forecast minimum changes from the last observed night and between forecast nights", () => {
      const min: Series<"minTemp"> = {
        ...series("minTemp", "2026-11-06", 15, { "2026-11-06": 16 }),
        measure: "minTemp",
      };
      const facts = withChanges(
        min,
        forecastDays({ 1: { minTemp: 23 }, 2: { minTemp: 14 } }),
      );

      expect(
        changes(facts, {
          date: "2026-11-07",
          measure: "minTempChange",
          direction: "highest",
        }),
      ).toMatchObject({ value: 7, rank: 1, status: "forecast" });
      expect(
        changes(facts, {
          date: "2026-11-08",
          measure: "minTempChange",
          direction: "lowest",
        }),
      ).toMatchObject({ value: -9, rank: 1, status: "forecast" });
    });

    test("keeps status forecast even when the last observed day is provisional", () => {
      const max: Series<"maxTemp"> = {
        measure: "maxTemp",
        fullRecord: true,
        days: [
          { date: "2026-11-04", value: 20, status: "confirmed" },
          { date: "2026-11-05", value: 22, status: "provisional" },
        ],
      };
      const facts = withChanges(max, forecastDays({ 0: { maxTemp: 32 } }));

      expect(changes(facts, { date: "2026-11-06" })).toMatchObject({
        value: 10,
        status: "forecast",
      });
    });

    test("leaves out a change across a missing day", () => {
      const max: Series<"maxTemp"> = {
        ...series("maxTemp", "2026-11-04", 20),
        measure: "maxTemp",
      };
      const facts = withChanges(max, forecastDays({ 0: { maxTemp: 32 } }));

      expect(
        facts.some(
          ({ measure, date }) =>
            measure === "maxTempChange" && date === "2026-11-06",
        ),
      ).toBe(false);
    });
  });

  describe("temperature range", () => {
    const withRange = (
      max: Series<"maxTemp">,
      min: Series<"minTemp">,
      days: readonly ForecastDay[],
      from = "2026-11-06",
    ) => factsFor([max, min, rangeSeries(max, min)], days, from);

    const ranges = (
      facts: readonly CandidateFact[],
      {
        date,
        status = "forecast",
        comparison = "all",
        direction = "highest",
      }: Partial<CandidateFact> & { comparison?: Comparison },
    ) =>
      facts.find(
        (fact) =>
          fact.measure === "range" &&
          (date === undefined || fact.date === date) &&
          fact.status === status &&
          fact.comparison === comparison &&
          fact.direction === direction,
      );

    test("ranks today's range from the observed minimum and forecast maximum, with no conditional fact", () => {
      const max: Series<"maxTemp"> = {
        ...series("maxTemp", "2026-11-05", 20),
        measure: "maxTemp",
      };
      const min: Series<"minTemp"> = {
        ...series("minTemp", "2026-11-06", 15, { "2026-11-06": 12.3 }),
        measure: "minTemp",
      };
      const facts = withRange(max, min, forecastDays({ 0: { maxTemp: 30 } }));

      expect(ranges(facts, { date: "2026-11-06" })).toMatchObject({
        value: 17.7,
        status: "forecast",
        rank: 1,
        ties: 0,
        since: null,
      });
      expect(
        facts.filter(
          ({ measure, status }) =>
            measure === "range" && status === "conditional",
        ),
      ).toEqual([]);
    });

    test("ranks forecast ranges between two forecast values in both directions and against earlier forecast ranges", () => {
      const max: Series<"maxTemp"> = {
        ...series("maxTemp", "2026-11-05", 20),
        measure: "maxTemp",
      };
      const min: Series<"minTemp"> = {
        ...series("minTemp", "2026-11-06", 15),
        measure: "minTemp",
      };
      const facts = withRange(
        max,
        min,
        forecastDays({
          1: { maxTemp: 32, minTemp: 12 }, // range 20
          2: { maxTemp: 30, minTemp: 12 }, // range 18
          3: { maxTemp: 16, minTemp: 15 }, // range 1
        }),
      );

      expect(ranges(facts, { date: "2026-11-07" })).toMatchObject({
        value: 20,
        rank: 1,
        status: "forecast",
      });
      expect(ranges(facts, { date: "2026-11-08" })).toMatchObject({
        value: 18,
        rank: 2,
        since: { date: "2026-11-07", value: 20 },
      });
      expect(
        ranges(facts, { date: "2026-11-09", direction: "lowest" }),
      ).toMatchObject({
        value: 1,
        rank: 1,
        status: "forecast",
      });
    });

    test("keeps status forecast even when the observed minimum is provisional", () => {
      const max: Series<"maxTemp"> = {
        measure: "maxTemp",
        fullRecord: true,
        days: [{ date: "2026-11-05", value: 20, status: "confirmed" }],
      };
      const min: Series<"minTemp"> = {
        measure: "minTemp",
        fullRecord: true,
        days: [
          { date: "2026-11-05", value: 15, status: "confirmed" },
          { date: "2026-11-06", value: 12, status: "provisional" },
        ],
      };
      const facts = withRange(max, min, forecastDays({ 0: { maxTemp: 30 } }));

      expect(ranges(facts, { date: "2026-11-06" })).toMatchObject({
        value: 18,
        status: "forecast",
      });
    });
  });
});
