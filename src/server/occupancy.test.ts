import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LIVE_OCCUPANCY_UNAVAILABLE,
  OCCUPANCY_FRESH_MS,
  applyCarParkOccupancy,
  carParkSpaceLabel,
  isOccupancyFresh,
  summarizeTflOccupancyBays,
} from "./occupancy.ts";

const NOW = Date.parse("2026-12-01T12:00:00Z");

test("occupancy is fresh only after a success within 5 minutes", () => {
  assert.equal(isOccupancyFresh(null, NOW), false);
  assert.equal(isOccupancyFresh(undefined, NOW), false);
  assert.equal(isOccupancyFresh("not-a-date", NOW), false);
  assert.equal(isOccupancyFresh(new Date(NOW).toISOString(), NOW), true);
  assert.equal(isOccupancyFresh(new Date(NOW - OCCUPANCY_FRESH_MS).toISOString(), NOW), true);
  assert.equal(isOccupancyFresh(new Date(NOW - OCCUPANCY_FRESH_MS - 1).toISOString(), NOW), false);
});

test("missing TfL bay counts are not turned into zero spaces", () => {
  assert.deepEqual(summarizeTflOccupancyBays(undefined), {
    availableSpaces: null,
    occupiedSpaces: null,
    confidence: "static",
  });
  assert.deepEqual(summarizeTflOccupancyBays([]), {
    availableSpaces: null,
    occupiedSpaces: null,
    confidence: "static",
  });
  assert.deepEqual(summarizeTflOccupancyBays([{ free: null, occupied: 4 }, { free: "", occupied: 1 }]), {
    availableSpaces: null,
    occupiedSpaces: null,
    confidence: "static",
  });
  assert.deepEqual(summarizeTflOccupancyBays([{ free: 0, occupied: 12 }]), {
    availableSpaces: 0,
    occupiedSpaces: 12,
    confidence: "live",
  });
  assert.deepEqual(
    summarizeTflOccupancyBays([
      { free: 3, occupied: 1 },
      { free: "2", occupied: "0" },
    ]),
    { availableSpaces: 5, occupiedSpaces: 1, confidence: "live" }
  );
});

test("a stale or never-successful occupancy fetch hides numbers, including a cached zero", () => {
  const cachedFull = {
    availableSpaces: 0,
    occupiedSpaces: 40,
    confidence: "live" as const,
    lastUpdated: new Date(NOW - 10 * 60 * 1000).toISOString(),
  };
  const never = applyCarParkOccupancy(cachedFull, null, NOW);
  assert.equal(never.liveOccupancyUnavailable, true);
  assert.equal(never.availableSpaces, null);
  assert.equal(never.occupiedSpaces, null);
  assert.equal(never.confidence, "static");

  const stale = applyCarParkOccupancy(cachedFull, new Date(NOW - OCCUPANCY_FRESH_MS - 1).toISOString(), NOW);
  assert.equal(stale.liveOccupancyUnavailable, true);
  assert.equal(stale.availableSpaces, null);
  const staleLabel = carParkSpaceLabel(stale);
  assert.equal(staleLabel.kind, "unavailable");
  if (staleLabel.kind === "unavailable") {
    assert.equal(staleLabel.text, LIVE_OCCUPANCY_UNAVAILABLE);
  }
  assert.equal(
    carParkSpaceLabel({ confidence: "live", availableSpaces: 0, liveOccupancyUnavailable: true }).kind,
    "unavailable"
  );
});

test("a fresh occupancy reading shows its real count, including a published zero", () => {
  const freshAt = new Date(NOW - 4 * 60 * 1000).toISOString();
  const full = applyCarParkOccupancy(
    { availableSpaces: 0, occupiedSpaces: 20, confidence: "live", lastUpdated: freshAt },
    freshAt,
    NOW
  );
  assert.equal(full.liveOccupancyUnavailable, false);
  assert.equal(full.availableSpaces, 0);
  assert.equal(full.confidence, "live");
  assert.deepEqual(carParkSpaceLabel(full), { kind: "count", spaces: 0 });

  const open = applyCarParkOccupancy(
    { availableSpaces: 14, occupiedSpaces: 6, confidence: "live", lastUpdated: freshAt },
    freshAt,
    NOW
  );
  assert.equal(open.availableSpaces, 14);
  assert.deepEqual(carParkSpaceLabel(open), { kind: "count", spaces: 14 });
});

test("a fresh feed with no numeric reading does not invent zero spaces", () => {
  const freshAt = new Date(NOW - 30 * 1000).toISOString();
  const missing = applyCarParkOccupancy(null, freshAt, NOW);
  assert.equal(missing.liveOccupancyUnavailable, false);
  assert.equal(missing.availableSpaces, null);
  assert.equal(missing.confidence, "static");
  assert.deepEqual(carParkSpaceLabel({ ...missing, availableSpaces: 0 }), { kind: "unknown" });

  const blank = applyCarParkOccupancy(
    { availableSpaces: null, occupiedSpaces: null, confidence: "static" },
    freshAt,
    NOW
  );
  assert.equal(blank.availableSpaces, null);
  assert.equal(carParkSpaceLabel(blank).kind, "unknown");
});
