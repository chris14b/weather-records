import type {
  DaylightFact,
  Fact,
  FactsFile,
  RecordFact,
  ValueStatus,
} from "../shared/facts.ts";
import { locations, type Location } from "../shared/locations.ts";
import {
  arrange,
  headlineSize,
  pageFor,
  type Page,
  type SortOrder,
} from "./arrange.ts";
import { locationChoices } from "./choices.ts";
import {
  emptyMessage,
  factType,
  factTypes,
  glyphPaths,
  type FactFilter,
  type FactType,
} from "./fact-types.ts";
import {
  daylightSentence,
  longDate,
  sentence,
  standoutWord,
  sydneyDate,
} from "./naming.ts";
import { locationNotes } from "./notes.ts";
import { type RainView, rainView } from "./rain.ts";
import { factKey } from "./seen.ts";
import { type Placed, type SwingView, swingView } from "./swing.ts";
import { updateNote } from "./updates.ts";
import {
  barPercent,
  daylightWhyView,
  whyView,
  type LeadersChart,
} from "./why.ts";

export type Children = (Node | string)[];

const svgNamespace = "http://www.w3.org/2000/svg";

/** An element with its attributes and children. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  children: Children = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function glyphSvg(glyph: FactType): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("fact-icon");
  for (const d of glyphPaths[glyph]) {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** How the page marks a fact: the live feed counts as observed, like the daily files. */
type ShownStatus = Exclude<ValueStatus, "provisional">;

function shown(fact: Fact): ShownStatus {
  if (fact.kind === "daylight") return "confirmed";
  return fact.status === "provisional" ? "confirmed" : fact.status;
}

const statusLabels: Record<ShownStatus, string> = {
  confirmed: "Observed",
  partial: "So far",
  forecast: "Forecast",
  conditional: "If it gets there",
};

function factMarker(fact: Fact): HTMLElement {
  const status = shown(fact);
  const type = factType(fact);
  return element(
    "span",
    {
      class: "marker",
      "data-status": status,
      "data-type": type,
      "aria-hidden": "true",
    },
    [glyphSvg(type)],
  );
}

function legendMarker(status: ShownStatus): HTMLElement {
  return element("span", {
    class: "marker legend-marker",
    "data-status": status,
    "aria-hidden": "true",
  });
}

function newBadge(): HTMLElement {
  return element("span", { class: "new-tag", "aria-hidden": "true" }, ["New"]);
}

function soFarBadge(): HTMLElement {
  return element("span", { class: "status-tag", "aria-hidden": "true" }, [
    statusLabels.partial,
  ]);
}

// Read out but not shown: the badge's glow shows standout strength, and its ring shows
// that a value is still running, which the sentence doesn't say.
function spoken(
  fact: Fact,
  standout: number | undefined,
  isNew: boolean,
): Children {
  const words = [
    ...(isNew ? ["New"] : []),
    ...(standout === undefined ? [] : [standoutWord(standout)]),
    ...(fact.kind === "record" && fact.status === "partial"
      ? [statusLabels.partial]
      : []),
  ];
  if (words.length === 0) return [];
  return [
    element("span", { class: "visually-hidden" }, [`${words.join(", ")}: `]),
  ];
}

function phrase(
  fact: Fact,
  today: string,
  location: Location,
  standout: number | undefined,
  isNew: boolean,
): Children {
  const { before, subject, after } =
    fact.kind === "daylight"
      ? daylightSentence(fact, today, location)
      : sentence(fact, today);
  return [
    ...spoken(fact, standout, isNew),
    before,
    element("strong", {}, [subject]),
    `${after}.`,
  ];
}

