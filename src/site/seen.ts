import type {
  Fact,
  FactsFile,
  LocationFacts,
  PageFacts,
  Section,
} from "../shared/facts.ts";

/** Minimal storage contract so tests need no DOM globals. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoredLocationSeen {
  seenAt: number;
  keys: string[];
}

interface StoredSeen {
  version: 2;
  visitedAt: number;
  locations: Record<string, StoredLocationSeen>;
}

const storageKey = "seenFacts";
const maxKeysPerLocation = 200;
/** Only show "New" tags when the viewer has visited within the last 7 days. */
export const maxNewAgeMs = 7 * 24 * 60 * 60 * 1000;

const allSections: readonly Section[] = [
  "today",
  "comingWeek",
  "pastWeek",
  "pastMonth",
  "thisYear",
];

/**
 * Stable identity of a fact across 2-hourly updates, section transitions, midnight turnover
 * and FTP confirmation. It deliberately omits the section name and relative day wording so a
 * fact moving from Coming week → Today → Past week → Past month keeps the same key.
 * Live partial, provisional and confirmed observations share `"observed"` so confirming a
 * 2-day-old value never marks it new, and periods "so far" key by `from` so adding today
 * doesn't re-flag "2026 so far" every morning.
 */
export function factKey(fact: Fact): string {
  if (fact.kind === "daylight") {
    return `daylight:${fact.date}:${fact.event}`;
  }
  const stage =
    fact.status === "conditional"
      ? "conditional"
      : fact.status === "forecast"
        ? "forecast"
        : "observed";
  const span =
    fact.period.kind === "day"
      ? `day:${fact.date}`
      : fact.period.kind === "rolling"
        ? `rolling:${String(fact.period.days)}:${fact.date}`
        : fact.period.toDate
          ? `${fact.period.kind}:toDate:${fact.from}`
          : `${fact.period.kind}:${fact.date}`;
  return `${stage}:${span}:${fact.measure}:${fact.direction}`;
}

function pageKeys(page: PageFacts): string[] {
  const keys = new Set<string>();
  for (const section of allSections) {
    for (const fact of page[section]) {
      keys.add(factKey(fact));
    }
  }
  return [...keys];
}

function locationKeys(location: LocationFacts): string[] {
  const keys = new Set<string>();
  for (const page of location.pages) {
    for (const key of pageKeys(page)) {
      keys.add(key);
    }
  }
  return [...keys];
}

function isStoredLocationSeen(value: unknown): value is StoredLocationSeen {
  return (
    typeof value === "object" &&
    value !== null &&
    "seenAt" in value &&
    typeof value.seenAt === "number" &&
    Number.isFinite(value.seenAt) &&
    "keys" in value &&
    Array.isArray(value.keys) &&
    value.keys.every((item): item is string => typeof item === "string")
  );
}

function readStored(storage: KeyValueStorage | null): StoredSeen | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      parsed.version !== 2 ||
      !("visitedAt" in parsed) ||
      typeof parsed.visitedAt !== "number" ||
      !Number.isFinite(parsed.visitedAt) ||
      !("locations" in parsed) ||
      typeof parsed.locations !== "object" ||
      parsed.locations === null ||
      Array.isArray(parsed.locations)
    ) {
      return null;
    }
    const locations: Record<string, StoredLocationSeen> = {};
    for (const [id, entry] of Object.entries(parsed.locations)) {
      if (isStoredLocationSeen(entry)) {
        locations[id] = { seenAt: entry.seenAt, keys: [...entry.keys] };
      }
    }
    return { version: 2, visitedAt: parsed.visitedAt, locations };
  } catch {
    return null;
  }
}

function writeStored(storage: KeyValueStorage | null, state: StoredSeen): void {
  if (storage === null) return;
  try {
    storage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Blocked or full storage leaves this visit working in memory.
  }
}

