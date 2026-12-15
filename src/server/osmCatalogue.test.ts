import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OSM_AVAILABILITY_LABEL,
  accessBadge,
  dedupeOsmCarParks,
  featureFromOverpass,
  isSameCarPark,
  osmCapacityLabel,
  osmPriceLabel,
  presentViewport,
  unknownOrPositiveCount,
  type CataloguePlace,
  type OsmParkingFeature,
} from "./osmCatalogue.ts";

function park(partial: Partial<OsmParkingFeature> & Pick<OsmParkingFeature, "id" | "name" | "lat" | "lng">): OsmParkingFeature {
  return {
    operator: null,
    postcode: null,
    capacity: null,
    fee: null,
    access: null,
    accessLabel: null,
    sourceUrl: "https://www.openstreetmap.org/node/1",
    ...partial,
  };
}

const seed: CataloguePlace = {
  id: "qpark-chinatown",
  name: "Q-Park Chinatown",
  operator: "Q-Park",
  postcode: "WC2H 7PU",
  lat: 51.5117,
  lng: -0.1299,
};

test("the same cleaned name within 150m matches only with a postcode or operator", () => {
  const near = park({
    id: "osm-way-1",
    name: "Q Park Chinatown Car Park",
    operator: "Q-Park",
    postcode: "wc2h 7pu",
    lat: 51.512,
    lng: -0.1295,
  });
  assert.equal(isSameCarPark(seed, near), true);

  const far = { ...near, lat: 51.514 };
  assert.equal(isSameCarPark(seed, far), false);

  const noSharedKey = { ...near, operator: null, postcode: null };
  assert.equal(isSameCarPark(seed, noSharedKey), false);

  const otherOperator = { ...near, operator: "NCP", postcode: "SW1A 1AA" };
  assert.equal(isSameCarPark(seed, otherOperator), false);
});

test("dedupe drops OSM copies of seed data and OSM copies of each other without editing the seed", () => {
  const hourlyRate = 8;
  const existing = [{ ...seed, hourlyRate }];
  const incoming = [
    park({
      id: "osm-way-1",
      name: "Q-Park Chinatown",
      operator: "Someone else",
      postcode: "WC2H 7PU",
      lat: 51.5118,
      lng: -0.1298,
      capacity: 10,
      fee: "yes",
    }),
    park({
      id: "osm-node-2",
      name: "Eden Walk",
      operator: "Q-Park",
      postcode: "KT1 1BP",
      lat: 51.4095,
      lng: -0.3075,
      capacity: null,
    }),
    park({
      id: "osm-node-3",
      name: "Eden Walk Car Park",
      operator: "Q Park",
      postcode: "KT1 1BP",
      lat: 51.4096,
      lng: -0.3074,
      capacity: 700,
      fee: "yes",
    }),
    park({
      id: "osm-node-4",
      name: "Unnamed car park",
      lat: 51.5,
      lng: -0.1,
      access: "private",
      accessLabel: "Private",
    }),
  ];
  const result = dedupeOsmCarParks(existing, incoming);
  assert.equal(result.raw, 4);
  assert.equal(result.droppedAgainstExisting, 1);
  assert.equal(result.droppedWithinOsm, 1);
  assert.deepEqual(result.kept.map((item) => item.id), ["osm-node-3", "osm-node-4"]);
  assert.equal(result.kept.find((item) => item.id === "osm-node-3")?.capacity, 700);
  assert.equal(existing[0].hourlyRate, hourlyRate);
  assert.equal(existing[0].operator, "Q-Park");
  assert.equal(result.labelledPrivate, 1);
});

test("private and customer car parks are labelled and not dropped", () => {
  assert.equal(accessBadge("private"), "Private");
  assert.equal(accessBadge("customers"), "Customers only");
  assert.equal(accessBadge("Customers;private"), "Customers only");
  assert.equal(accessBadge("yes"), null);
  assert.equal(accessBadge("permissive"), null);
  assert.equal(accessBadge(""), null);
  const kept = dedupeOsmCarParks([], [
    park({ id: "osm-node-9", name: "Shop park", lat: 51.5, lng: -0.1, access: "customers", accessLabel: "Customers only" }),
    park({ id: "osm-node-8", name: "Yard", lat: 51.51, lng: -0.11, access: "private", accessLabel: "Private" }),
  ]);
  assert.equal(kept.kept.length, 2);
  assert.equal(kept.labelledCustomersOnly, 1);
  assert.equal(kept.labelledPrivate, 1);
});

test("missing capacity, price and availability stay unknown", () => {
  assert.equal(unknownOrPositiveCount(undefined), null);
  assert.equal(unknownOrPositiveCount(""), null);
  assert.equal(unknownOrPositiveCount("0"), null);
  assert.equal(unknownOrPositiveCount(0), null);
  assert.equal(unknownOrPositiveCount("n/a"), null);
  assert.equal(unknownOrPositiveCount("204"), 204);
  assert.equal(osmCapacityLabel(null), "Unknown");
  assert.equal(osmPriceLabel(null), "Unknown");
  assert.equal(osmPriceLabel("yes"), "Paid — price unknown");
  assert.equal(osmPriceLabel("no"), "Free");
  assert.equal(OSM_AVAILABILITY_LABEL, "Unknown");
  const parsed = featureFromOverpass({
    type: "way",
    id: 42,
    center: { lat: 51.52, lon: -0.14 },
    tags: { amenity: "parking", name: "Goodge Street Car Park", access: "private" },
  });
  assert.equal(parsed?.capacity, null);
  assert.equal(parsed?.fee, null);
  assert.equal(parsed?.accessLabel, "Private");
  assert.equal(osmCapacityLabel(parsed?.capacity ?? null), "Unknown");
});

test("a wide view clusters instead of returning every pin", () => {
  const parks = Array.from({ length: 300 }, (_, index) =>
    park({
      id: `osm-node-${index}`,
      name: `Park ${index}`,
      lat: 51.4 + (index % 20) * 0.01,
      lng: -0.3 + Math.floor(index / 20) * 0.01,
    })
  );
  const view = presentViewport(parks, { south: 51.3, west: -0.4, north: 51.7, east: 0 });
  assert.equal(view.mode, "clusters");
  assert.ok(view.clusters.length < 300);
  assert.ok(view.clusters.length <= 64);
  const close = presentViewport(parks.slice(0, 3), { south: 51.39, west: -0.31, north: 51.43, east: -0.27 });
  assert.equal(close.mode, "parks");
  assert.equal(close.parks.length, 3);
});