function leaderBarNodes(
  bar: {
    value: number;
    isCurrent?: boolean;
    isTarget?: boolean;
    forecastValue?: number;
  },
  min: number,
  max: number,
): HTMLElement[] {
  const pct = barPercent(bar.value, min, max);
  if (bar.isTarget === true) {
    const nodes = [
      element("span", {
        class: "leader-bar target",
        style: `width: ${pct.toFixed(1)}%`,
      }),
    ];
    if (bar.forecastValue !== undefined) {
      const fPct = barPercent(bar.forecastValue, min, max);
      if (fPct > pct) {
        nodes.push(
          element("span", {
            class: "leader-bar current over",
            style: `left: ${pct.toFixed(1)}%; width: ${(fPct - pct).toFixed(1)}%`,
          }),
        );
      } else {
        nodes.push(
          element("span", {
            class: "leader-bar current",
            style: `width: ${Math.max(4, fPct).toFixed(1)}%`,
          }),
        );
      }
    }
    return nodes;
  }
  return [
    element("span", {
      class: bar.isCurrent ? "leader-bar current" : "leader-bar",
      style: `width: ${pct.toFixed(1)}%`,
    }),
  ];
}

function leadersList(chart: LeadersChart): HTMLElement {
  const rows: HTMLElement[] = chart.bars.map((bar) => {
    const rowClass = bar.isTarget
      ? "leader-row current target"
      : bar.isCurrent
        ? "leader-row current"
        : "leader-row";
    return element("li", { class: rowClass }, [
      element("span", { class: "leader-rank" }, [`#${String(bar.rank)}`]),
      element("span", { class: "leader-date" }, [
        bar.dateLabel,
        ...(bar.isTarget
          ? [element("span", { class: "visually-hidden" }, [" (target)"])]
          : []),
      ]),
      element(
        "span",
        { class: "leader-track", "aria-hidden": "true" },
        leaderBarNodes(bar, chart.min, chart.max),
      ),
      element("span", { class: "leader-value" }, [bar.valueLabel]),
    ]);
  });

  if (chart.extraBar !== null) {
    const extra = chart.extraBar;
    const isTarget = extra.forecastValue !== undefined;
    rows.push(
      element("li", { class: "leader-row current extra" }, [
        element("span", { class: "leader-rank" }, [
          `#${extra.rank.toLocaleString("en-AU")}`,
        ]),
        element("span", { class: "leader-date" }, [
          extra.label,
          ...(isTarget
            ? [element("span", { class: "visually-hidden" }, [" (target)"])]
            : []),
        ]),
        element(
          "span",
          { class: "leader-track", "aria-hidden": "true" },
          leaderBarNodes(
            {
              value: extra.value,
              isCurrent: true,
              isTarget,
              ...(extra.forecastValue === undefined
                ? {}
                : { forecastValue: extra.forecastValue }),
            },
            chart.min,
            chart.max,
          ),
        ),
        element("span", { class: "leader-value" }, [extra.valueLabel]),
      ]),
    );
  }

  return element(
    "ol",
    {
      class: "leaders-list",
      "aria-label": `${chart.title}. ${chart.note}.`,
    },
    rows,
  );
}

let activeWhyDialog: HTMLDialogElement | undefined;

function closeWhyDialog(): void {
  if (activeWhyDialog === undefined) return;
  const dialog = activeWhyDialog;
  activeWhyDialog = undefined;
  dialog.close();
  dialog.remove();
}

function whyStat(
  label: string,
  primary: string,
  secondary?: string | null,
): HTMLElement {
  return element("div", { class: "why-stat" }, [
    element("dt", {}, [label]),
    element("dd", { class: "why-stat-value" }, [primary]),
    ...(secondary === undefined || secondary === null
      ? []
      : [element("dd", { class: "why-stat-note" }, [secondary])]),
  ]);
}

