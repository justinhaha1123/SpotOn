import type { OnStreetBay, OnStreetSourceStatus } from "../types.js";
import { WESTMINSTER_ZONE_SOURCE, westminsterZoneAt } from "../data/westminsterZones.js";
import {
  findCamdenSuspension,
  mapCamdenSuspension,
  suspensionsActiveOn,
  matchCamdenZoneHours,
  parseLinePath,
  type CamdenCpzRow,
  type CamdenSuspension,
} from "../utils/camdenBays.js";
import { selectNearestBays } from "../utils/nearestBays.js";
import { classifyOsmKerbside, describeCamdenBay, describeOsmOnStreet, describeWestminsterZoneBay } from "../utils/parkingHours.js";
import { fetchBoundedJson } from "./outbound.js";

const CAMDEN_RESOURCE = "https://opendata.camden.gov.uk/resource/7hiv-3r9k.json";
const CAMDEN_CPZ_RESOURCE = "https://opendata.camden.gov.uk/resource/vf6e-iymu.json";
const CAMDEN_SUSPENSIONS_RESOURCE = "https://opendata.camden.gov.uk/resource/av3b-8trg.json";
const CAMDEN_ABOUT = "https://www.data.gov.uk/dataset/563a5530-a7a2-46aa-925e-41fe09de7ea3/parking-bays";

export const ON_STREET_COVERAGE_NOTE =
  "No public feed publishes live free on-street bays for every London borough. Camden Council publishes bay rules, zone hours and daily suspensions (capacity, not occupancy). OpenStreetMap supplies kerb geometry where it has been mapped. In Westminster zones E, F and G, published zone hours and the 2 March 2026 tariff range are applied to mapped bays; that is not a Westminster bay map and is not a free-space count. Check the sign.";

interface CacheEntry {
  at: number;
  payload: OnStreetPayload;
}

export interface OnStreetPayload {
  bays: OnStreetBay[];
  note: string;
  sources: OnStreetSourceStatus[];
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<OnStreetPayload>>();
const OK_TTL_MS = 10 * 60 * 1000;
const FAIL_TTL_MS = 60 * 1000;
const FEED_TTL_MS = 10 * 60 * 1000;
/** Whole lookup, including a slow Camden or OpenStreetMap response, must finish inside this. */
export const ON_STREET_BUDGET_MS = 6000;
export const ON_STREET_CACHE_LIMIT = 200;
/** Concurrent lookups that may call Camden or OpenStreetMap. Extra requests get a short busy answer. */
export const ON_STREET_CONCURRENCY = 2;
const CAMDEN_MAX_BYTES = 2_000_000;
let activeLookups = 0;

/** About 100 m. Nearby points such as 51.5197 and 51.51965 share one cache entry. */
export function onStreetLocationKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

export function resetOnStreetCache(): void {
  cache.clear();
  inflight.clear();
  activeLookups = 0;
  cpzCache = null;
  suspensionCache = null;
}

export function onStreetCacheSize(): number {
  return cache.size;
}

function remember(key: string, entry: CacheEntry): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, entry);
  while (cache.size > ON_STREET_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest == null) break;
    cache.delete(oldest);
  }
}

function busyPayload(): OnStreetPayload {
  return {
    bays: [],
    note: ON_STREET_COVERAGE_NOTE,
    sources: [
      sourceFallback("camden-open-data", "On-street lookups are busy. Refresh in a few seconds. This feed is bay rules, not live occupancy."),
      sourceFallback("openstreetmap", "On-street lookups are busy. Refresh in a few seconds. It is mapped geometry, not live occupancy."),
    ].map((item) => item.status),
  };
}

export async function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface FeedCache<T> {
  at: number;
  value: T;
}

let cpzCache: FeedCache<CamdenCpzRow[]> | null = null;
let suspensionCache: FeedCache<CamdenSuspension[]> | null = null;

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function asNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(n) ? n : null;
}

function clean(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || /^n\/?a$/i.test(text)) return null;
  return text;
}

