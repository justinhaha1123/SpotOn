/**
 * Weekly Greater London car-park import.
 * Writes data/osm-car-parks.json. Upserts Firestore collection osmCarParks only when
 * Firebase credentials are already configured. Never edits seed rows or the reports collection.
 *
 *   npm run import:osm
 *   npm run import:osm -- --seed
 *
 * --seed rewrites the bundled catalogue at src/data/osm-car-parks.seed.json and does not write Firestore.
 */
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { getFirestore } from "firebase-admin/firestore";
import { SEED_CAR_PARKS } from "../src/data/seedCarParks.ts";
import {
  compactOsmPark,
  dedupeOsmCarParks,
  featureFromOverpass,
  type CataloguePlace,
  type OsmParkingFeature,
  type OverpassElement,
} from "../src/server/osmCatalogue.ts";
import { OSM_CAR_PARKS_COLLECTION } from "../src/server/osmCatalogueStore.ts";
import { resolveFirestoreSettings } from "../src/server/reports/firestoreStore.ts";
import { publicStoreError } from "../src/server/reports/openStore.ts";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";

const OVERPASS_URL = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
const QUERY = `
[out:json][timeout:180];
area["name"="Greater London"]["boundary"="administrative"]->.london;
(
  node["amenity"="parking"](area.london);
  way["amenity"="parking"](area.london);
  relation["amenity"="parking"](area.london);
);
out center tags;
`.trim();

function seedPlaces(): CataloguePlace[] {
  return SEED_CAR_PARKS.map((park) => ({
    id: park.id,
    name: park.name,
    operator: park.operator ?? null,
    postcode: park.postcode ?? null,
    lat: park.lat,
    lng: park.lng,
  }));
}

async function tflPlaces(): Promise<CataloguePlace[]> {
  try {
    const response = await fetch("https://api.tfl.gov.uk/Place/Type/CarPark", {
      headers: { "User-Agent": "SpotOnLondonParking/1.0 (osm car park import)" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return [];
    const rows = (await response.json()) as { id?: string; commonName?: string; lat?: number; lon?: number }[];
    return (Array.isArray(rows) ? rows : [])
      .filter((row) => typeof row.lat === "number" && typeof row.lon === "number" && row.commonName)
      .map((row) => ({
        id: `tfl-${row.id ?? row.commonName}`,
        name: row.commonName || "",
        operator: "TfL",
        postcode: null,
        lat: row.lat as number,
        lng: row.lon as number,
      }));
  } catch {
    console.warn("TfL car parks were not available for dedupe. Seed rows were still protected.");
    return [];
  }
}

async function fetchOverpass(): Promise<OverpassElement[]> {
  const response = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "SpotOnLondonParking/1.0 (weekly Greater London car park import)",
    },
    body: `data=${encodeURIComponent(QUERY)}`,
    signal: AbortSignal.timeout(200000),
  });
  if (!response.ok) throw new Error(`Overpass HTTP ${response.status}`);
  const payload = (await response.json()) as { elements?: OverpassElement[] };
  return Array.isArray(payload.elements) ? payload.elements : [];
}

async function writeFirestore(parks: OsmParkingFeature[]): Promise<void> {
  const settings = resolveFirestoreSettings(process.env);
  if (settings.mode === "unconfigured") {
    console.log("Firestore was not updated. Configure Firebase credentials, then run npm run import:osm again.");
    return;
  }
  if (getApps().length === 0) {
    if (settings.mode === "service-account") {
      initializeApp({
        credential: cert({
          projectId: settings.projectId,
          clientEmail: settings.clientEmail,
          privateKey: settings.privateKey,
        }),
        projectId: settings.projectId,
      });
    } else {
      initializeApp({
        credential: applicationDefault(),
        ...(settings.projectId ? { projectId: settings.projectId } : {}),
      });
    }
  }
  const db = getFirestore("(default)");
  const collection = db.collection(OSM_CAR_PARKS_COLLECTION);
  const keep = new Set(parks.map((park) => park.id));
  for (let index = 0; index < parks.length; index += 400) {
    const batch = db.batch();
    for (const park of parks.slice(index, index + 400)) {
      if (!park.id.startsWith("osm-")) continue;
      batch.set(collection.doc(park.id), { ...park, source: "openstreetmap" });
    }
    await batch.commit();
  }
  const existing = await collection.get();
  const stale = existing.docs.filter((doc) => doc.id.startsWith("osm-") && !keep.has(doc.id));
  for (let index = 0; index < stale.length; index += 400) {
    const batch = db.batch();
    for (const doc of stale.slice(index, index + 400)) batch.delete(doc.ref);
    await batch.commit();
  }
  console.log(`Firestore collection ${OSM_CAR_PARKS_COLLECTION}: wrote ${keep.size}, removed ${stale.length} stale OSM documents.`);
}

async function main(): Promise<void> {
  const writeSeed = process.argv.includes("--seed");
  const elements = await fetchOverpass();
  const features = elements.map(featureFromOverpass).filter((park): park is OsmParkingFeature => park != null);
  const existing = [...seedPlaces(), ...(await tflPlaces())];
  const result = dedupeOsmCarParks(existing, features);
  if (writeSeed) {
    const seedPath = path.join(process.cwd(), "src", "data", "osm-car-parks.seed.json");
    await mkdir(path.dirname(seedPath), { recursive: true });
    const body = JSON.stringify({
      source: "openstreetmap",
      credit: "© OpenStreetMap contributors",
      parks: result.kept.map(compactOsmPark),
    });
    await writeFile(seedPath, body, "utf8");
    console.log(JSON.stringify({
      rawElements: elements.length,
      parsed: features.length,
      kept: result.kept.length,
      droppedAgainstExisting: result.droppedAgainstExisting,
      droppedWithinOsm: result.droppedWithinOsm,
      labelledPrivate: result.labelledPrivate,
      labelledCustomersOnly: result.labelledCustomersOnly,
      file: "src/data/osm-car-parks.seed.json",
      bytes: Buffer.byteLength(body),
    }));
    return;
  }
  const filePath = path.join(process.cwd(), "data", "osm-car-parks.json");
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    JSON.stringify({ importedAt: new Date().toISOString(), source: "openstreetmap", credit: "© OpenStreetMap contributors", parks: result.kept }),
    "utf8"
  );
  const summary = {
    rawElements: elements.length,
    parsed: features.length,
    kept: result.kept.length,
    droppedAgainstExisting: result.droppedAgainstExisting,
    droppedWithinOsm: result.droppedWithinOsm,
    labelledPrivate: result.labelledPrivate,
    labelledCustomersOnly: result.labelledCustomersOnly,
    file: "data/osm-car-parks.json",
  };
  console.log(JSON.stringify(summary));
  try {
    await writeFirestore(result.kept);
  } catch (err) {
    console.warn("Firestore upsert failed:", publicStoreError(err));
    console.log("The local JSON file was still written. Re-run npm run import:osm after credentials are available.");
  }
}

main().catch((err) => {
  console.error(publicStoreError(err));
  process.exit(1);
});