function openDaylightDialog(
  fact: DaylightFact,
  today: string,
  location: Location,
): void {
  closeWhyDialog();
  const view = daylightWhyView(fact, location);
  const { before, subject, after } = daylightSentence(fact, today, location);

  const closeButton = element(
    "button",
    {
      type: "button",
      class: "why-close",
      "aria-label": "Close details",
    },
    ["\u2715"],
  );
  closeButton.addEventListener("click", closeWhyDialog);

  const heading = element("p", { id: "why-dialog-title", class: "why-title" }, [
    before,
    element("strong", {}, [subject]),
    `${after}.`,
  ]);

  const rows = view.rows.map((row) => {
    const pct = barPercent(row.value, view.min, view.max);
    return element(
      "li",
      {
        class: row.isCurrent
          ? "leader-row daylight current"
          : "leader-row daylight",
      },
      [
        element("span", { class: "leader-date" }, [row.dateLabel]),
        element("span", { class: "leader-track", "aria-hidden": "true" }, [
          element("span", {
            class: row.isCurrent ? "leader-bar current" : "leader-bar",
            style: `width: ${pct.toFixed(1)}%`,
          }),
        ]),
        element("span", { class: "leader-value" }, [row.valueLabel]),
      ],
    );
  });

  const dialog = element(
    "dialog",
    {
      class: "glass why-dialog",
      "data-type": "sun",
      "data-status": "confirmed",
      "aria-labelledby": "why-dialog-title",
    },
    [
      element("div", { class: "why-header" }, [
        element("div", { class: "why-heading-wrap" }, [
          element("div", { class: "why-badges" }, [
            factMarker(fact),
            element("span", { class: "why-status" }, ["Daylight"]),
          ]),
          heading,
        ]),
        closeButton,
      ]),
      element("dl", { class: "why-stats" }, [
        whyStat("Sunrise", view.sunriseLabel),
        whyStat("Sunset", view.sunsetLabel),
        whyStat("Daylight", view.daylightLabel),
      ]),
      element("div", { class: "why-chart-section" }, [
        element("div", { class: "why-chart-head" }, [
          element("span", { class: "why-chart-title" }, [view.title]),
        ]),
        element(
          "ol",
          { class: "leaders-list", "aria-label": view.title },
          rows,
        ),
      ]),
    ],
  );

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeWhyDialog();
  });
  dialog.addEventListener("close", () => {
    if (activeWhyDialog === dialog) activeWhyDialog = undefined;
    dialog.remove();
  });

  document.body.append(dialog);
  activeWhyDialog = dialog;
  dialog.showModal();
}

function openWhyDialog(fact: RecordFact, today: string): void {
  closeWhyDialog();
  const view = whyView(fact);
  const status = shown(fact);
  const type = factType(fact);
  const { before, subject, after } = sentence(fact, today);

  const closeButton = element(
    "button",
    {
      type: "button",
      class: "why-close",
      "aria-label": "Close details",
    },
    ["\u2715"],
  );
  closeButton.addEventListener("click", closeWhyDialog);

  const heading = element("p", { id: "why-dialog-title", class: "why-title" }, [
    before,
    element("strong", {}, [subject]),
    `${after}.`,
  ]);

  const stats: HTMLElement[] = [
    ...(view.forecastLabel === null
      ? []
      : [whyStat("Forecast", view.forecastLabel, `Needs ${view.valueLabel}`)]),
    ...(view.coverageLabel === null
      ? []
      : [whyStat("Coverage", view.coverageLabel)]),
  ];

  const dialog = element(
    "dialog",
    {
      class: "glass why-dialog",
      "data-type": type,
      "data-status": status,
      "aria-labelledby": "why-dialog-title",
    },
    [
      element("div", { class: "why-header" }, [
        element("div", { class: "why-heading-wrap" }, [
          element("div", { class: "why-badges" }, [
            factMarker(fact),
            element("span", { class: "why-status" }, [statusLabels[status]]),
            ...(view.observedLabel === null
              ? []
              : [
                  element("span", { class: "why-observed" }, [
                    view.observedLabel,
                  ]),
                ]),
          ]),
          heading,
        ]),
        closeButton,
      ]),
      ...(stats.length === 0
        ? []
        : [element("dl", { class: "why-stats" }, stats)]),
      ...(view.chart.bars.length === 0 && view.chart.extraBar === null
        ? []
        : [
            element("div", { class: "why-chart-section" }, [
              element("div", { class: "why-chart-head" }, [
                element("span", { class: "why-chart-title" }, [
                  view.chart.title,
                ]),
                ...(view.chart.note === ""
                  ? []
                  : [
                      element("span", { class: "why-chart-note" }, [
                        view.chart.note,
                      ]),
                    ]),
              ]),
              leadersList(view.chart),
            ]),
          ]),
    ],
  );

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeWhyDialog();
  });
  dialog.addEventListener("close", () => {
    if (activeWhyDialog === dialog) activeWhyDialog = undefined;
    dialog.remove();
  });

  document.body.append(dialog);
  activeWhyDialog = dialog;
  dialog.showModal();
}