const CAMDEN_SELECT = [
  "unique_identifier",
  "road_name",
  "postcode",
  "restriction_type",
  "times_of_operation",
  "maximum_stay",
  "tariff",
  "parking_spaces",
  "controlled_parking_zone",
  "cashless_identifier",
  "valid_parking_permits",
  "epsg_4326_geojson_geometry",
  "latitude",
  "longitude",
  "last_uploaded",
].join(",");

const CPZ_SELECT = [
  "controlled_parking_zone_code",
  "controlled_parking_zone_name",
  "sub_zone_name",
  "control_monday_to_friday",
  "control_saturday",
  "control_sunday",
].join(",");

const SUSPENSION_SELECT = [
  "space_identifier",
  "suspension_type",
  "suspension_reason",
  "suspension_status",
  "suspension_start_date",
  "suspension_end_date",
  "road_name",
  "location_point",
].join(",");

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  return fetchBoundedJson(url, {
    headers: { Accept: "application/json", "User-Agent": "SpotOnLondonParking/1.0" },
    timeoutMs: 4000,
    maxBytes: CAMDEN_MAX_BYTES,
    signal,
  });
}

async function fetchCamdenPage(lat: number, lng: number, radiusM: number, offset: number, signal?: AbortSignal): Promise<Record<string, unknown>[]> {
  const params = new URLSearchParams({
    $select: CAMDEN_SELECT,
    $where: `within_circle(location, ${lat}, ${lng}, ${Math.round(radiusM)})`,
    $order: "unique_identifier",
    $limit: "500",
    $offset: String(offset),
  });
  const rows = (await fetchJson(`${CAMDEN_RESOURCE}?${params.toString()}`, signal)) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows : [];
}

async function loadCamdenZoneHours(signal?: AbortSignal): Promise<CamdenCpzRow[]> {
  if (cpzCache && Date.now() - cpzCache.at < FEED_TTL_MS * 6) return cpzCache.value;
  const params = new URLSearchParams({ $select: CPZ_SELECT, $limit: "200" });
  const rows = (await fetchJson(`${CAMDEN_CPZ_RESOURCE}?${params.toString()}`, signal)) as CamdenCpzRow[];
  const value = Array.isArray(rows) ? rows : [];
  cpzCache = { at: Date.now(), value };
  return value;
}

async function loadCamdenSuspensions(signal?: AbortSignal): Promise<CamdenSuspension[]> {
  if (suspensionCache && Date.now() - suspensionCache.at < FEED_TTL_MS) return suspensionCache.value;
  const params = new URLSearchParams({
    $select: SUSPENSION_SELECT,
    $where: "suspension_status='Suspended' OR suspension_status='Available (future suspension)'",
    $limit: "5000",
  });
  const rows = (await fetchJson(`${CAMDEN_SUSPENSIONS_RESOURCE}?${params.toString()}`, signal)) as Record<string, unknown>[];
  const value = (Array.isArray(rows) ? rows : []).map(mapCamdenSuspension);
  suspensionCache = { at: Date.now(), value };
  return value;
}

