import { existsSync } from "fs";
import { readFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { resolveFirestoreSettings } from "./reports/firestoreStore.js";
import { publicStoreError } from "./reports/openStore.js";
import {
  presentViewport,
  type OsmBBox,
  type OsmParkingFeature,
  type OsmViewport,
} from "./osmCatalogue.js";
import { withTimeout } from "./outbound.js";

export const OSM_CAR_PARKS_COLLECTION = "osmCarParks";
export const OSM_CATALOGUE_FILE = path.join(process.cwd(), "data", "osm-car-parks.json");
export const OSM_SEED_FILE_NAME = path.join("src", "data", "osm-car-parks.seed.json");

export type OsmCatalogueSource = "firestore" | "file" | "seed" | "empty";

let catalogue: OsmParkingFeature[] = [];
let catalogueSource: OsmCatalogueSource = "empty";

export function osmCatalogueSize(): number {
  return catalogue.length;
}

export function osmCatalogueSource(): OsmCatalogueSource {
  return catalogueSource;
}

export function replaceOsmCatalogue(parks: OsmParkingFeature[], source: OsmCatalogueSource): void {
  catalogue = parks;
  catalogueSource = source;
}

function isFeature(value: unknown): value is OsmParkingFeature {
  if (!value || typeof value !== "object") return false;
  const park = value as OsmParkingFeature;
  return typeof park.id === "string" && park.id.startsWith("osm-") && typeof park.name === "string" && typeof park.lat === "number" && typeof park.lng === "number";
}

export function featuresFromFile(raw: unknown): OsmParkingFeature[] {
  const record = raw && typeof raw === "object" ? (raw as { parks?: unknown }) : {};
  const parks = Array.isArray(record.parks) ? record.parks : Array.isArray(raw) ? raw : [];
  return parks.filter(isFeature);
}

export async function readOsmCatalogueFile(filePath = OSM_CATALOGUE_FILE): Promise<OsmParkingFeature[]> {
  try {
    const raw = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    return featuresFromFile(raw);
  } catch {
    return [];
  }
}

function firestoreApp(env: NodeJS.ProcessEnv) {
  const settings = resolveFirestoreSettings(env);
  if (settings.mode === "unconfigured") return null;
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
  return getFirestore("(default)");
}

export async function readOsmCatalogueFirestore(env: NodeJS.ProcessEnv = process.env): Promise<OsmParkingFeature[] | null> {
  try {
    const db = firestoreApp(env);
    if (!db) return null;
    const snap = await withTimeout(db.collection(OSM_CAR_PARKS_COLLECTION).get(), 4000, "OpenStreetMap catalogue Firestore read timed out");
    return snap.docs.map((doc) => doc.data()).filter(isFeature);
  } catch (err) {
    console.warn("OpenStreetMap catalogue was not read from Firestore:", publicStoreError(err));
    return null;
  }
}

/** Firestore rows win. An empty Firestore result falls through to the local import, then the bundled seed. */
export function chooseOsmCatalogue(
  firestore: OsmParkingFeature[] | null,
  file: OsmParkingFeature[],
  seed: OsmParkingFeature[]
): { parks: OsmParkingFeature[]; source: OsmCatalogueSource } {
  if (firestore && firestore.length > 0) return { parks: firestore, source: "firestore" };
  if (file.length > 0) return { parks: file, source: "file" };
  if (seed.length > 0) return { parks: seed, source: "seed" };
  return { parks: [], source: "empty" };
}

function moduleDirectory(): string | undefined {
  if (typeof __dirname === "string" && __dirname) return __dirname;
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return undefined;
  }
}

/** Dev runs from the repo root. The production bundle lives in dist/, so the seed is resolved from both. */
export function resolveOsmSeedPath(cwd = process.cwd(), moduleDir = moduleDirectory()): string | null {
  const candidates = [path.join(cwd, OSM_SEED_FILE_NAME)];
  if (moduleDir) {
    candidates.push(path.join(moduleDir, "..", OSM_SEED_FILE_NAME));
    candidates.push(path.join(moduleDir, OSM_SEED_FILE_NAME));
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** One load at startup. Page requests only filter this memory. */
export async function openOsmCatalogue(
  env: NodeJS.ProcessEnv = process.env,
  filePath = OSM_CATALOGUE_FILE,
  seedPath = resolveOsmSeedPath()
): Promise<void> {
  const remote = await readOsmCatalogueFirestore(env);
  const local = await readOsmCatalogueFile(filePath);
  const seed = seedPath ? await readOsmCatalogueFile(seedPath) : [];
  const chosen = chooseOsmCatalogue(remote, local, seed);
  replaceOsmCatalogue(chosen.parks, chosen.source);
}

export function osmViewport(bbox: OsmBBox): OsmViewport & { total: number; source: OsmCatalogueSource } {
  return { ...presentViewport(catalogue, bbox), total: catalogue.length, source: catalogueSource };
}
