import { describe, expect, test } from "vitest";
import { generateCandidates } from "../src/pipeline/candidates.ts";
import { generateDailyFacts } from "../src/pipeline/daily-facts.ts";
import { addDays, daysBetween } from "../src/pipeline/dates.ts";
import { readSavedSeries } from "../src/pipeline/saved-series.ts";
import {
  type SelectionRequest,
  selectFacts,
} from "../src/pipeline/selection.ts";
import type { ForecastDay } from "../src/pipeline/forecast.ts";
import {
  averageSeries,
  changeSeries,
  pastYearSeries,
  rainDaySeries,
  rangeSeries,
  type Series,
} from "../src/pipeline/series.ts";
import type {
  Fact,
  FactMeasure,
  PageFacts,
  RecordFact,
} from "../src/shared/facts.ts";
import {
  type Location,
  locations,
  stationOffsets,
} from "../src/shared/locations.ts";

const latest = "2026-11-06";

type Sections = Omit<PageFacts, "date">;

/** The facts chosen without any daylight, so every one is a record fact. */
function selectRecords(request: SelectionRequest): {
  [Section in keyof Sections]: RecordFact[];
} & Pick<PageFacts, "date"> {
  const selected = selectFacts(request);
  const records = (facts: readonly Fact[]) =>
    facts.map((fact) => {
      if (fact.kind !== "record") throw new Error("Unexpected daylight fact");
      return fact;
    });
  return {
    date: selected.date,
    today: records(selected.today),
    pastWeek: records(selected.pastWeek),
    pastMonth: records(selected.pastMonth),
    thisYear: records(selected.thisYear),
    comingWeek: records(selected.comingWeek),
  };
}

/** Every day from `from` to `latest` at `baseline`, except the days given. */
function series<Measure extends FactMeasure>(
  measure: Measure,
  baseline: (date: string) => number,
  values: Readonly<Record<string, number>>,
  from = "2016-01-01",
  to = latest,
): Series<Measure> {
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, index) => {
    const date = addDays(from, index);
    return {
      date,
      value: values[date] ?? baseline(date),
      status: "confirmed" as const,
    };
  });
  return { measure, days, fullRecord: true };
}

const maxTemps = {
  "2026-10-17": 24,
  "2026-11-03": 25,
  "2026-11-04": 26,
  "2026-11-06": 30,
};
// A wet 15th of every month keeps small falls far from the top ranks.
const rain = series("rain", (date) => (date.endsWith("-15") ? 100 : 0), {
  "2026-10-27": 5,
  "2026-11-03": 4,
  "2026-11-04": 150,
  "2026-11-06": 200,
});
const allSeries = [series("maxTemp", () => 20, maxTemps), rain];
const facts = generateDailyFacts({
  locationId: "test",
  series: allSeries,
  windowEnd: latest,
});
const selected = selectRecords({ date: latest, facts, series: allSeries });

const summary = (facts: readonly RecordFact[]) =>
  facts.map(({ date, measure, text }) => ({ date, measure, text }));

function selectAll(allSeries: readonly Series[]) {
  return selectRecords({
    date: latest,
    facts: generateCandidates({
      locationId: "test",
      series: allSeries,
      windowEnd: latest,
    }),
    series: allSeries,
  });
}

const wetFifteenth = (date: string) => (date.endsWith("-15") ? 100 : 0);

