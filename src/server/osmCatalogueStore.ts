import { readFile } from "fs/promises";
import path from "path";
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

export const OSM_CAR_PARKS_COLLECTION = "osmCarParks";
export const OSM_CATALOGUE_FILE = path.join(process.cwd(), "data", "osm-car-parks.json");

let catalogue: OsmParkingFeature[] = [];
let catalogueSource: "firestore" | "file" | "empty" = "empty";

export function osmCatalogueSize(): number {
  return catalogue.length;
}

export function osmCatalogueSource(): "firestore" | "file" | "empty" {
  return catalogueSource;
}

export function replaceOsmCatalogue(parks: OsmParkingFeature[], source: "firestore" | "file" | "empty"): void {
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
    const snap = await db.collection(OSM_CAR_PARKS_COLLECTION).get();
    return snap.docs.map((doc) => doc.data()).filter(isFeature);
  } catch (err) {
    console.warn("OpenStreetMap catalogue was not read from Firestore:", publicStoreError(err));
    return null;
  }
}

/** One load at startup. Page requests only filter this memory. */
export async function openOsmCatalogue(env: NodeJS.ProcessEnv = process.env, filePath = OSM_CATALOGUE_FILE): Promise<void> {
  const remote = await readOsmCatalogueFirestore(env);
  if (remote && remote.length > 0) {
    replaceOsmCatalogue(remote, "firestore");
    return;
  }
  const local = await readOsmCatalogueFile(filePath);
  replaceOsmCatalogue(local, local.length > 0 ? "file" : "empty");
}

export function osmViewport(bbox: OsmBBox): OsmViewport & { total: number; source: "firestore" | "file" | "empty" } {
  return { ...presentViewport(catalogue, bbox), total: catalogue.length, source: catalogueSource };
}