function factItem(
  fact: Fact,
  today: string,
  location: Location,
  standout: number | undefined,
  isNew: boolean,
): HTMLElement {
  const status = shown(fact);
  const type = factType(fact);
  const content: Children = [
    factMarker(fact),
    element("p", {}, [
      ...(isNew ? [newBadge()] : []),
      ...(status === "partial" ? [soFarBadge()] : []),
      ...phrase(fact, today, location, standout, isNew),
    ]),
  ];
  const attrs: Record<string, string> = {
    class: "fact",
    "data-status": status,
    "data-type": type,
    ...(isNew ? { "data-new": "" } : {}),
    ...standoutAttributes(standout),
  };
  const trigger = element(
    "button",
    {
      type: "button",
      class: "fact-trigger",
      "aria-haspopup": "dialog",
    },
    content,
  );
  trigger.addEventListener("click", () => {
    if (fact.kind === "daylight") {
      openDaylightDialog(fact, today, location);
    } else {
      openWhyDialog(fact, today);
    }
  });
  return element("li", attrs, [trigger]);
}

function standoutAttributes(
  standout: number | undefined,
): Record<string, string> {
  if (standout === undefined) return {};
  return {
    "data-standout": "",
    style: `--standout: ${String(standout)}`,
  };
}

function factList(
  facts: readonly Fact[],
  page: Page,
  today: string,
  location: Location,
  newKeys: ReadonlySet<string>,
  empty: string,
): HTMLElement {
  if (facts.length === 0) return element("p", { class: "empty" }, [empty]);
  return element(
    "ul",
    { class: "facts" },
    facts.map((fact) =>
      factItem(
        fact,
        today,
        location,
        page.standouts.get(fact),
        newKeys.has(factKey(fact)),
      ),
    ),
  );
}

function panel(id: string, title: string, children: Children): HTMLElement {
  return element("section", { class: "glass panel", "aria-labelledby": id }, [
    element("h2", { id }, [title]),
    ...children,
  ]);
}

interface PanelSpec {
  id: string;
  title: string;
  facts: readonly Fact[];
  empty: string;
}

function panelSpecs(page: Page, filter: FactFilter): PanelSpec[] {
  return [
    {
      id: "coming-week",
      title: "Coming week",
      facts: page.comingWeek,
      empty: emptyMessage(filter, "forecast"),
    },
    {
      id: "past-week",
      title: "Past week",
      facts: page.pastWeek,
      empty: emptyMessage(filter, "pastWeek"),
    },
    {
      id: "past-month",
      title: "Past month",
      facts: page.pastMonth,
      empty: emptyMessage(filter, "pastMonth"),
    },
    {
      id: "past-year",
      title: "Past year",
      facts: page.thisYear,
      empty: emptyMessage(filter, "pastYear"),
    },
  ];
}

// What the viewer has opened lasts across the page's redraws, which come with every update.
let yearOpen = false;

/** Past year is the longest list, so it spans the page and is folded away until opened. */
function collapsiblePanel(
  { id, title, facts, empty }: PanelSpec,
  page: Page,
  today: string,
  location: Location,
  newKeys: ReadonlySet<string>,
): HTMLElement {
  const hasNew = facts.some((fact) => newKeys.has(factKey(fact)));
  const details = element("details", { class: "glass panel year" }, [
    element("summary", {}, [
      element("h2", { id }, [title]),
      element("span", { class: "count" }, [String(facts.length)]),
      ...(hasNew ? [newBadge()] : []),
    ]),
    factList(facts, page, today, location, newKeys, empty),
  ]);
  details.open = yearOpen;
  details.addEventListener("toggle", () => {
    yearOpen = details.open;
  });
  return details;
}

