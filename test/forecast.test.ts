import { describe, expect, test } from "vitest";
import { locations, type Location } from "../src/shared/locations.ts";
import {
  type ForecastDay,
  parseForecast,
  savedForecastMax,
  savedForecastRain,
  withSavedMax,
  withSavedRain,
} from "../src/pipeline/forecast.ts";
import { fixture } from "./live-feeds.ts";

const [observatoryHill, airport] = locations as [Location, Location];

const parse = (xml: string, location = observatoryHill) =>
  parseForecast(Buffer.from(xml), location.forecastArea);

/** The fixture with its first match of `from` in the Sydney area replaced. */
function editSydney(
  from: string,
  to: string,
  xml = fixture("IDN11060.xml"),
): string {
  const area = xml.indexOf('aac="NSW_PT131"');
  return xml.slice(0, area) + xml.slice(area).replace(from, to);
}

describe("parseForecast", () => {
  test("gives each day of an area's forecast", () => {
    const forecast = parse(fixture("IDN11060.xml"), airport);

    expect(forecast.issuedAt).toBe("2026-10-29T22:45:46Z");
    expect(forecast.days).toHaveLength(7);
    expect(forecast.days.slice(0, 2)).toEqual([
      {
        date: "2026-10-30",
        minTemp: null,
        maxTemp: 24,
        rainChance: 0,
        rain50: null,
        rain25: null,
        iconCode: 3,
        precis: "Mostly sunny.",
      },
      {
        date: "2026-10-31",
        minTemp: 17,
        maxTemp: 28,
        rainChance: 80,
        rain50: 0,
        rain25: 8,
        iconCode: 16,
        precis: "Showers. Possible storm.",
      },
    ]);
    expect(forecast.days.at(-1)?.date).toBe("2026-11-05");
  });

  test("reads the rain amount with a 50% chance from the low end of the range", () => {
    const xml = editSydney(
      'precipitation_range">0 to 8 mm',
      'precipitation_range">1 to 15 mm',
    );

    expect(parse(xml).days[1]).toMatchObject({ rain50: 1, rain25: 15 });
  });

  test("gives null for a day without an icon or précis", () => {
    const xml = editSydney(
      '<element type="forecast_icon_code">3</element>',
      "",
      editSydney('<text type="precis">Mostly sunny.</text>', ""),
    );

    expect(parse(xml).days[0]).toMatchObject({ iconCode: null, precis: null });
  });

  test.each([
    {
      problem: "the area is missing",
      xml: () => editSydney('aac="NSW_PT131"', 'aac="NSW_PT999"'),
      error: "expected one area NSW_PT131, found 0",
    },
    {
      problem: "the area's description has changed",
      xml: () =>
        editSydney('description="Sydney"', 'description="Sydney City"'),
      error: "expected the description Sydney, found Sydney City",
    },
    {
      problem: "the rain range has a new format",
      xml: () =>
        editSydney(
          'precipitation_range">0 to 8 mm',
          'precipitation_range">8 mm',
        ),
      error: "forecast period 1: invalid rain range 8 mm",
    },
    {
      problem: "the chance of rain has a new format",
      xml: () => editSydney(">80%<", ">80 percent<"),
      error: "invalid chance of rain 80 percent",
    },
    {
      problem: "a temperature isn't a whole number",
      xml: () => editSydney('Celsius">28<', 'Celsius">28.5<'),
      error: "invalid air_temperature_maximum 28.5",
    },
    {
      problem: "the icon code is one BOM doesn't use",
      xml: () => editSydney('icon_code">3<', 'icon_code">5<'),
      error: "forecast period 0: unknown forecast icon code 5",
    },
    {
      problem: "the icon code isn't a number",
      xml: () => editSydney('icon_code">3<', 'icon_code">sunny<'),
      error: "unknown forecast icon code sunny",
    },
    {
      problem: "a day is skipped",
      xml: () =>
        editSydney(
          'index="2" start-time-local="2026-11-01T00:00:00+11:00" end-time-local="2026-11-02T00:00:00+11:00"',
          'index="2" start-time-local="2026-11-02T00:00:00+11:00" end-time-local="2026-11-03T00:00:00+11:00"',
        ),
      error: "forecast period 2: expected 2026-11-01, found 2026-11-02",
    },
    {
      problem: "a period doesn't end at midnight",
      xml: () =>
        editSydney(
          'end-time-local="2026-11-01T00:00:00+11:00"',
          'end-time-local="2026-11-01T06:00:00+11:00"',
        ),
      error: "expected the period to end at midnight",
    },
  ])("fails when $problem", ({ xml, error }) => {
    expect(() => parse(xml())).toThrow(error);
  });
});