describe("selectFacts for calendar periods", () => {
  const october = (value: number) =>
    Object.fromEntries(
      Array.from({ length: 31 }, (_, index) => [
        `2026-10-${String(index + 1).padStart(2, "0")}`,
        value,
      ]),
    );
  const monthFacts = (allSeries: readonly Series[]) =>
    selectAll(allSeries).thisYear.filter(
      ({ period }) => period.kind === "month" && !period.toDate,
    );

  test("shows a month's mean maximum, minimum and temperature together", () => {
    const max = series("maxTemp", () => 20, october(30));
    const min = series("minTemp", () => 10, october(20));

    expect(
      monthFacts([max, min, averageSeries("meanTemp", max, min)])
        .map(({ measure }) => measure)
        .toSorted(),
    ).toEqual(["maxTemp", "meanTemp", "minTemp"]);
  });

  test("keeps calendar periods out of Past month", () => {
    const { pastMonth, thisYear } = selectAll([
      series("rain", wetFifteenth, october(5)),
    ]);

    expect(pastMonth.filter(({ period }) => period.kind !== "day")).toEqual([]);
    expect(thisYear.length).toBeGreaterThan(0);
  });

  test("shows each month and season of the year, newest first", () => {
    const { thisYear } = selectAll([
      series("rain", wetFifteenth, { "2026-04-10": 400 }),
      series("maxTemp", () => 20, october(30)),
    ]);

    expect(
      thisYear.map(({ from, date, measure, period }) => ({
        from,
        date,
        measure,
        kind: period.kind,
      })),
    ).toEqual([
      {
        from: "2026-10-01",
        date: "2026-10-31",
        measure: "maxTemp",
        kind: "month",
      },
      {
        from: "2026-04-01",
        date: "2026-04-30",
        measure: "rain",
        kind: "month",
      },
    ]);
  });

  test("lets a month stand for the season that ends with it, but not the months before", () => {
    const { thisYear } = selectAll([
      series(
        "rain",
        wetFifteenth,
        { "2026-06-10": 700, "2026-08-10": 500 },
        "2000-01-01",
      ),
    ]);

    expect(
      thisYear
        .filter(({ period }) => period.kind !== "year")
        .map(({ from, date, period }) => ({ from, date, kind: period.kind })),
    ).toEqual([
      { from: "2026-08-01", date: "2026-08-31", kind: "month" },
      { from: "2026-06-01", date: "2026-06-30", kind: "month" },
    ]);
  });

  describe("so far", () => {
    const tenth = "2026-11-10";
    const selectTo = (allSeries: readonly Series[]) =>
      selectRecords({
        date: tenth,
        facts: generateCandidates({
          locationId: "test",
          series: allSeries,
          windowEnd: tenth,
        }),
        series: allSeries,
      });
    const hot = (to: string) =>
      series(
        "maxTemp",
        (date) => (date >= "2026-01-01" ? 30 : 20),
        {},
        "2000-01-01",
        to,
      );
    const soFar = (facts: readonly RecordFact[]) =>
      facts
        .filter(({ period }) => "toDate" in period && period.toDate)
        .map(({ period }) => period.kind);

    test("keeps the month so far in Past month, and the season and year so far in Past year", () => {
      const { pastMonth, thisYear } = selectTo([hot(tenth)]);

      expect(soFar(pastMonth)).toEqual(["month"]);
      expect(soFar(thisYear).toSorted()).toEqual(["season", "year"]);
    });

    test("starts Past year with the year so far, ahead of periods that end later", () => {
      const rain = series(
        "rain",
        (date) => (date >= "2026-09-01" ? 5 : 1),
        {},
        "2000-01-01",
        tenth,
      );
      const { thisYear } = selectTo([hot("2026-11-08"), rain]);

      expect(thisYear.slice(0, 2).map(({ period }) => period.kind)).toEqual([
        "year",
        "year",
      ]);
      expect(
        thisYear.some(
          ({ period, date }) => period.kind === "season" && date === tenth,
        ),
      ).toBe(true);
    });
  });

  test("shows only the strongest of a month's rain total and rain days", () => {
    const wet = series("rain", () => 0, october(5));

    expect(
      monthFacts([wet, rainDaySeries(wet)]).map(({ measure }) => measure),
    ).toHaveLength(1);
  });
});