function headline(
  page: Page,
  today: string,
  location: Location,
  newKeys: ReadonlySet<string>,
  filter: FactFilter,
): Children {
  const fact = page.headline;
  if (fact === undefined) {
    return [
      element("p", { class: "headline empty" }, [
        emptyMessage(filter, "today"),
      ]),
    ];
  }
  const status = shown(fact);
  const standout = page.standouts.get(fact);
  const isNew = newKeys.has(factKey(fact));

  const lead = element(
    "div",
    {
      class: "headline-lead",
      "data-type": factType(fact),
      ...standoutAttributes(standout),
    },
    [
      factMarker(fact),
      ...(status === "partial"
        ? [
            element(
              "span",
              { class: "headline-status", "aria-hidden": "true" },
              [statusLabels.partial],
            ),
          ]
        : []),
      ...(isNew ? [newBadge()] : []),
    ],
  );

  const node = element("p", { class: "headline", "data-status": status }, [
    ...phrase(fact, today, location, standout, isNew),
  ]);
  const size = headlineSize(fact.score);
  node.style.fontSize = `min(${String(size)}rem, ${String(size * 3.2)}vw)`;

  const trigger = element(
    "button",
    {
      type: "button",
      class: "headline-trigger",
      "aria-haspopup": "dialog",
      "aria-label": "Show details for headline fact",
    },
    [node],
  );
  trigger.addEventListener("click", () => {
    if (fact.kind === "daylight") {
      openDaylightDialog(fact, today, location);
    } else {
      openWhyDialog(fact, today);
    }
  });
  return [lead, trigger];
}

function controlsBar(
  page: Page,
  filter: FactFilter,
  sort: SortOrder,
  onFilter: (filter: FactFilter) => void,
  onSort: (sort: SortOrder) => void,
): HTMLElement {
  const allChip = element(
    "button",
    {
      type: "button",
      class: "filter-chip",
      "data-filter": "all",
      "aria-pressed": String(filter === "all"),
    },
    ["All"],
  );
  allChip.addEventListener("click", () => {
    onFilter("all");
  });

  const typeChips = factTypes.map(({ type, label }) => {
    const count = page.counts[type];
    const active = filter === type;
    const chip = element(
      "button",
      {
        type: "button",
        class: "filter-chip",
        "data-filter": type,
        "data-type": type,
        ...(count === 0 ? { "data-empty": "" } : {}),
        "aria-pressed": String(active),
      },
      [
        glyphSvg(type),
        element("span", {}, [label]),
        ...(count > 0
          ? [
              element("span", { class: "chip-count" }, [
                element("span", { class: "visually-hidden" }, [" ("]),
                String(count),
                element("span", { class: "visually-hidden" }, [")"]),
              ]),
            ]
          : []),
      ],
    );
    chip.addEventListener("click", () => {
      onFilter(active ? "all" : type);
    });
    return chip;
  });

  const sortOptions: readonly { value: SortOrder; label: string }[] = [
    { value: "date", label: "By date" },
    { value: "unusual", label: "Most unusual" },
  ];

  const sortButtons = sortOptions.map(({ value, label }) => {
    const button = element(
      "button",
      {
        type: "button",
        class: "sort-option",
        "data-sort": value,
        "aria-pressed": String(sort === value),
      },
      [label],
    );
    button.addEventListener("click", () => {
      onSort(value);
    });
    return button;
  });

  return element("div", { class: "controls" }, [
    element(
      "div",
      { class: "filters", role: "group", "aria-label": "Filter by type" },
      [allChip, ...typeChips],
    ),
    element(
      "div",
      { class: "sort-toggle", role: "group", "aria-label": "Sort facts" },
      sortButtons,
    ),
  ]);
}

function placed(
  kind: string,
  { text, at, side }: Placed,
  children: Children = [],
): HTMLElement {
  return element(
    "span",
    {
      class: "swing-value",
      "data-kind": kind,
      ...(side === undefined ? {} : { "data-side": side }),
      style: `left: ${String(at)}%`,
    },
    [text, ...children],
  );
}

