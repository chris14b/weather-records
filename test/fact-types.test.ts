import { describe, expect, test } from "vitest";
import type {
  DaylightFact,
  Direction,
  FactMeasure,
  RecordFact,
} from "../src/shared/facts.ts";
import {
  emptyMessage,
  factGlyph,
  factType,
  factTypes,
  glyphPaths,
  type FactType,
} from "../src/site/fact-types.ts";

const record = (
  measure: FactMeasure,
  direction: Direction = "highest",
): RecordFact => ({
  kind: "record",
  date: "2026-12-21",
  from: "2026-12-21",
  period: { kind: "day" },
  measure,
  direction,
  comparison: "all",
  status: "confirmed",
  lead: "since",
  score: 3,
  text: "notable",
  why: {
    value: 10,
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
});

const daylight: DaylightFact = {
  kind: "daylight",
  date: "2026-12-22",
  event: "longestDay",
  scope: "year",
  sunrise: "2026-12-21T18:41:00.000Z",
  sunset: "2026-12-22T09:06:00.000Z",
  score: 4.11,
  text: "the longest day of the year",
};

describe("factType and factGlyph", () => {
  test.each([
    ["maxTemp", "highest", "heat"],
    ["minTemp", "highest", "heat"],
    ["meanTemp", "highest", "heat"],
    ["temp9am", "highest", "heat"],
    ["temp3pm", "highest", "heat"],
    ["maxTemp", "lowest", "cold"],
    ["minTemp", "lowest", "cold"],
    ["meanTemp", "lowest", "cold"],
    ["temp9am", "lowest", "cold"],
    ["temp3pm", "lowest", "cold"],
    ["range", "highest", "swing"],
    ["range", "lowest", "swing"],
    ["maxTempChange", "highest", "swing"],
    ["maxTempChange", "lowest", "swing"],
    ["minTempChange", "highest", "swing"],
    ["minTempChange", "lowest", "swing"],
    ["rain", "highest", "rain"],
    ["rain", "lowest", "rain"],
    ["rainDays", "highest", "rain"],
    ["rainDays", "lowest", "rain"],
    ["wind", "highest", "wind"],
    ["wind", "lowest", "wind"],
    ["gust", "highest", "wind"],
    ["solar", "highest", "sun"],
    ["solar", "lowest", "sun"],
    ["maxRelHum", "highest", "humidity"],
    ["minRelHum", "lowest", "humidity"],
    ["relHum9am", "highest", "humidity"],
    ["relHum3pm", "lowest", "humidity"],
    ["meanRelHum", "highest", "humidity"],
  ] as const satisfies readonly (readonly [
    FactMeasure,
    Direction,
    FactType,
  ])[])("classifies %s (%s) as %s", (measure, direction, expected) => {
    const fact = record(measure, direction);
    expect(factType(fact)).toBe(expected);
    expect(factGlyph(fact)).toBe(expected);
  });

  test("groups daylight with sun while keeping its own horizon glyph", () => {
    expect(factType(daylight)).toBe("sun");
    expect(factGlyph(daylight)).toBe("daylight");
  });

  test("defines SVG paths for every glyph", () => {
    for (const { type } of factTypes) {
      expect(glyphPaths[type].length).toBeGreaterThan(0);
    }
    expect(glyphPaths.daylight.length).toBeGreaterThan(0);
  });
});

describe("emptyMessage", () => {
  test("uses the general wording when showing all types", () => {
    expect(emptyMessage("all", "today")).toBe("Nothing notable yet today.");
    expect(emptyMessage("all", "forecast")).toBe(
      "Nothing notable in the forecast.",
    );
    expect(emptyMessage("all", "pastWeek")).toBe(
      "Nothing notable in the past week.",
    );
    expect(emptyMessage("all", "pastMonth")).toBe(
      "Nothing notable in the past month.",
    );
    expect(emptyMessage("all", "pastYear")).toBe(
      "Nothing notable in the past year.",
    );
  });

  test("names the active filter when a section has no matching facts", () => {
    expect(emptyMessage("rain", "today")).toBe("No rain facts today.");
    expect(emptyMessage("swing", "pastWeek")).toBe(
      "No temperature swing facts in the past week.",
    );
    expect(emptyMessage("sun", "forecast")).toBe(
      "No sun or daylight facts in the forecast.",
    );
  });
});