describe("selectFacts", () => {
  test("puts the page's day's strongest facts in Today", () => {
    expect(selected.date).toBe(latest);
    expect(summary(selected.today)).toEqual([
      {
        date: "2026-11-06",
        measure: "maxTemp",
        text: "the hottest day since records began in 2016",
      },
      {
        date: "2026-11-06",
        measure: "rain",
        text: "the wettest since records began in 2016",
      },
    ]);
  });

  test("leaves out the facts that a later day beat", () => {
    const amongAllDays = [...selected.pastWeek, ...selected.pastMonth].filter(
      ({ comparison }) => comparison === "all",
    );

    expect(amongAllDays).toEqual([]);
  });

  test("keeps a section to its 10 highest-scoring facts, in display order", () => {
    const days = Array.from({ length: 8 }, (_, index) => ({
      date: addDays(latest, -20 + index),
      decline: index,
    }));
    const descending = (
      measure: "maxTemp" | "minTemp",
      top: number,
      baseline: number,
    ) =>
      series(
        measure,
        () => baseline,
        Object.fromEntries(
          days.map(({ date, decline }) => [date, top - decline]),
        ),
      );
    const hot = descending("maxTemp", 40, 20);
    const warm = descending("minTemp", 30, 10);
    const { pastMonth } = selectRecords({
      date: latest,
      facts: generateDailyFacts({
        locationId: "test",
        series: [hot, warm],
        windowEnd: latest,
      }),
      series: [hot, warm],
    });

    expect(pastMonth).toHaveLength(10);
    // The five highest-ranked days for each measure win, and stay newest first.
    expect(pastMonth.map(({ date }) => date)).toEqual(
      pastMonth.map(({ date }) => date).toSorted((a, b) => b.localeCompare(a)),
    );
    expect(pastMonth.filter(({ date }) => date === days[0]?.date)).toHaveLength(
      2,
    );
    expect(pastMonth.filter(({ date }) => date === days[7]?.date)).toHaveLength(
      0,
    );
  });

  test("keeps the strongest comparison of a day's fact about a measure and direction", () => {
    const [hottest] = selected.today;

    expect(hottest).toMatchObject({
      measure: "maxTemp",
      direction: "highest",
      comparison: "all",
      status: "confirmed",
      lead: "rank",
    });
    expect(hottest?.score).toBeCloseTo(Math.log(3963), 1);
  });

  test("explains a fact with its value, the previous record and the leaders", () => {
    const why = selected.today[0]?.why;

    expect(why).toMatchObject({
      value: 30,
      rank: 1,
      ties: 0,
      compared: 3963,
      recordStart: "2016-01-01",
      fullRecord: true,
      missingDays: 0,
      gaps: [],
      record: { date: "2026-11-04", value: 26 },
      since: null,
    });
    expect(why?.leaders).toEqual([
      { date: "2026-11-06", value: 30, rank: 1 },
      { date: "2026-11-04", value: 26, rank: 2 },
      { date: "2026-11-03", value: 25, rank: 3 },
      { date: "2026-10-17", value: 24, rank: 4 },
      ...["01", "02", "03", "04", "05", "06"].map((day) => ({
        date: `2016-01-${day}`,
        value: 20,
        rank: 5,
      })),
    ]);
  });

  test("keeps a day's facts about related measures", () => {
    const hotAfternoon = [
      series("maxTemp", () => 20, { [latest]: 35 }),
      series("temp3pm", () => 20, { [latest]: 34 }),
    ];

    const { today } = selectAll(hotAfternoon);

    expect(today.map(({ measure }) => measure)).toEqual(["maxTemp", "temp3pm"]);
  });

  test("keeps the day's changes in maximum and minimum temperature alike", () => {
    const max = series("maxTemp", () => 25, {
      "2026-11-05": 35,
      "2026-11-06": 15,
    });
    const min = series("minTemp", () => 15, {
      "2026-11-05": 18,
      "2026-11-06": 8,
    });
    const coldChange = [max, changeSeries(max), changeSeries(min)];

    const { today } = selectRecords({
      date: latest,
      facts: generateDailyFacts({
        locationId: "test",
        series: coldChange,
        windowEnd: latest,
      }),
      series: coldChange,
    });

    expect(
      today
        .filter(({ date }) => date === latest)
        .map(({ measure, text }) => ({ measure, text })),
    ).toEqual([
      {
        measure: "maxTemp",
        text: "the coldest day since records began in 2016",
      },
      {
        measure: "maxTempChange",
        text: "the biggest day-to-day drop in maximum temperature since records began in 2016",
      },
      {
        measure: "minTempChange",
        text: "the biggest day-to-day drop in minimum temperature since records began in 2016",
      },
    ]);
  });

  test("moves yesterday's maximum to Past week once the night after it is in", () => {
    const yesterday = addDays(latest, -1);
    const hotDay = [
      series("maxTemp", () => 20, { [yesterday]: 35 }),
      series("minTemp", () => 10, { [yesterday]: 25 }),
    ];

    const { today, pastWeek } = selectAll(hotDay);

    expect(today.filter(({ date }) => date === yesterday)).toEqual([]);
    expect(pastWeek.map(({ date, measure }) => ({ date, measure }))).toEqual(
      expect.arrayContaining([
        { date: yesterday, measure: "maxTemp" },
        { date: yesterday, measure: "minTemp" },
      ]),
    );
  });

  test("keeps all of an earlier day's facts in Past week, not just two", () => {
    const day = addDays(latest, -2);
    const bigDay = [
      series("maxTemp", () => 20, { [day]: 35 }),
      series("minTemp", () => 10, { [day]: 25 }),
      series("rain", () => 0, { [day]: 300 }),
    ];

    const { pastWeek } = selectAll(bigDay);

    expect(
      pastWeek.filter(({ date }) => date === day).map(({ measure }) => measure),
    ).toHaveLength(3);
  });

  test("puts Past week newest first, a day before the night that ended on its morning", () => {
    const earlier = addDays(latest, -5);
    const later = addDays(latest, -2);
    const { pastWeek } = selectAll([
      series("maxTemp", () => 20, { "2026-06-01": 36, [later]: 35 }),
      series("minTemp", () => 10, { [earlier]: 20, [later]: 0 }),
      series("rain", wetFifteenth, { [earlier]: 60 }),
    ]);

    expect(pastWeek.map(({ date, measure }) => ({ date, measure }))).toEqual([
      { date: later, measure: "maxTemp" },
      { date: later, measure: "minTemp" },
      { date: earlier, measure: "minTemp" },
      { date: earlier, measure: "rain" },
    ]);
    expect(pastWeek[0]?.score).toBeLessThan(pastWeek[1]?.score ?? 0);
    expect(pastWeek[2]?.score).toBeGreaterThan(pastWeek[3]?.score ?? 0);
  });

  test("puts the 9 am reading between a day and the night that ended with it, however strong the night", () => {
    const day = addDays(latest, -2);
    const { pastWeek } = selectAll([
      series("maxTemp", () => 20, { [day]: 35 }),
      series("minTemp", () => 10, { [day]: 25 }),
      series("temp9am", () => 15, { [day]: 30 }, "2024-01-01"),
    ]);

    expect(pastWeek.map(({ date, measure }) => ({ date, measure }))).toEqual([
      { date: day, measure: "maxTemp" },
      { date: day, measure: "temp9am" },
      { date: day, measure: "minTemp" },
    ]);
    expect(pastWeek[1]?.score).toBeLessThan(pastWeek[2]?.score ?? 0);
  });

  test("leaves wind, sunshine and humidity out of Today, and shows them from the next day", () => {
    const quietDay = [
      series("wind", () => 10, { [latest]: 50 }),
      series("solar", () => 20, { [latest]: 1 }),
      series("minRelHum", () => 50, { [latest]: 95 }),
    ];

    expect(selectAll(quietDay).today).toEqual([]);
    expect(selectAll(quietDay).pastWeek).toEqual([]);

    const nextDay = selectRecords({
      date: addDays(latest, 1),
      facts: generateCandidates({
        locationId: "test",
        series: quietDay,
        windowEnd: addDays(latest, 1),
      }),
      series: quietDay,
    });

    expect(nextDay.today).toEqual([]);
    expect(nextDay.pastWeek.map(({ measure }) => measure).toSorted()).toEqual([
      "minRelHum",
      "solar",
      "wind",
    ]);
  });

  test("puts the day's gust so far in Today", () => {
    const gusts = series("gust", () => 20, {});
    const beforeToday = {
      ...gusts,
      days: gusts.days.filter(({ date }) => date < latest),
    };

    const { today } = selectRecords({
      date: latest,
      facts: generateCandidates({
        locationId: "test",
        series: [beforeToday],
        windowEnd: latest,
        running: [
          {
            measure: "gust",
            date: latest,
            value: 90,
            observedAt: `${latest}T05:00:00Z`,
          },
        ],
      }),
      series: [beforeToday],
    });

    expect(
      today.map(({ measure, status, text }) => ({ measure, status, text })),
    ).toEqual([
      {
        measure: "gust",
        status: "partial",
        text: "the gustiest day since records began in 2016",
      },
    ]);
  });

  test("shows a day in Past month that scores 4 to 5", () => {
    const day = addDays(latest, -10);
    const { pastMonth } = selectAll([
      series("maxTemp", () => 20, {
        "2026-10-01": 31,
        "2026-10-02": 31,
        "2026-10-03": 31,
        "2026-10-04": 31,
        [day]: 30,
      }),
    ]);

    const onTheDay = pastMonth.filter(({ date }) => date === day);
    expect(onTheDay).toMatchObject([
      { text: "the fifth hottest day since records began in 2016" },
    ]);
    expect(onTheDay[0]?.score).toBeGreaterThan(4);
    expect(onTheDay[0]?.score).toBeLessThan(5);
  });

  test("turns the page over at midnight, keeping the day's maximum in Today", () => {
    const tomorrow = selectRecords({
      date: addDays(latest, 1),
      facts,
      series: allSeries,
    });

    expect(tomorrow.date).toBe("2026-11-07");
    expect(summary(tomorrow.today)).toEqual([
      {
        date: latest,
        measure: "maxTemp",
        text: "the hottest day since records began in 2016",
      },
    ]);
    expect(summary(tomorrow.pastWeek)).toContainEqual({
      date: latest,
      measure: "rain",
      text: "the wettest since records began in 2016",
    });
    expect(
      tomorrow.pastWeek
        .filter(({ date }) => date === latest)
        .map(({ measure }) => measure),
    ).not.toContain("maxTemp");
  });

  test("lets a spell of rain stand for the weaker days and spells inside it", () => {
    const { pastWeek } = selectAll([
      series("maxTemp", () => 20, { "2026-11-06": 30 }),
      series("rain", wetFifteenth, {
        "2026-11-01": 30,
        "2026-11-02": 60,
        "2026-11-03": 80,
        "2026-11-04": 150,
      }),
    ]);

    expect(
      pastWeek
        .filter(({ measure }) => measure === "rain")
        .map(({ from, date, period, text }) => ({ from, date, period, text })),
    ).toEqual([
      {
        from: "2026-11-04",
        date: "2026-11-04",
        period: { kind: "day" },
        text: "the wettest since records began in 2016",
      },
      {
        from: "2026-11-02",
        date: "2026-11-04",
        period: { kind: "rolling", days: 3 },
        text: "the wettest 3-day stretch since records began in 2016",
      },
    ]);
  });

  test("puts the months, seasons and years so far in Past year, not among Past month's days", () => {
    const { pastMonth, thisYear } = selectAll([
      series("maxTemp", () => 20, { "2026-11-06": 30 }, "2010-01-01"),
      series(
        "rain",
        (date) => wetFifteenth(date) || (date.startsWith("2026-10") ? 5 : 1),
        { "2026-10-10": 300 },
        "2010-01-01",
      ),
    ]);

    expect(
      pastMonth.map(({ from, date, text }) => ({ from, date, text })),
    ).toEqual([
      {
        from: "2026-10-10",
        date: "2026-10-10",
        text: "the wettest since records began in 2010",
      },
    ]);
    expect(
      thisYear.map(({ from, date, text }) => ({ from, date, text })),
    ).toEqual([
      {
        from: "2026-01-01",
        date: "2026-11-06",
        text: "so far the wettest year since records began in 2010",
      },
      {
        from: "2026-09-01",
        date: "2026-11-06",
        text: "the wettest since records began in 2010",
      },
      {
        from: "2026-09-01",
        date: "2026-11-06",
        text: "the hottest since records began in 2010",
      },
      {
        from: "2026-10-01",
        date: "2026-10-31",
        text: "the wettest month since records began in 2010",
      },
    ]);
  });

  describe("over a short record", () => {
    // The hot start to 2026 is also a run of hot months, so look only at the year so far.
    const yearFacts = (facts: readonly RecordFact[]) =>
      facts.filter(({ period }) => period.kind === "year");

    const hotStart = (
      hotYear: string,
      otherHotYear?: string,
      from = "2010-01-01",
    ) =>
      series(
        "maxTemp",
        (date) => {
          const isHotStart = (year: string) =>
            date >= `${year}-01-01` && date <= `${year}-02-28`;
          if (isHotStart(hotYear)) return 30;
          return otherHotYear !== undefined && isHotStart(otherHotYear)
            ? 31
            : 20;
        },
        {},
        from,
      );

    test("shows an all-time record however little it scores", () => {
      const thisYear = yearFacts(selectAll([hotStart("2026")]).thisYear);

      expect(thisYear.map(({ text, score }) => ({ text, score }))).toEqual([
        {
          text: "so far the hottest year since records began in 2010",
          score: expect.any(Number) as number,
        },
      ]);
      expect(thisYear[0]?.score).toBeLessThan(3);
    });

    test("leaves out an all-time record among under 12 periods", () => {
      expect(
        yearFacts(
          selectAll([hotStart("2026", undefined, "2016-01-01")]).thisYear,
        ),
      ).toEqual([]);
    });

    test("doesn't count a record in the past year as an all-time one", () => {
      const date = "2027-01-01";
      const days = Array.from({ length: 30 }, (_, index) => ({
        date: addDays(date, index - 29),
        value: index === 29 ? 20 : 60,
        status: "confirmed" as const,
      }));
      const readings: Series = {
        measure: "temp9am",
        days,
        fullRecord: false,
      };
      const today = (allSeries: Series[]) =>
        selectRecords({
          date,
          facts: generateCandidates({
            locationId: "test",
            series: allSeries,
            windowEnd: date,
          }),
          series: allSeries,
        }).today.map(({ text }) => text);

      expect(today([readings])).toEqual([
        "the coldest 9\u00a0am since December 2026",
      ]);
      expect(today([pastYearSeries(readings)])).toEqual([]);
    });

    test("leaves out a lesser rank that scores too little", () => {
      expect(yearFacts(selectAll([hotStart("2026", "2020")]).thisYear)).toEqual(
        [],
      );
    });
  });

  test("has empty sections when there are no facts", () => {
    expect(selectFacts({ date: latest, facts: [], series: [] })).toEqual({
      date: latest,
      today: [],
      pastWeek: [],
      pastMonth: [],
      thisYear: [],
      comingWeek: [],
    });
  });
});