function at(className: string, position: number, kind = ""): HTMLElement {
  return element("span", {
    class: className,
    ...(kind === "" ? {} : { "data-kind": kind }),
    style: `left: ${String(position)}%`,
  });
}

function between(
  className: string,
  { start, end }: { start: number; end: number },
): HTMLElement {
  return element("span", {
    class: className,
    style: `left: ${String(start)}%; width: ${String(end - start)}%`,
  });
}

function rainFigure(view: RainView): HTMLElement {
  return element(
    "section",
    { class: "rainfall", "aria-labelledby": "rainfall" },
    [
      element("h3", { id: "rainfall" }, [
        element("span", { class: "rainfall-icon", "aria-hidden": "true" }),
        view.title,
      ]),
      element("p", { class: "rainfall-value" }, [
        view.text,
        element("small", {}, ["since midnight"]),
      ]),
    ],
  );
}

function swingFigure(view: SwingView): HTMLElement {
  const { from, current, forecast, filled, toGo } = view;
  const bar = element(
    "div",
    {
      class: "swing-bar",
      role: "img",
      "aria-label": view.description,
      style: `--colours: ${view.colours}`,
    },
    [
      element("span", { class: "swing-track" }),
      ...(filled === undefined
        ? []
        : [
            element("span", {
              class: "swing-fill",
              style: `--start: ${String(filled.start)}%; --end: ${String(filled.end)}%`,
            }),
          ]),
      ...(toGo === undefined ? [] : [between("swing-to-go", toGo)]),
      ...(from === undefined ? [] : [at("swing-tick", from.at, "from")]),
      ...(forecast?.passed === true
        ? [at("swing-tick", forecast.at, "forecast")]
        : []),
      ...(current === undefined
        ? []
        : [at("swing-knob", current.at), placed("current", current)]),
      ...(from === undefined
        ? []
        : [placed("from", from, [element("small", {}, [from.label])])]),
      ...(forecast === undefined
        ? []
        : [placed("forecast", forecast, [element("small", {}, ["forecast"])])]),
    ],
  );
  return element(
    "section",
    {
      class: "swing",
      "data-measure": view.measure,
      "aria-labelledby": "swing",
    },
    [
      element("h3", { id: "swing" }, [
        element("span", { class: "swing-icon", "aria-hidden": "true" }),
        view.title,
      ]),
      bar,
    ],
  );
}

export interface Locating {
  /** What to tell the viewer: that it is looking, how far the station found is ("289 km"), or why it couldn't. */
  message: string;
  state: "finding" | "found" | "failed";
}

function locationSelect(
  selected: Location,
  onSelect: (id: string) => void,
  onLocate: (() => void) | undefined,
  locating: Locating | undefined,
): HTMLElement {
  const select = element(
    "select",
    { id: "location-select", class: "location-select" },
    locationChoices(locations, selected.id).map((choice) => {
      const option = element("option", { value: choice.id }, [choice.name]);
      option.selected = choice.selected;
      return option;
    }),
  );
  select.addEventListener("change", () => {
    onSelect(select.value);
  });

  const picker = element("div", { class: "location-picker" });
  if (locating !== undefined && locating.state !== "failed") {
    picker.append(
      element("span", { class: "distance", role: "status" }, [
        locating.message,
        ...(locating.state === "found"
          ? [element("span", { class: "away" }, [" away"])]
          : []),
      ]),
    );
  }
  picker.append(select);
  if (onLocate !== undefined) {
    const button = element("button", {
      type: "button",
      class: "locate",
      title: "Use my location",
      "aria-label": "Use my location",
    });
    button.disabled = locating?.state === "finding";
    button.addEventListener("click", onLocate);
    picker.append(button);
  }

  const children: Children = [
    element("label", { class: "visually-hidden", for: "location-select" }, [
      "Location",
    ]),
    picker,
  ];
  if (locating?.state === "failed") {
    children.push(
      element("p", { class: "locate-note", role: "status" }, [
        locating.message,
      ]),
    );
  }
  return element("div", { class: "locations" }, children);
}

