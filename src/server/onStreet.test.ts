import assert from "node:assert/strict";
import { test } from "node:test";
import type { OnStreetBay } from "../types.ts";
import {
  fetchOnStreetRestrictions,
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
