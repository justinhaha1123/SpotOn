/** How long a successful TfL /Occupancy/CarPark response may be shown. */
export const OCCUPANCY_FRESH_MS = 5 * 60 * 1000;

export const LIVE_OCCUPANCY_UNAVAILABLE = "Live occupancy unavailable";

export function isOccupancyFresh(
  lastSuccessAt: string | null | undefined,
  now = Date.now(),
  maxAgeMs = OCCUPANCY_FRESH_MS
): boolean {
  if (!lastSuccessAt) return false;
  const time = new Date(lastSuccessAt).getTime();
  if (!Number.isFinite(time)) return false;
  const age = now - time;
  return age >= 0 && age <= maxAgeMs;
}

function finiteBayCount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface OccupancyBaySummary {
  availableSpaces: number | null;
  occupiedSpaces: number | null;
  confidence: "live" | "static";
}

/**
 * Sum TfL bay counts. Missing or blank counts stay null.
 * A published 0 is kept; it is not invented when a bay has no number.
 */
export function summarizeTflOccupancyBays(bays: unknown): OccupancyBaySummary {
  if (!Array.isArray(bays) || bays.length === 0) {
    return { availableSpaces: null, occupiedSpaces: null, confidence: "static" };
  }
  let freeTotal = 0;
  let occupiedTotal = 0;
  for (const bay of bays) {
    if (!bay || typeof bay !== "object") {
      return { availableSpaces: null, occupiedSpaces: null, confidence: "static" };
    }
    const record = bay as { free?: unknown; occupied?: unknown };
    const freeNum = finiteBayCount(record.free);
    const occupiedNum = finiteBayCount(record.occupied);
    if (freeNum === null || occupiedNum === null) {
      return { availableSpaces: null, occupiedSpaces: null, confidence: "static" };
    }
    freeTotal += freeNum;
    occupiedTotal += occupiedNum;
  }
  return { availableSpaces: freeTotal, occupiedSpaces: occupiedTotal, confidence: "live" };
}

export interface OccupancyReading {
  availableSpaces?: number | null;
  occupiedSpaces?: number | null;
  confidence?: string | null;
  lastUpdated?: string | null;
}

export interface CarParkOccupancyView {
  availableSpaces: number | null;
  occupiedSpaces: number | null;
  lastUpdated: string | null;
  confidence: "live" | "static";
  liveOccupancyUnavailable: boolean;
}

/**
 * Attach a TfL occupancy reading to one car park.
 * A fetch that never succeeded, or last succeeded more than 5 minutes ago,
 * hides the number (including a cached 0) and marks the car park unavailable.
 */
export function applyCarParkOccupancy(
  reading: OccupancyReading | null | undefined,
  lastSuccessAt: string | null | undefined,
  now = Date.now()
): CarParkOccupancyView {
  if (!isOccupancyFresh(lastSuccessAt, now)) {
    return {
      availableSpaces: null,
      occupiedSpaces: null,
      lastUpdated: null,
      confidence: "static",
      liveOccupancyUnavailable: true,
    };
  }
  const spaces = reading?.availableSpaces;
  const occupied = reading?.occupiedSpaces;
  const live =
    reading?.confidence === "live" &&
    typeof spaces === "number" &&
    Number.isFinite(spaces) &&
    typeof occupied === "number" &&
    Number.isFinite(occupied);
  if (!live) {
    return {
      availableSpaces: null,
      occupiedSpaces: null,
      lastUpdated: null,
      confidence: "static",
      liveOccupancyUnavailable: false,
    };
  }
  return {
    availableSpaces: spaces,
    occupiedSpaces: occupied,
    lastUpdated: reading?.lastUpdated ?? null,
    confidence: "live",
    liveOccupancyUnavailable: false,
  };
}

export type SpaceLabel =
  | { kind: "unavailable"; text: typeof LIVE_OCCUPANCY_UNAVAILABLE }
  | { kind: "count"; spaces: number }
  | { kind: "unknown" };

/** What the car park card should show. A non-live 0 is not a space count. */
export function carParkSpaceLabel(facility: {
  confidence?: string | null;
  availableSpaces?: number | null;
  liveOccupancyUnavailable?: boolean;
}): SpaceLabel {
  if (facility.liveOccupancyUnavailable) {
    return { kind: "unavailable", text: LIVE_OCCUPANCY_UNAVAILABLE };
  }
  if (
    facility.confidence === "live" &&
    typeof facility.availableSpaces === "number" &&
    Number.isFinite(facility.availableSpaces)
  ) {
    return { kind: "count", spaces: facility.availableSpaces };
  }
  return { kind: "unknown" };
}