function mapCamdenRows(
  rows: Record<string, unknown>[],
  originLat: number,
  originLng: number,
  zoneRows: CamdenCpzRow[],
  suspensions: CamdenSuspension[]
): OnStreetBay[] {
  const bays: OnStreetBay[] = [];
  const activeSuspensions = suspensionsActiveOn(suspensions);
  for (const row of rows) {
      const bayLat = asNumber(row.latitude);
      const bayLng = asNumber(row.longitude);
      if (bayLat == null || bayLng == null) continue;
      const id = String(row.unique_identifier || `${bayLat},${bayLng}`);
      const zone = matchCamdenZoneHours(zoneRows, clean(row.controlled_parking_zone));
      const suspension = findCamdenSuspension({ id, lat: bayLat, lng: bayLng }, activeSuspensions);
      const described = describeCamdenBay({
        restrictionType: clean(row.restriction_type),
        times: clean(row.times_of_operation),
        maximumStay: clean(row.maximum_stay),
        tariff: clean(row.tariff),
        cashlessIdentifier: clean(row.cashless_identifier),
        validPermits: clean(row.valid_parking_permits),
        zoneHours: zone?.times ?? null,
        zoneHoursDetail: zone?.detail ?? null,
        zoneHoursConflict: zone?.conflict ?? false,
        suspension,
      });
      const path = parseLinePath(row.epsg_4326_geojson_geometry);
      bays.push({
        id: `camden-${id}`,
        roadName: clean(row.road_name) ?? "Camden parking bay",
        lat: bayLat,
        lng: bayLng,
        borough: "Camden",
        restrictionType: clean(row.restriction_type),
        timesOfOperation: clean(row.times_of_operation) ?? zone?.times ?? null,
        maximumStay: clean(row.maximum_stay),
        tariff: clean(row.tariff),
        capacity: asNumber(row.parking_spaces),
        cpz: clean(row.controlled_parking_zone),
        postcode: clean(row.postcode),
        source: "camden-open-data",
        sourceLabel: "Camden Council open data",
        sourceUrl: CAMDEN_ABOUT,
        lastUpdated: clean(row.last_uploaded),
        canParkNow: described.canParkNow,
        summary: described.summary,
        distanceMeters: Math.round(haversineMeters(originLat, originLng, bayLat, bayLng)),
        cashlessIdentifier: clean(row.cashless_identifier),
        validPermits: clean(row.valid_parking_permits),
        zoneHours: zone?.times ?? null,
        path: path ?? undefined,
        suspended: Boolean(suspension),
        suspensionReason: suspension ? [suspension.type, suspension.reason].filter(Boolean).join(" — ") || null : null,
        suspensionUntil: suspension?.until ?? null,
      });
    }
  return bays;
}

async function fetchCamden(lat: number, lng: number, radiusM: number, signal?: AbortSignal): Promise<{ bays: OnStreetBay[]; status: OnStreetSourceStatus }> {
  const usedRadius = Math.min(800, Math.max(400, radiusM));
  try {
    const [zoneRows, suspensions] = await Promise.all([
      loadCamdenZoneHours(signal).catch(() => [] as CamdenCpzRow[]),
      loadCamdenSuspensions(signal).catch(() => [] as CamdenSuspension[]),
    ]);
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; offset < 1000; offset += 500) {
      const page = await fetchCamdenPage(lat, lng, usedRadius, offset, signal);
      rows.push(...page);
      if (page.length < 500) break;
    }
    const mapped = mapCamdenRows(rows, lat, lng, zoneRows, suspensions);
    const nearest = selectNearestBays(mapped, 40);
    const suspendedCount = nearest.filter((bay) => bay.suspended).length;
    return {
      bays: nearest,
      status: {
        id: "camden-open-data",
        status: "ok",
        count: nearest.length,
        detail: nearest.length
          ? `Nearest Camden bay rules within ${usedRadius} m, ordered by distance.${suspendedCount ? ` ${suspendedCount} suspended today and flagged, never shown as pay to park.` : ""} Occupancy is not in this feed.`
          : "No Camden bays in this radius. Camden’s dataset does not cover other boroughs.",
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "request failed";
    return {
      bays: [],
      status: {
        id: "camden-open-data",
        status: "unavailable",
        count: 0,
        detail: `Camden parking-bays feed could not be reached (${message}).`,
      },
    };
  }
}

interface OverpassOnStreetElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
  geometry?: { lat?: number; lon?: number }[];
}

