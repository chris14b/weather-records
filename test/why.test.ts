import { describe, expect, it } from "vitest";
import type { DaylightFact, RecordFact } from "../src/shared/facts.ts";
import {
  barPercent,
  daylightWhyView,
  ordinal,
  shortDate,
  whyView,
} from "../src/site/why.ts";

function makeFact(overrides: Partial<RecordFact> = {}): RecordFact {
  return {
    kind: "record",
    date: "2026-12-18",
    from: "2026-12-12",
    period: { kind: "rolling", days: 7 },
    measure: "minTemp",
    direction: "highest",
    comparison: "month",
    status: "confirmed",
    lead: "rank",
    score: 6.1,
    text: "the equal fourth warmest 7-night stretch in December since records began in 1859",
    why: {
      value: 21.6,
      rank: 4,
      ties: 1,
      compared: 5083,
      recordStart: "1859-01-01",
      fullRecord: true,
      missingDays: 112,
      gaps: [{ from: "1860-12-15", to: "1860-12-28" }],
      record: { date: "2017-12-21", value: 22 },
      since: { date: "2017-12-24", value: 21.7 },
      leaders: [
        { date: "2017-12-21", value: 22, rank: 1 },
        { date: "2016-12-31", value: 21.9, rank: 2 },
        { date: "2000-12-25", value: 21.7, rank: 3 },
        { date: "2026-12-18", value: 21.6, rank: 4 },
      ],
    },
    ...overrides,
  };
}

describe("ordinal", () => {
  it("writes first through ninth as words and 10+ as numerals", () => {
    expect(ordinal(1)).toBe("first");
    expect(ordinal(4)).toBe("fourth");
    expect(ordinal(9)).toBe("ninth");
    expect(ordinal(10)).toBe("10th");
    expect(ordinal(11)).toBe("11th");
    expect(ordinal(12)).toBe("12th");
    expect(ordinal(13)).toBe("13th");
    expect(ordinal(21)).toBe("21st");
    expect(ordinal(22)).toBe("22nd");
    expect(ordinal(23)).toBe("23rd");
    expect(ordinal(1004)).toBe("1,004th");
  });
});

describe("shortDate", () => {
  it("uses a non-breaking space between day and month", () => {
    expect(shortDate("2017-12-21")).toBe("21\u00a0Dec 2017");
    expect(shortDate("2026-01-05")).toBe("5\u00a0Jan 2026");
  });
});