function forecastDay(overrides: Partial<ForecastDay>): ForecastDay {
  return {
    date: "2026-12-25",
    minTemp: null,
    maxTemp: 20,
    rainChance: 95,
    rain50: null,
    rain25: null,
    iconCode: 12,
    precis: "Rain.",
    ...overrides,
  };
}

describe("savedForecastRain and withSavedRain", () => {
  test("extracts only days with both ends of a rain range", () => {
    const days = [
      forecastDay({ date: "2026-12-25", rain50: null, rain25: null }),
      forecastDay({ date: "2026-12-26", rain50: 20, rain25: 70 }),
      forecastDay({ date: "2026-12-27", rain50: 0, rain25: 8 }),
    ];

    expect(savedForecastRain(days)).toEqual([
      { date: "2026-12-26", rain50: 20, rain25: 70 },
      { date: "2026-12-27", rain50: 0, rain25: 8 },
    ]);
  });

  test("fills in a missing range when chance is at least 50%", () => {
    const days = [
      forecastDay({ date: "2026-12-25", rainChance: 95 }),
      forecastDay({
        date: "2026-12-26",
        rainChance: 95,
        rain50: 25,
        rain25: 90,
      }),
      forecastDay({ date: "2026-12-27", rainChance: 30 }),
    ];
    const saved = [
      { date: "2026-12-25", rain50: 20, rain25: 70 },
      { date: "2026-12-26", rain50: 10, rain25: 40 },
      { date: "2026-12-27", rain50: 5, rain25: 15 },
    ];

    expect(withSavedRain(days, saved)).toEqual([
      forecastDay({
        date: "2026-12-25",
        rainChance: 95,
        rain50: 20,
        rain25: 70,
      }),
      forecastDay({
        date: "2026-12-26",
        rainChance: 95,
        rain50: 25,
        rain25: 90,
      }),
      forecastDay({ date: "2026-12-27", rainChance: 30 }),
    ]);
  });
});

describe("savedForecastMax and withSavedMax", () => {
  test("extracts only days with a maximum temperature", () => {
    const days = [
      forecastDay({ date: "2026-12-25", maxTemp: null }),
      forecastDay({ date: "2026-12-26", maxTemp: 24 }),
      forecastDay({ date: "2026-12-27", maxTemp: 0 }),
    ];

    expect(savedForecastMax(days)).toEqual([
      { date: "2026-12-26", maxTemp: 24 },
      { date: "2026-12-27", maxTemp: 0 },
    ]);
  });

  test("fills in a missing maximum from the saved value for that date", () => {
    const days = [
      forecastDay({ date: "2026-12-25", maxTemp: null }),
      forecastDay({ date: "2026-12-26", maxTemp: 25 }),
      forecastDay({ date: "2026-12-27", maxTemp: null }),
    ];
    const saved = [
      { date: "2026-12-25", maxTemp: 20 },
      { date: "2026-12-26", maxTemp: 22 },
    ];

    expect(withSavedMax(days, saved)).toEqual([
      forecastDay({ date: "2026-12-25", maxTemp: 20 }),
      forecastDay({ date: "2026-12-26", maxTemp: 25 }),
      forecastDay({ date: "2026-12-27", maxTemp: null }),
    ]);
  });
});