function legend(): HTMLElement {
  const statuses: ShownStatus[] = ["confirmed", "forecast", "conditional"];
  return element(
    "ul",
    { class: "legend", "aria-label": "Kinds of fact" },
    statuses.map((status) =>
      element("li", { "data-status": status }, [
        legendMarker(status),
        statusLabels[status],
      ]),
    ),
  );
}

function footer(
  location: Location,
  generatedAt: string,
  now: Date,
): HTMLElement {
  const notes: Children = locationNotes(location.id).map((note) =>
    element("p", {}, [note]),
  );
  notes.push(
    element("p", {}, [
      `${updateNote(generatedAt, now)} Data © `,
      element("a", { href: "https://www.bom.gov.au/" }, [
        "Bureau of Meteorology",
      ]),
      ", licensed under ",
      element("a", { href: "https://creativecommons.org/licenses/by/4.0/" }, [
        "CC BY 4.0",
      ]),
      ".",
    ]),
  );
  return element("footer", { class: "glass footer" }, [legend(), ...notes]);
}

export interface View {
  file: FactsFile;
  location: Location;
  now: Date;
  filter: FactFilter;
  sort: SortOrder;
  newKeys: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onFilter: (filter: FactFilter) => void;
  onSort: (sort: SortOrder) => void;
  /** Absent where the browser can't find the viewer's location. */
  onLocate: (() => void) | undefined;
  locating: Locating | undefined;
}

/** Builds the whole page for one location as it reads at `now`. */
export function render(
  root: HTMLElement,
  {
    file,
    location,
    now,
    filter,
    sort,
    newKeys,
    onSelect,
    onFilter,
    onSort,
    onLocate,
    locating,
  }: View,
): void {
  const today = sydneyDate(now);
  const facts = file.locations.find((l) => l.locationId === location.id);

  const pageFacts =
    facts === undefined ? undefined : pageFor(facts.pages, today);
  const page =
    pageFacts === undefined ? undefined : arrange(pageFacts, { filter, sort });
  const swing = facts === undefined ? undefined : swingView(facts.swing, today);
  const rain =
    facts === undefined ? undefined : rainView(facts.rainToday, today);

  const header = element("header", { class: "top" }, [
    element("h1", {}, ["NSW Weather Records"]),
    locationSelect(location, onSelect, onLocate, locating),
  ]);

  if (page === undefined) {
    root.replaceChildren(
      header,
      element("p", { class: "glass panel empty" }, [
        "There are no facts for this location yet.",
      ]),
    );
    return;
  }

  root.replaceChildren(
    header,
    controlsBar(page, filter, sort, onFilter, onSort),
    element("section", { class: "glass today", "aria-labelledby": "today" }, [
      element("h2", { id: "today" }, [
        "Today",
        element("span", { class: "date" }, [longDate(page.date)]),
      ]),
      ...headline(page, today, location, newKeys, filter),
      ...(page.today.length === 0
        ? []
        : [factList(page.today, page, today, location, newKeys, "")]),
      ...(swing === undefined && rain === undefined
        ? []
        : [
            element("div", { class: "figures" }, [
              ...(swing === undefined ? [] : [swingFigure(swing)]),
              ...(rain === undefined ? [] : [rainFigure(rain)]),
            ]),
          ]),
    ]),
    ...panelsFor(page, today, location, newKeys, filter),
    footer(location, file.generatedAt, now),
  );
}

function panelsFor(
  page: Page,
  today: string,
  location: Location,
  newKeys: ReadonlySet<string>,
  filter: FactFilter,
): HTMLElement[] {
  const specs = panelSpecs(page, filter);
  const year = specs.pop();
  return [
    element(
      "div",
      { class: "panels" },
      specs.map(({ id, title, facts, empty }) =>
        panel(id, title, [
          factList(facts, page, today, location, newKeys, empty),
        ]),
      ),
    ),
    ...(year === undefined
      ? []
      : [collapsiblePanel(year, page, today, location, newKeys)]),
  ];
}