describe("selectFacts with a forecast", () => {
  const forecastDays = (
    maxTemp: number,
    later: Readonly<Record<number, number>> = {},
  ): ForecastDay[] =>
    Array.from({ length: 7 }, (_, index) => ({
      date: addDays(latest, index + 1),
      minTemp: 15,
      maxTemp: index === 1 ? maxTemp : (later[index] ?? 20),
      rainChance: 0,
      rain50: null,
      rain25: null,
      iconCode: null,
      precis: null,
    }));

  function selectWithForecast(
    values: Readonly<Record<string, number>>,
    maxTemp: number,
    date = latest,
    later: Readonly<Record<number, number>> = {},
  ) {
    const allSeries = [
      series(
        "maxTemp",
        (date) => 15 + (Number(date.slice(8)) % 10),
        { ...values, [latest]: 30 },
        "1990-01-01",
      ),
    ];
    const forecast = {
      days: forecastDays(maxTemp, later),
      from: addDays(latest, 1),
    };
    return selectRecords({
      date,
      facts: generateCandidates({
        locationId: "test",
        series: allSeries,
        windowEnd: latest,
        forecast,
      }),
      series: allSeries,
      forecast,
    });
  }

  const nearRecord = selectWithForecast(
    { "2019-01-10": 36.5, "2021-01-10": 35.5 },
    35,
  );

  test("puts the forecast's facts in the coming week, soonest first, and what it would take after them", () => {
    const dates = nearRecord.comingWeek.map(({ date }) => date);

    expect(dates).toEqual(dates.toSorted());
    expect(
      nearRecord.comingWeek
        .filter(({ date }) => date === "2026-11-08")
        .map(({ status, text }) => ({ status, text })),
    ).toEqual([
      {
        status: "forecast",
        text: "the third hottest day since records began in 1990",
      },
      {
        status: "conditional",
        text: "the hottest day since records began in 1990",
      },
    ]);
  });

  test("puts a forecast change beside the day's forecast temperature and includes earlier forecast changes in its leaders", () => {
    const max = series("maxTemp", () => 25, {}, "1990-01-01");
    const allSeries = [max, changeSeries(max)];
    const forecast = {
      days: forecastDays(15, { 0: 35, 2: 38, 3: 18 }),
      from: addDays(latest, 1),
    };
    const { comingWeek } = selectRecords({
      date: latest,
      facts: generateCandidates({
        locationId: "test",
        series: allSeries,
        windowEnd: latest,
        forecast,
      }),
      series: allSeries,
      forecast,
    });

    const onSunday = comingWeek.filter(({ date }) => date === "2026-11-08");
    expect(onSunday.map(({ measure }) => measure)).toEqual([
      "maxTemp",
      "maxTempChange",
    ]);
    const bigDrop = comingWeek.find(
      ({ date, measure }) =>
        date === "2026-11-10" && measure === "maxTempChange",
    );
    expect(bigDrop?.why.leaders.slice(0, 2)).toEqual([
      { date: "2026-11-08", value: -20, rank: 1 },
      { date: "2026-11-10", value: -20, rank: 1 },
    ]);
  });

  test("puts a forecast range beside the day's forecast temperature and includes earlier forecast ranges in its leaders", () => {
    const max = series("maxTemp", () => 20, {}, "1990-01-01");
    const min = series("minTemp", () => 15, {}, "1990-01-01");
    const allSeries = [max, min, rangeSeries(max, min)];
    const forecast = {
      days: forecastDays(38, { 2: 35 }),
      from: addDays(latest, 1),
    };
    const { comingWeek } = selectRecords({
      date: latest,
      facts: generateCandidates({
        locationId: "test",
        series: allSeries,
        windowEnd: latest,
        forecast,
      }),
      series: allSeries,
      forecast,
    });

    const onSunday = comingWeek.filter(
      ({ date, status }) => date === "2026-11-08" && status === "forecast",
    );
    expect(onSunday.map(({ measure }) => measure)).toEqual([
      "maxTemp",
      "range",
    ]);
    const secondBiggest = comingWeek.find(
      ({ date, measure }) => date === "2026-11-09" && measure === "range",
    );
    expect(secondBiggest?.why.leaders.slice(0, 2)).toEqual([
      { date: "2026-11-08", value: 23, rank: 1 },
      { date: "2026-11-09", value: 20, rank: 2 },
    ]);
  });

  test("keeps only the strongest overlapping forecast rain run beside the 7-day total", () => {
    const observedRain = series("rain", () => 0, {
      "2020-02-08": 30,
      "2020-02-09": 30,
      "2020-02-10": 30,
      "2020-02-11": 30,
      "2020-02-12": 30,
    });
    const wetWeekend = Array.from({ length: 7 }, (_, index) => {
      const wet = index >= 4;
      return {
        date: addDays(latest, index + 1),
        minTemp: 15,
        maxTemp: 20,
        rainChance: wet ? 80 : 0,
        rain50: wet ? 25 : null,
        rain25: wet ? 35 : null,
        iconCode: null,
        precis: null,
      };
    });
    const forecast = { days: wetWeekend, from: addDays(latest, 1) };
    const { comingWeek } = selectRecords({
      date: latest,
      facts: generateCandidates({
        locationId: "test",
        series: [observedRain],
        windowEnd: latest,
        forecast,
      }),
      series: [observedRain],
      forecast,
    });

    const rollingForecasts = comingWeek.filter(
      ({ period, status }) =>
        period.kind === "rolling" && status === "forecast",
    );
    expect(
      rollingForecasts.map(({ from, date, period }) => ({
        from,
        date,
        days: period.kind === "rolling" ? period.days : 0,
      })),
    ).toEqual([
      {
        from: addDays(latest, 6),
        date: addDays(latest, 8),
        days: 3,
      },
    ]);
  });

  test("puts a forecast night before the day that follows it", () => {
    const morning = addDays(latest, 2);
    const allSeries = [
      series("maxTemp", () => 20, {}, "1990-01-01"),
      series("minTemp", () => 15, { "2010-01-10": 31 }, "1990-01-01"),
    ];
    const forecast = {
      days: forecastDays(20).map((day) =>
        day.date === morning ? { ...day, minTemp: 30, maxTemp: 40 } : day,
      ),
      from: addDays(latest, 1),
    };
    const { comingWeek } = selectRecords({
      date: latest,
      facts: generateCandidates({
        locationId: "test",
        series: allSeries,
        windowEnd: latest,
        forecast,
      }),
      series: allSeries,
      forecast,
    });

    const forecasts = comingWeek.filter(({ status }) => status === "forecast");
    expect(forecasts.map(({ date, measure }) => ({ date, measure }))).toEqual([
      { date: morning, measure: "minTemp" },
      { date: morning, measure: "maxTemp" },
    ]);
    expect(forecasts[0]?.score).toBeLessThan(forecasts[1]?.score ?? 0);
  });

  test("shows a forecast that clears its bar without anything hypothetical", () => {
    const { comingWeek } = selectWithForecast({}, 40);

    expect(comingWeek.map(({ status }) => status)).toEqual(["forecast"]);
    expect(comingWeek[0]?.score).toBeGreaterThan(2);
  });

  test("keeps a calendar date or day of the week out of the coming week", () => {
    const { comingWeek } = selectWithForecast({}, 20);

    expect(comingWeek).toEqual([]);
  });

  test("puts the forecast for the observation day under way in Today", () => {
    const { today, comingWeek } = selectWithForecast(
      { "2019-01-10": 36.5, "2021-01-10": 35.5 },
      35,
      "2026-11-08",
    );

    expect(
      today.map(({ date, status, text }) => ({ date, status, text })),
    ).toEqual([
      {
        date: "2026-11-08",
        status: "forecast",
        text: "the third hottest day since records began in 1990",
      },
      {
        date: "2026-11-08",
        status: "conditional",
        text: "the hottest day since records began in 1990",
      },
    ]);
    expect(comingWeek.map(({ date }) => date)).not.toContain("2026-11-08");
  });

  test("leaves out the forecast for an observation day that has ended", () => {
    const { today, comingWeek } = selectWithForecast(
      { "2019-01-10": 36.5, "2021-01-10": 35.5 },
      35,
      "2026-11-09",
    );

    expect([...today, ...comingWeek].map(({ date }) => date)).not.toContain(
      "2026-11-08",
    );
  });

  describe("with tonight's low and the rain to 9 am tomorrow", () => {
    const observed = [
      series("minTemp", () => 15, {}),
      series("rain", wetFifteenth, {}),
    ];
    const days = Array.from({ length: 7 }, (_, index) => ({
      date: addDays(latest, index),
      minTemp: index === 1 ? 2 : 15,
      maxTemp: 20,
      rainChance: 90,
      rain50: index === 0 ? 120 : 1,
      rain25: index === 0 ? 150 : 2,
      iconCode: null,
      precis: null,
    }));
    const forecast = { days, from: latest };
    const facts = generateCandidates({
      locationId: "test",
      series: observed,
      windowEnd: latest,
      forecast,
    });
    const tonight = (date: string) =>
      selectRecords({ date, facts, series: observed, forecast });
    const forecasts = (page: ReturnType<typeof tonight>) =>
      summary(page.today.filter(({ status }) => status === "forecast"));

    test("puts them in Today", () => {
      const page = tonight(latest);

      expect(forecasts(page)).toEqual(
        expect.arrayContaining([
          {
            date: "2026-11-07",
            measure: "minTemp",
            text: "the coldest since records began in 2016",
          },
          {
            date: "2026-11-07",
            measure: "rain",
            text: "the wettest since records began in 2016",
          },
        ]),
      );
      expect(page.comingWeek.every(({ date }) => date > "2026-11-07")).toBe(
        true,
      );
    });

    test("keeps the night under way in Today after midnight", () => {
      expect(forecasts(tonight("2026-11-07"))).toContainEqual({
        date: "2026-11-07",
        measure: "minTemp",
        text: "the coldest since records began in 2016",
      });
    });
  });

  test("keeps the coming days' forecasts out of Today", () => {
    expect(summary(nearRecord.today)).toEqual([
      {
        date: latest,
        measure: "maxTemp",
        text: "the third hottest day since records began in 1990",
      },
    ]);
  });

  test("explains a conditional fact with the forecast and the value it needs", () => {
    const why = nearRecord.comingWeek.find(
      ({ status }) => status === "conditional",
    )?.why;

    expect(why).toMatchObject({ value: 36.6, forecast: 35, rank: 1 });
    expect(why?.leaders.slice(0, 3)).toEqual([
      { date: "2026-11-08", value: 36.6, rank: 1 },
      { date: "2019-01-10", value: 36.5, rank: 2 },
      { date: "2021-01-10", value: 35.5, rank: 3 },
    ]);
    expect(
      nearRecord.comingWeek.find(({ date }) => date === "2026-11-08")?.why
        .leaders[2],
    ).toEqual({ date: "2026-11-08", value: 35, rank: 3 });
  });

  test("leaves out what it would take when that is not much rarer than the forecast", () => {
    const { comingWeek } = selectWithForecast(
      { "2000-01-10": 35.5, "2022-01-10": 37.5 },
      35,
    );

    expect(comingWeek.map(({ status }) => status)).not.toContain("conditional");
  });

  test("leaves out what it would take when another day's forecast already gets it", () => {
    const { comingWeek } = selectWithForecast(
      { "2019-01-10": 36.5, "2021-01-10": 35.5 },
      37,
      latest,
      { 3: 35.5 },
    );

    expect(
      comingWeek
        .filter(({ date }) => date === "2026-11-08" || date === "2026-11-10")
        .map(({ date, status, text }) => ({ date, status, text })),
    ).toEqual([
      {
        date: "2026-11-08",
        status: "forecast",
        text: "the hottest day since records began in 1990",
      },
      {
        date: "2026-11-10",
        status: "forecast",
        text: "the equal third hottest day since records began in 1990",
      },
    ]);
  });
});

