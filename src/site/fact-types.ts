import {
  isChangeMeasure,
  type Fact,
  type FactMeasure,
} from "../shared/facts.ts";

/** The weather category a fact belongs to, for its icon, accent colour and filter chip. */
export type FactType =
  "heat" | "cold" | "swing" | "rain" | "wind" | "sun" | "humidity";

export type FactFilter = "all" | FactType;

/** Which SVG glyph a fact draws: daylight has its own horizon sun within the `sun` type. */
export type FactGlyph = FactType | "daylight";

export interface FactTypeInfo {
  type: FactType;
  label: string;
  /** How an empty section names the filtered kind: "No <noun> facts in the past week." */
  noun: string;
}

export const factTypes: readonly FactTypeInfo[] = [
  { type: "heat", label: "Heat", noun: "heat" },
  { type: "cold", label: "Cold", noun: "cold" },
  { type: "swing", label: "Swings", noun: "temperature swing" },
  { type: "rain", label: "Rain", noun: "rain" },
  { type: "wind", label: "Wind", noun: "wind" },
  { type: "sun", label: "Sun", noun: "sun or daylight" },
  { type: "humidity", label: "Humidity", noun: "humidity" },
];

const humidityMeasures: ReadonlySet<FactMeasure> = new Set([
  "maxRelHum",
  "minRelHum",
  "relHum9am",
  "relHum3pm",
  "meanRelHum",
]);

/** Classifies any record or daylight fact into one of the seven filterable weather types. */
export function factType(fact: Fact): FactType {
  if (fact.kind === "daylight") return "sun";
  const { measure, direction } = fact;
  if (measure === "rain" || measure === "rainDays") return "rain";
  if (measure === "wind" || measure === "gust") return "wind";
  if (measure === "solar") return "sun";
  if (humidityMeasures.has(measure)) return "humidity";
  if (measure === "range" || isChangeMeasure(measure)) return "swing";
  return direction === "highest" ? "heat" : "cold";
}

/** The glyph drawn inside a fact's badge. */
export function factGlyph(fact: Fact): FactGlyph {
  return fact.kind === "daylight" ? "daylight" : factType(fact);
}

/** SVG path `d` commands on a 16×16 viewBox (`stroke="currentColor"`, `fill="none"`). */
export const glyphPaths: Readonly<Record<FactGlyph, readonly string[]>> = {
  heat: [
    "M8.5 9.9V3.5a1.5 1.5 0 0 0-3 0v6.4a2.6 2.6 0 1 0 3 0Z",
    "M12.25 7.25V3.25",
    "M10.75 4.75l1.5-1.5 1.5 1.5",
  ],
  cold: [
    "M8 1.75v12.5",
    "M2.59 4.88l10.82 6.24",
    "M13.41 4.88L2.59 11.12",
    "M6.5 3.1L8 4.4l1.5-1.3",
    "M6.5 12.9L8 11.6l1.5 1.3",
  ],
  swing: [
    "M5.25 12.5V3.5",
    "M2.75 6l2.5-2.5L7.75 6",
    "M10.75 3.5v9",
    "M8.25 10l2.5 2.5 2.5-2.5",
  ],
  rain: [
    "M8 2.1C5.4 5.4 3.75 7.7 3.75 10a4.25 4.25 0 0 0 8.5 0C12.25 7.7 10.6 5.4 8 2.1Z",
    "M6.1 10.3a2 2 0 0 0 1.6 1.7",
  ],
  wind: [
    "M2 6.25h8.25a1.75 1.75 0 1 0-1.6-2.45",
    "M2 9.5h10.25a1.75 1.75 0 1 1-1.6 2.45",
    "M2 12.5h4.5",
  ],
  sun: [
    "M8 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 1 0 0-5.5Z",
    "M8 1.75v1.4M8 12.85v1.4M1.75 8h1.4M12.85 8h1.4M3.58 3.58l1 1M11.42 11.42l1 1M12.42 3.58l-1 1M4.58 11.42l-1 1",
  ],
  daylight: [
    "M2 11.25h12",
    "M4.75 11.25a3.25 3.25 0 0 1 6.5 0",
    "M8 4v1.6M3.6 6.85l1.15 1.15M12.4 6.85l-1.15 1.15",
  ],
  humidity: [
    "M6.25 4.75C4.4 7.1 3.25 8.7 3.25 10.4a3 3 0 0 0 6 0c0-1.7-1.15-3.3-3-5.65Z",
    "M11.5 2.25c-1.1 1.45-1.75 2.45-1.75 3.45a1.75 1.75 0 0 0 3.5 0c0-1-.65-2-1.75-3.45Z",
  ],
};

/** What an empty section says, either overall or under a type filter. */
export function emptyMessage(
  filter: FactFilter,
  when: "today" | "forecast" | "pastWeek" | "pastMonth" | "pastYear",
): string {
  if (filter === "all") {
    switch (when) {
      case "today":
        return "Nothing notable yet today.";
      case "forecast":
        return "Nothing notable in the forecast.";
      case "pastWeek":
        return "Nothing notable in the past week.";
      case "pastMonth":
        return "Nothing notable in the past month.";
      case "pastYear":
        return "Nothing notable in the past year.";
    }
  }
  const noun = factTypes.find((info) => info.type === filter)?.noun ?? filter;
  const suffix = {
    today: "today",
    forecast: "in the forecast",
    pastWeek: "in the past week",
    pastMonth: "in the past month",
    pastYear: "in the past year",
  }[when];
  return `No ${noun} facts ${suffix}.`;
}