function mergeCapped(
  existing: readonly string[],
  current: readonly string[],
): string[] {
  const currentSet = new Set(current);
  const kept = existing.filter((key) => !currentSet.has(key));
  const combined = [...kept, ...current];
  return combined.length <= maxKeysPerLocation
    ? combined
    : combined.slice(combined.length - maxKeysPerLocation);
}

function isExpired(lastTime: number, nowTime: number): boolean {
  return nowTime - lastTime > maxNewAgeMs;
}

export interface SeenTracker {
  /**
   * Records that the viewer is looking at `locationId`'s `page` from `file` at `now`, and
   * returns the keys of facts that are new to them during this session. Brand-new visitors
   * and visitors returning after more than a week see no facts marked new.
   */
  observe(
    file: FactsFile,
    locationId: string,
    page: PageFacts | undefined,
    now?: Date,
  ): ReadonlySet<string>;
}

/** Tracks which facts a recent returning viewer hasn't seen before, backed by `localStorage`. */
export function createSeenTracker(
  storage: KeyValueStorage | null,
  startedAt = new Date(),
): SeenTracker {
  const initial = readStored(storage);
  const suppressForSession =
    initial === null || isExpired(initial.visitedAt, startedAt.getTime());
  const stored: StoredSeen = initial ?? {
    version: 2,
    visitedAt: startedAt.getTime(),
    locations: {},
  };
  const sessionNew = new Map<string, Set<string>>();

  const seedAll = (file: FactsFile, nowTime: number) => {
    stored.visitedAt = nowTime;
    for (const loc of file.locations) {
      stored.locations[loc.locationId] = {
        seenAt: nowTime,
        keys: mergeCapped(
          stored.locations[loc.locationId]?.keys ?? [],
          locationKeys(loc),
        ),
      };
    }
    writeStored(storage, stored);
  };

  return {
    observe(
      file: FactsFile,
      locationId: string,
      page: PageFacts | undefined,
      now = new Date(),
    ): ReadonlySet<string> {
      const nowTime = now.getTime();

      if (suppressForSession) {
        seedAll(file, nowTime);
        return new Set();
      }

      // A tab left asleep for over a week resets cleanly on wakeup rather than flagging everything.
      if (isExpired(stored.visitedAt, nowTime)) {
        sessionNew.clear();
        seedAll(file, nowTime);
        return new Set();
      }

      stored.visitedAt = nowTime;

      // Seed any newly added station silently so its historical record doesn't all flash "New".
      for (const loc of file.locations) {
        if (!(loc.locationId in stored.locations)) {
          stored.locations[loc.locationId] = {
            seenAt: nowTime,
            keys: locationKeys(loc),
          };
        }
      }

      if (page === undefined) {
        writeStored(storage, stored);
        return sessionNew.get(locationId) ?? new Set();
      }

      const entry = stored.locations[locationId];
      // If this particular station hasn't been viewed in over a week, re-seed it silently too.
      if (
        !sessionNew.has(locationId) &&
        (entry === undefined || isExpired(entry.seenAt, nowTime))
      ) {
        const loc = file.locations.find((l) => l.locationId === locationId);
        stored.locations[locationId] = {
          seenAt: nowTime,
          keys: loc === undefined ? pageKeys(page) : locationKeys(loc),
        };
        sessionNew.set(locationId, new Set());
        writeStored(storage, stored);
        return new Set();
      }

      const previous = new Set(entry?.keys ?? []);
      let fresh = sessionNew.get(locationId);
      if (fresh === undefined) {
        fresh = new Set();
        sessionNew.set(locationId, fresh);
      }

      const current = pageKeys(page);
      for (const key of current) {
        if (!previous.has(key)) {
          fresh.add(key);
        }
      }

      stored.locations[locationId] = {
        seenAt: nowTime,
        keys: mergeCapped(entry?.keys ?? [], current),
      };
      writeStored(storage, stored);

      return fresh;
    },
  };
}