describe("whyView", () => {
  it("formats a ranked period fact with its leader highlighted", () => {
    const view = whyView(makeFact());
    expect(view.valueLabel).toBe("21.6\u00a0°C");
    expect(view.forecastLabel).toBeNull();
    expect(view.observedLabel).toBeNull();
    expect(view.rankLabel).toBe("Equal fourth of 5,083");
    expect(view.tiesLabel).toBe("1 earlier tie");
    expect(view.record).toEqual({
      valueLabel: "22.0\u00a0°C",
      dateLabel: "Thursday 21\u00a0December 2017",
      gapLabel: "0.4\u00a0°C short of record",
    });
    expect(view.since).toEqual({
      valueLabel: "21.7\u00a0°C",
      dateLabel: "Sunday 24\u00a0December 2017",
    });
    expect(view.coverageLabel).toBe(
      "Records since 1859 · 112 missing days · 1 gap",
    );
    expect(view.chart.extraBar).toBeNull();
    expect(view.chart.bars.find((b) => b.isCurrent)?.date).toBe("2026-12-18");
    expect(view.chart.note).toBe("");
  });

  it("includes observedAt on a partial running fact", () => {
    const view = whyView(
      makeFact({
        date: "2026-12-21",
        from: "2026-12-21",
        period: { kind: "day" },
        measure: "maxTemp",
        status: "partial",
        // 03:30 UTC is 2:30 pm AEDT
        observedAt: "2026-12-21T03:30:00Z",
        why: {
          ...makeFact().why,
          value: 31.2,
          ties: 0,
        },
      }),
    );
    expect(view.observedLabel).toBe("31.2\u00a0°C by 2:30\u00a0pm");
    expect(view.tiesLabel).toBeNull();
  });

  it("formats a conditional rain fact outside the top 10 with forecast scale", () => {
    const view = whyView(
      makeFact({
        date: "2026-12-24",
        from: "2026-12-24",
        period: { kind: "day" },
        measure: "rain",
        status: "conditional",
        why: {
          value: 15,
          forecast: 1,
          forecastUpper: 6,
          rank: 255,
          ties: 3,
          compared: 5232,
          recordStart: "1858-07-01",
          fullRecord: true,
          missingDays: 0,
          gaps: [],
          record: { date: "1970-12-09", value: 126 },
          since: { date: "2024-12-02", value: 23.8 },
          leaders: [
            { date: "1970-12-09", value: 126, rank: 1 },
            { date: "1910-12-13", value: 120.7, rank: 2 },
          ],
        },
      }),
    );
    expect(view.valueLabel).toBe("15\u00a0mm");
    expect(view.forecastLabel).toBe("1\u20136\u00a0mm");
    expect(view.rankLabel).toBe("Would be equal 255th of 5,232");
    expect(view.tiesLabel).toBe("3 earlier ties");
    expect(view.coverageLabel).toBe("Records since 1858");
    expect(view.chart.bars[0]?.valueLabel).toBe("126.0\u00a0mm");
    expect(view.chart.extraBar).toEqual({
      rank: 255,
      label: "24\u00a0Dec 2026",
      value: 15,
      valueLabel: "15.0\u00a0mm",
      forecastValue: 1,
      forecastLabel: "1\u20136\u00a0mm",
    });
    expect(view.chart.note).toBe("");
  });

  it("highlights a conditional rain fact inside the top 10 without duplicating it", () => {
    const view = whyView(
      makeFact({
        date: "2026-12-26",
        from: "2026-12-24",
        period: { kind: "rolling", days: 3 },
        measure: "rain",
        comparison: "month",
        status: "conditional",
        why: {
          value: 35.1,
          forecast: 3,
          forecastUpper: 41,
          rank: 7,
          ties: 0,
          compared: 450,
          recordStart: "2011-08-01",
          fullRecord: true,
          missingDays: 0,
          gaps: [],
          record: { date: "2020-12-21", value: 84.4 },
          since: { date: "2018-12-16", value: 42 },
          leaders: [
            { date: "2020-12-21", value: 84.4, rank: 1 },
            { date: "2026-12-26", value: 35.1, rank: 7 },
            { date: "2019-12-03", value: 31.2, rank: 8 },
          ],
        },
      }),
    );
    expect(view.chart.extraBar).toBeNull();
    expect(view.chart.bars[1]).toEqual({
      date: "2026-12-26",
      dateLabel: "26\u00a0Dec 2026",
      rank: 7,
      value: 35.1,
      valueLabel: "35.1\u00a0mm",
      isCurrent: true,
      isTarget: true,
      forecastValue: 3,
      forecastLabel: "3\u201341\u00a0mm",
    });
    expect(view.chart.bars[0]?.isTarget).toBeUndefined();
  });

  it("includes an in-list conditional target's forecast value in the chart scale", () => {
    const view = whyView(
      makeFact({
        date: "2026-12-25",
        period: { kind: "day" },
        measure: "maxTemp",
        direction: "lowest",
        comparison: "season",
        status: "conditional",
        why: {
          value: 18.5,
          forecast: 20,
          rank: 1,
          ties: 0,
          compared: 1380,
          recordStart: "2011-08-01",
          fullRecord: true,
          missingDays: 0,
          gaps: [],
          record: { date: "2026-12-25", value: 18.5 },
          since: null,
          leaders: [
            { date: "2026-12-25", value: 18.5, rank: 1 },
            { date: "2016-12-12", value: 18.9, rank: 2 },
            { date: "2019-12-03", value: 19.2, rank: 3 },
          ],
        },
      }),
    );
    expect(view.chart.extraBar).toBeNull();
    expect(view.chart.max).toBeGreaterThan(20);
    expect(
      barPercent(
        view.chart.bars[0]?.forecastValue ?? 0,
        view.chart.min,
        view.chart.max,
      ),
    ).toBeLessThan(100);
    expect(
      barPercent(
        view.chart.bars[0]?.value ?? 0,
        view.chart.min,
        view.chart.max,
      ),
    ).toBeLessThan(
      barPercent(
        view.chart.bars[0]?.forecastValue ?? 0,
        view.chart.min,
        view.chart.max,
      ),
    );
  });

  it("labels past-year-only comparisons clearly", () => {
    const view = whyView(
      makeFact({
        why: {
          ...makeFact().why,
          pastYear: true,
        },
      }),
    );
    expect(view.mode).toBe("pastYear");
    expect(view.rankTitle).toBe("Past-year rank");
    expect(view.recordTitle).toBe("Past-year highest");
    expect(view.sinceTitle).toBe("Last as hot");
    expect(view.coverageLabel).toBeNull();
    expect(view.chart.title).toBe("Highest values in the past year");
  });

  it("uses pastYearContext for short-term since facts on long-term series", () => {
    const view = whyView(
      makeFact({
        lead: "since",
        comparison: "all",
        period: { kind: "day" },
        measure: "maxTemp",
        direction: "lowest",
        date: "2026-12-19",
        from: "2026-12-19",
        why: {
          ...makeFact().why,
          value: 23.3,
          rank: 37664,
          compared: 60992,
          record: { date: "1868-07-19", value: 7.7 },
          since: { date: "2026-11-25", value: 21.8 },
          pastYearContext: {
            rank: 210,
            ties: 2,
            compared: 365,
            record: { date: "2026-07-15", value: 14.2 },
            leaders: [
              { date: "2026-07-15", value: 14.2, rank: 1 },
              { date: "2026-07-16", value: 14.8, rank: 2 },
            ],
          },
        },
      }),
    );
    expect(view.mode).toBe("pastYear");
    expect(view.rankTitle).toBe("Past-year rank");
    expect(view.rankLabel).toBe("Equal 210th");
    expect(view.tiesLabel).toBe("2 earlier ties");
    expect(view.recordTitle).toBe("Past-year lowest");
    expect(view.record).toEqual({
      valueLabel: "14.2\u00a0°C",
      dateLabel: "Wednesday 15\u00a0July 2026",
      gapLabel: "9.1\u00a0°C warmer than lowest",
    });
    expect(view.sinceTitle).toBe("Last as cold");
    expect(view.coverageLabel).toBeNull();
    expect(view.chart.title).toBe("Lowest values in the past year");
    expect(view.chart.bars).toHaveLength(2);
  });

  it("preserves minus signs on negative temperatures", () => {
    const view = whyView(
      makeFact({
        measure: "minTemp",
        direction: "lowest",
        period: { kind: "day" },
        date: "2026-12-21",
        from: "2026-12-21",
        why: {
          ...makeFact().why,
          value: 17.9,
          record: { date: "1943-07-23", value: -0.1 },
          since: { date: "2026-12-10", value: 16.5 },
          leaders: [
            { date: "1943-07-23", value: -0.1, rank: 1 },
            { date: "1943-07-22", value: 0, rank: 2 },
          ],
        },
      }),
    );
    expect(view.record?.valueLabel).toBe("\u22120.1\u00a0°C");
    expect(view.record?.gapLabel).toBe("18.0\u00a0°C above record");
    expect(view.chart.bars[0]?.valueLabel).toBe("\u22120.1\u00a0°C");
    expect(view.chart.bars[1]?.valueLabel).toBe("0.0\u00a0°C");
  });

  it("shows just the year for calendar periods and names to-date cutoffs", () => {
    const view = whyView(
      makeFact({
        period: { kind: "year", toDate: true },
        date: "2026-12-20",
        from: "2026-01-01",
        why: {
          ...makeFact().why,
          leaders: [
            { date: "2026-12-20", value: 21.6, rank: 1 },
            { date: "2019-12-20", value: 21.2, rank: 2 },
          ],
        },
      }),
    );
    expect(view.chart.title).toBe("Years to 20\u00a0Dec");
    expect(view.chart.bars.map((b) => b.dateLabel)).toEqual(["2026", "2019"]);

    const summerView = whyView(
      makeFact({
        period: { kind: "season", toDate: false },
        date: "2026-02-28",
        from: "2025-12-01",
        why: {
          ...makeFact().why,
          leaders: [
            { date: "2026-02-28", value: 21.6, rank: 1 },
            { date: "2019-02-28", value: 21.2, rank: 2 },
          ],
        },
      }),
    );
    expect(summerView.chart.bars.map((b) => b.dateLabel)).toEqual([
      "2025\u201326",
      "2018\u201319",
    ]);
  });
});

