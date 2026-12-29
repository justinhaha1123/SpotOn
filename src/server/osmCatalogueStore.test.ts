import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseOsmCatalogue, resolveOsmSeedPath } from "./osmCatalogueStore.ts";
import type { OsmParkingFeature } from "./osmCatalogue.ts";

function park(id: string): OsmParkingFeature {
  return {
    id,
    name: id,
    operator: null,
    postcode: null,
    lat: 51.5,
    lng: -0.1,
    capacity: null,
    fee: null,
    access: null,
    accessLabel: null,
    sourceUrl: "https://www.openstreetmap.org/node/1",
  };
}

test("catalogue fallback prefers Firestore, then the local file, then the bundled seed", () => {
  const firestore = [park("osm-node-1")];
  const file = [park("osm-node-2")];
  const seed = [park("osm-node-3")];
  assert.equal(chooseOsmCatalogue(firestore, file, seed).source, "firestore");
  assert.equal(chooseOsmCatalogue([], file, seed).source, "file");
  assert.equal(chooseOsmCatalogue(null, [], seed).source, "seed");
  assert.equal(chooseOsmCatalogue(null, [], []).source, "empty");
  assert.equal(chooseOsmCatalogue(null, [], seed).parks[0].id, "osm-node-3");
});

test("the bundled seed path resolves from the repo root used by dev and npm start", () => {
  const resolved = resolveOsmSeedPath(process.cwd());
  assert.ok(resolved);
  assert.match(resolved, /src\/data\/osm-car-parks\.seed\.json$/);
});

test("the bundled seed path also resolves from the dist folder used by the production bundle", () => {
  const dist = `${process.cwd()}/dist`;
  const resolved = resolveOsmSeedPath(dist, dist);
  assert.ok(resolved);
  assert.match(resolved, /src\/data\/osm-car-parks\.seed\.json$/);
});