describe("selectFacts on real data", () => {
  /** Each run adds data that can beat these days, so the snapshots stop at a fixed day. */
  const dataEnd = "2026-11-08";
  const savedSeriesTo = async (location: Location) =>
    (await readSavedSeries(location)).map((series) => ({
      ...series,
      days: series.days.filter(({ date }) => date <= dataEnd),
      ...(series.multiDay && {
        multiDay: series.multiDay.filter(({ date }) => date <= dataEnd),
      }),
    }));

  const sections = (facts: ReturnType<typeof selectRecords>) =>
    Object.fromEntries(
      (["today", "pastWeek", "pastMonth", "thisYear"] as const).map(
        (section) => [
          section,
          facts[section].map(({ from, date, score, measure, text }) =>
            [
              from === date ? date : `${from}..${date}`,
              score.toFixed(2),
              measure,
              text,
            ].join(" "),
          ),
        ],
      ),
    );

  test.each([
    ["sydney-observatory-hill", "2013-01-18"],
    ["sydney-observatory-hill", "1986-08-08"],
    ["sydney-observatory-hill", "2026-10-13"],
    ["sydney-airport", "2026-10-29"],
    ["sydney-olympic-park", "2020-02-12"],
  ])(
    "chooses the facts at %s for the 31 days to %s",
    async (id, windowEnd) => {
      const location = locations.find((l) => l.id === id);
      if (location === undefined) throw new Error(`No location ${id}`);
      const locationSeries = await savedSeriesTo(location);

      const facts = selectRecords({
        date: windowEnd,
        facts: generateCandidates({
          locationId: id,
          series: locationSeries,
          windowEnd,
          offsets: stationOffsets(location),
        }),
        series: locationSeries,
      });

      expect(sections(facts)).toMatchSnapshot();
    },
    30_000,
  );
});