function bayFromOsmTags(
  kind: string,
  osmId: string,
  tags: Record<string, string>,
  lat: number,
  lng: number,
  originLat: number,
  originLng: number,
  path: { lat: number; lng: number }[]
): OnStreetBay | null {
  const parking = tags.parking || "";
  const onStreet =
    parking === "street_side" ||
    parking === "lane" ||
    parking === "on_street" ||
    Object.keys(tags).some((key) => key.startsWith("parking:lane") || key.startsWith("parking:condition"));
  if (!onStreet) return null;
  const zoneId = westminsterZoneAt({ lat, lng });
  const osmDescribed = describeOsmOnStreet(tags);
  const westminster = zoneId
    ? describeWestminsterZoneBay({ zoneId, kind: classifyOsmKerbside(tags), osmSummary: osmDescribed.summary })
    : null;
  const described = westminster ?? osmDescribed;
  return {
    id: `osm-${kind}-${osmId}`,
    roadName: tags.name || tags["addr:street"] || "On-street parking",
    lat,
    lng,
    borough: zoneId ? "Westminster" : "Mapped in OpenStreetMap",
    restrictionType: described.restrictionType,
    timesOfOperation: described.times,
    maximumStay: described.maximumStay,
    tariff: described.tariff,
    capacity: asNumber(tags.capacity),
    cpz: zoneId,
    postcode: tags["addr:postcode"] || null,
    source: zoneId ? "westminster-zone-rules" : "openstreetmap",
    sourceLabel: zoneId ? WESTMINSTER_ZONE_SOURCE.label : "OpenStreetMap",
    sourceUrl: zoneId ? WESTMINSTER_ZONE_SOURCE.url : `https://www.openstreetmap.org/${kind}/${osmId}`,
    lastUpdated: null,
    canParkNow: described.canParkNow,
    summary: described.summary,
    distanceMeters: Math.round(haversineMeters(originLat, originLng, lat, lng)),
    path: path.length >= 2 ? path : undefined,
  };
}

export function baysFromOverpass(elements: OverpassOnStreetElement[], originLat: number, originLng: number): OnStreetBay[] {
  const bays: OnStreetBay[] = [];
  for (const element of elements) {
    const kind = element.type;
    if ((kind !== "node" && kind !== "way") || typeof element.id !== "number" || !element.tags) continue;
    const path = (element.geometry ?? [])
      .filter((point) => typeof point.lat === "number" && typeof point.lon === "number")
      .map((point) => ({ lat: point.lat as number, lng: point.lon as number }));
    const lat = element.lat ?? element.center?.lat ?? (path.length ? path.reduce((sum, point) => sum + point.lat, 0) / path.length : null);
    const lng = element.lon ?? element.center?.lon ?? (path.length ? path.reduce((sum, point) => sum + point.lng, 0) / path.length : null);
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    const bay = bayFromOsmTags(kind, String(element.id), element.tags, lat, lng, originLat, originLng, path);
    if (bay) bays.push(bay);
  }
  bays.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
  return bays.slice(0, 30);
}

function osmStatus(bays: OnStreetBay[], detail: string): OnStreetSourceStatus {
  const westminsterCount = bays.filter((bay) => bay.source === "westminster-zone-rules").length;
  return {
    id: "openstreetmap",
    status: "ok",
    count: bays.length,
    detail: bays.length
      ? `${detail}${westminsterCount ? ` ${westminsterCount} in Westminster zones E, F or G use official zone hours and the 2 March 2026 tariff range, not a bay map.` : " Hours are shown only when a mapper tagged them."}`
      : "No on-street parking was tagged in OpenStreetMap for this small area.",
  };
}

function overpassUrls(): string[] {
  const preferred = process.env.OVERPASS_URL?.trim();
  if (preferred) return [preferred];
  return ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
}

async function fetchOverpassOnStreet(
  lat: number,
  lng: number,
  radiusM: number,
  signal?: AbortSignal
): Promise<OnStreetBay[] | null> {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const south = (lat - dLat).toFixed(6);
  const west = (lng - dLng).toFixed(6);
  const north = (lat + dLat).toFixed(6);
  const east = (lng + dLng).toFixed(6);
  const bbox = `${south},${west},${north},${east}`;
  const query = `[out:json][timeout:5];
(
  node["parking"~"^(street_side|lane|on_street)$"](${bbox});
  way["parking"~"^(street_side|lane|on_street)$"](${bbox});
  node[~"^parking:(lane|condition)"~"."](${bbox});
  way[~"^parking:(lane|condition)"~"."](${bbox});
);
out center tags geom;`;
  for (const url of overpassUrls()) {
    if (signal?.aborted) return null;
    try {
      const payload = await fetchBoundedJson<{ elements?: OverpassOnStreetElement[] }>(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SpotOnLondonParking/1.0 (on-street restriction lookup)",
        },
        body: `data=${encodeURIComponent(query)}`,
        timeoutMs: 2000,
        maxBytes: 1_500_000,
        signal,
      });
      return baysFromOverpass(Array.isArray(payload.elements) ? payload.elements : [], lat, lng);
    } catch {
      // Try the next mirror. Do not fall back to the multi-megabyte map extract.
    }
  }
  return null;
}

