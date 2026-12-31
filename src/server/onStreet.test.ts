import assert from "node:assert/strict";
import { test } from "node:test";
import type { OnStreetBay } from "../types.ts";
import {
  baysFromOverpass,
  fetchOnStreetRestrictions,
  ON_STREET_CACHE_LIMIT,
  onStreetCacheSize,
  onStreetLocationKey,
  resetOnStreetCache,
  type OnStreetSourceResult,
} from "./onStreet.ts";

const bay: OnStreetBay = {
  id: "camden-goodge",
  roadName: "Goodge Street",
  lat: 51.5197,
  lng: -0.137,
  borough: "Camden",
  restrictionType: "paid",
  timesOfOperation: "Mon-Sat 08:30-18:30",
  maximumStay: null,
  tariff: null,
  capacity: null,
  cpz: "CA-C",
  postcode: null,
  source: "camden-open-data",
  sourceLabel: "Camden Council open data",
  sourceUrl: "https://www.data.gov.uk/",
  lastUpdated: null,
  canParkNow: "unknown",
  summary: "Check the sign.",
};

function ok(id: string, bays: OnStreetBay[]): OnStreetSourceResult {
  return { bays, status: { id, status: "ok", count: bays.length, detail: "ok" } };
}

test("Goodge Street shares a rounded cache key with a nearby point", () => {
  assert.equal(onStreetLocationKey(51.5197, -0.137), "51.520,-0.137");
  assert.equal(onStreetLocationKey(51.5197, -0.137), onStreetLocationKey(51.51965, -0.13704));
});

test("a slow OpenStreetMap response does not hold back Camden results", async () => {
  resetOnStreetCache();
  const started = Date.now();
  const payload = await fetchOnStreetRestrictions(51.5197, -0.137, 900, {
    budgetMs: 40,
    camden: async () => ok("camden-open-data", [bay]),
    osm: () => new Promise(() => {}),
  });
  assert.ok(Date.now() - started < 300);
  assert.deepEqual(payload.bays.map((item) => item.id), ["camden-goodge"]);
  assert.equal(payload.sources.find((source) => source.id === "openstreetmap")?.status, "unavailable");
  assert.match(payload.sources.find((source) => source.id === "openstreetmap")?.detail || "", /did not return in time/);
});

test("both feeds hanging still returns inside the budget", async () => {
  resetOnStreetCache();
  const started = Date.now();
  const payload = await fetchOnStreetRestrictions(51.5197, -0.137, 900, {
    budgetMs: 30,
    camden: () => new Promise(() => {}),
    osm: () => new Promise(() => {}),
  });
  assert.ok(Date.now() - started < 300);
  assert.deepEqual(payload.bays, []);
  assert.deepEqual(
    payload.sources.map((source) => source.status),
    ["unavailable", "unavailable"]
  );
});

test("a finished lookup is reused for the same rounded location", async () => {
  resetOnStreetCache();
  let calls = 0;
  const fetchers = {
    camden: async () => {
      calls += 1;
      return ok("camden-open-data", [bay]);
    },
    osm: async () => ok("openstreetmap", []),
  };
  const first = await fetchOnStreetRestrictions(51.5197, -0.137, 900, fetchers);
  const second = await fetchOnStreetRestrictions(51.51965, -0.13704, 940, {
    camden: async () => {
      throw new Error("cache miss");
    },
    osm: async () => {
      throw new Error("cache miss");
    },
  });
  assert.equal(calls, 1);
  assert.equal(second.bays.length, first.bays.length);
  assert.equal(second.sources[0].status, "ok");
});

test("the same lookup in flight is shared instead of starting a second upstream call", async () => {
  resetOnStreetCache();
  let calls = 0;
  const fetchers = {
    camden: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return ok("camden-open-data", [bay]);
    },
    osm: async () => ok("openstreetmap", []),
  };
  const [first, second] = await Promise.all([
    fetchOnStreetRestrictions(51.5197, -0.137, 900, fetchers),
    fetchOnStreetRestrictions(51.5197, -0.137, 900, fetchers),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.bays[0].id, second.bays[0].id);
});

test("lookups above the concurrency cap return immediately without calling upstream", async () => {
  resetOnStreetCache();
  let calls = 0;
  const slow = {
    concurrency: 1,
    camden: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 80));
      return ok("camden-open-data", [bay]);
    },
    osm: async () => ok("openstreetmap", []),
  };
  const first = fetchOnStreetRestrictions(51.52, -0.13, 900, slow);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const started = Date.now();
  const busy = await fetchOnStreetRestrictions(51.53, -0.12, 900, slow);
  assert.ok(Date.now() - started < 50);
  assert.match(busy.sources[0].detail, /busy/);
  assert.equal(calls, 1);
  await first;
});

test("the on-street cache drops the oldest entry once it is full", async () => {
  resetOnStreetCache();
  const fetchers = {
    camden: async () => ok("camden-open-data", [bay]),
    osm: async () => ok("openstreetmap", []),
  };
  for (let index = 0; index < ON_STREET_CACHE_LIMIT + 5; index += 1) {
    const lat = 51.4 + index * 0.002;
    await fetchOnStreetRestrictions(lat, -0.12, 900, fetchers);
  }
  assert.equal(onStreetCacheSize(), ON_STREET_CACHE_LIMIT);
});

test("Overpass parking tags become on-street bays without a full map download", () => {
  const bays = baysFromOverpass(
    [
      {
        type: "way",
        id: 42,
        center: { lat: 51.5074, lon: -0.1278 },
        tags: { parking: "street_side", name: "Whitehall", capacity: "6" },
        geometry: [
          { lat: 51.5073, lon: -0.1278 },
          { lat: 51.5075, lon: -0.1278 },
        ],
      },
    ],
    51.5074,
    -0.1278
  );
  assert.equal(bays.length, 1);
  assert.equal(bays[0].id, "osm-way-42");
  assert.equal(bays[0].roadName, "Whitehall");
  assert.equal(bays[0].capacity, 6);
});