describe("barPercent", () => {
  it("clamps bar widths cleanly", () => {
    expect(barPercent(5, 0, 10)).toBe(50);
    expect(barPercent(0, 0, 10)).toBe(4);
    expect(barPercent(15, 0, 10)).toBe(100);
    expect(barPercent(5, 5, 5)).toBe(100);
  });
});

describe("daylightWhyView", () => {
  it("builds a 7-day surrounding table highlighting the turning point", () => {
    const fact: DaylightFact = {
      kind: "daylight",
      date: "2026-12-22",
      event: "longestDay",
      scope: "year",
      sunrise: "2026-12-21T18:41:00.000Z",
      sunset: "2026-12-22T09:06:00.000Z",
      score: 4.11,
      text: "the longest day of the year",
    };
    const view = daylightWhyView(fact, {
      latitude: -33.86,
      longitude: 151.21,
    });
    expect(view.title).toBe("Daylight over the week");
    expect(view.rows).toHaveLength(7);
    const current = view.rows.find((r) => r.isCurrent);
    expect(current?.date).toBe("2026-12-22");
    expect(current?.valueLabel).toMatch(/^14\u00a0h 24\u00a0m \d+\u00a0s$/);
    expect(view.rows[0]?.value).toBeLessThan(current?.value ?? 0);
    expect(view.rows[6]?.value).toBeLessThan(current?.value ?? 0);
    expect(view.daylightLabel).toBe("14 hours 25 minutes");
  });

  it("rounds daylightLabel from unrounded sun times rather than rounded endpoints", () => {
    const fact: DaylightFact = {
      kind: "daylight",
      date: "2026-12-22",
      event: "longestDay",
      scope: "year",
      sunrise: "2026-12-21T18:42:00.000Z",
      sunset: "2026-12-22T09:06:00.000Z",
      score: 4.11,
      text: "the longest day of the year",
    };
    const view = daylightWhyView(fact, {
      latitude: -33.8338,
      longitude: 151.0718,
    });
    const current = view.rows.find((r) => r.isCurrent);
    expect(current?.valueLabel).toBe("14\u00a0h 24\u00a0m 36\u00a0s");
    expect(view.daylightLabel).toBe("14 hours 25 minutes");
  });

  it("shows rounded-to-the-second times and smooth bar values for sunrise facts", () => {
    const fact: DaylightFact = {
      kind: "daylight",
      date: "2026-12-06",
      event: "earliestSunrise",
      scope: "season",
      sunrise: "2026-12-05T18:38:00.000Z",
      sunset: "2026-12-06T08:55:00.000Z",
      score: 3.1,
      text: "the earliest sunrise of summer",
    };
    const view = daylightWhyView(fact, {
      latitude: -33.8338,
      longitude: 151.0718,
    });
    const current = view.rows.find((r) => r.isCurrent);
    expect(view.title).toBe("Sunrise over the week");
    expect(view.sunriseLabel).toBe("5:38\u00a0am");
    expect(current?.valueLabel).toBe("5:37:39\u00a0am");
    expect(view.rows[0]?.value).toBeGreaterThan(current?.value ?? 0);
    expect(view.rows[6]?.value).toBeGreaterThan(current?.value ?? 0);
  });

  it("shows rounded-to-the-second times and smooth bar values for sunset facts", () => {
    const fact: DaylightFact = {
      kind: "daylight",
      date: "2026-01-07",
      event: "latestSunset",
      scope: "year",
      sunrise: "2026-01-06T18:52:00.000Z",
      sunset: "2026-01-07T09:10:00.000Z",
      score: 3.5,
      text: "the latest sunset of the year",
    };
    const view = daylightWhyView(fact, {
      latitude: -33.8607,
      longitude: 151.205,
    });
    const current = view.rows.find((r) => r.isCurrent);
    expect(view.title).toBe("Sunset over the week");
    expect(view.sunsetLabel).toBe("8:10\u00a0pm");
    expect(current?.valueLabel).toBe("8:09:59\u00a0pm");
    expect(view.rows[0]?.value).toBeLessThan(current?.value ?? 0);
    expect(view.rows[6]?.value).toBeLessThan(current?.value ?? 0);
  });
});