async function fetchOsm(lat: number, lng: number, radiusM: number, signal?: AbortSignal): Promise<{ bays: OnStreetBay[]; status: OnStreetSourceStatus }> {
  const overpass = await fetchOverpassOnStreet(lat, lng, radiusM, signal);
  if (overpass) return { bays: overpass, status: osmStatus(overpass, "On-street geometry from OpenStreetMap.") };
  return sourceFallback(
    "openstreetmap",
    "OpenStreetMap did not return in time. Refresh in a few seconds. It is mapped geometry, not live occupancy."
  );
}

export interface OnStreetSourceResult {
  bays: OnStreetBay[];
  status: OnStreetSourceStatus;
}

export interface OnStreetFetchers {
  camden: (lat: number, lng: number, radiusM: number, signal?: AbortSignal) => Promise<OnStreetSourceResult>;
  osm: (lat: number, lng: number, radiusM: number, signal?: AbortSignal) => Promise<OnStreetSourceResult>;
  budgetMs?: number;
  concurrency?: number;
}

function sourceFallback(id: string, detail: string): OnStreetSourceResult {
  return { bays: [], status: { id, status: "unavailable", count: 0, detail } };
}

export async function fetchOnStreetRestrictions(
  lat: number,
  lng: number,
  radiusM: number,
  fetchers: OnStreetFetchers = { camden: fetchCamden, osm: fetchOsm }
): Promise<OnStreetPayload> {
  const key = `${onStreetLocationKey(lat, lng)},${Math.round(radiusM / 100) * 100}`;
  const hit = cache.get(key);
  if (hit) {
    const failed = hit.payload.sources.some((source) => source.status === "unavailable");
    const age = Date.now() - hit.at;
    if (age < (failed ? FAIL_TTL_MS : OK_TTL_MS)) return hit.payload;
  }
  const pending = inflight.get(key);
  if (pending) return pending;

  const limit = fetchers.concurrency ?? ON_STREET_CONCURRENCY;
  if (activeLookups >= limit) return busyPayload();

  const budget = fetchers.budgetMs ?? ON_STREET_BUDGET_MS;
  const camdenRadius = Math.min(800, Math.max(400, radiusM));
  const osmRadius = Math.min(450, radiusM);
  const work = (async () => {
    activeLookups += 1;
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), budget);
    try {
      const camdenWork = fetchers.camden(lat, lng, camdenRadius, controller.signal);
      const osmWork = fetchers.osm(lat, lng, osmRadius, controller.signal);
      const camdenFallback = sourceFallback(
        "camden-open-data",
        "Camden open data did not return in time. Refresh in a few seconds. This feed is bay rules, not live occupancy."
      );
      const osmFallback = sourceFallback(
        "openstreetmap",
        "OpenStreetMap did not return in time. Refresh in a few seconds. It is mapped geometry, not live occupancy."
      );
      const [camden, osm] = await Promise.all([
        withDeadline(camdenWork, budget, camdenFallback),
        withDeadline(osmWork, budget, osmFallback),
      ]);
      const payload: OnStreetPayload = {
        bays: [...camden.bays, ...osm.bays],
        note: ON_STREET_COVERAGE_NOTE,
        sources: [camden.status, osm.status],
      };
      remember(key, { at: Date.now(), payload });
      return payload;
    } finally {
      clearTimeout(abortTimer);
      activeLookups = Math.max(0, activeLookups - 1);
      inflight.delete(key);
    }
  })();
  inflight.set(key, work);
  return work;
}
