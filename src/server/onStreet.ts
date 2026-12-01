import type { OnStreetBay, OnStreetSourceStatus } from "../types.js";
import { WESTMINSTER_ZONE_SOURCE, westminsterZoneAt } from "../data/westminsterZones.js";
import {
  findCamdenSuspension,
  mapCamdenSuspension,
  matchCamdenZoneHours,
  parseLinePath,
  type CamdenCpzRow,
  type CamdenSuspension,
} from "../utils/camdenBays.js";
import { selectNearestBays } from "../utils/nearestBays.js";
import { classifyOsmKerbside, describeCamdenBay, describeOsmOnStreet, describeWestminsterZoneBay } from "../utils/parkingHours.js";

const CAMDEN_RESOURCE = "https://opendata.camden.gov.uk/resource/7hiv-3r9k.json";
const CAMDEN_CPZ_RESOURCE = "https://opendata.camden.gov.uk/resource/vf6e-iymu.json";
const CAMDEN_SUSPENSIONS_RESOURCE = "https://opendata.camden.gov.uk/resource/av3b-8trg.json";
const CAMDEN_ABOUT = "https://www.data.gov.uk/dataset/563a5530-a7a2-46aa-925e-41fe09de7ea3/parking-bays";
const OSM_MAP = "https://api.openstreetmap.org/api/0.6/map";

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
const OK_TTL_MS = 10 * 60 * 1000;
const FAIL_TTL_MS = 60 * 1000;
const FEED_TTL_MS = 10 * 60 * 1000;
/** Whole lookup, including a slow Camden or OpenStreetMap response, must finish inside this. */
export const ON_STREET_BUDGET_MS = 6000;

/** About 100 m. Nearby points such as 51.5197 and 51.51965 share one cache entry. */
export function onStreetLocationKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

export function resetOnStreetCache(): void {
  cache.clear();
  cpzCache = null;
  suspensionCache = null;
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

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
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

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "SpotOnLondonParking/1.0" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchCamdenPage(lat: number, lng: number, radiusM: number, offset: number): Promise<Record<string, unknown>[]> {
  const params = new URLSearchParams({
    $select: CAMDEN_SELECT,
    $where: `within_circle(location, ${lat}, ${lng}, ${Math.round(radiusM)})`,
    $order: "unique_identifier",
    $limit: "500",
    $offset: String(offset),
  });
  const rows = (await fetchJson(`${CAMDEN_RESOURCE}?${params.toString()}`)) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows : [];
}

async function loadCamdenZoneHours(): Promise<CamdenCpzRow[]> {
  if (cpzCache && Date.now() - cpzCache.at < FEED_TTL_MS * 6) return cpzCache.value;
  const params = new URLSearchParams({ $select: CPZ_SELECT, $limit: "200" });
  const rows = (await fetchJson(`${CAMDEN_CPZ_RESOURCE}?${params.toString()}`)) as CamdenCpzRow[];
  const value = Array.isArray(rows) ? rows : [];
  cpzCache = { at: Date.now(), value };
  return value;
}

async function loadCamdenSuspensions(): Promise<CamdenSuspension[]> {
  if (suspensionCache && Date.now() - suspensionCache.at < FEED_TTL_MS) return suspensionCache.value;
  const params = new URLSearchParams({
    $select: SUSPENSION_SELECT,
    $where: "suspension_status='Suspended' OR suspension_status='Available (future suspension)'",
    $limit: "5000",
  });
  const rows = (await fetchJson(`${CAMDEN_SUSPENSIONS_RESOURCE}?${params.toString()}`)) as Record<string, unknown>[];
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
  for (const row of rows) {
      const bayLat = asNumber(row.latitude);
      const bayLng = asNumber(row.longitude);
      if (bayLat == null || bayLng == null) continue;
      const id = String(row.unique_identifier || `${bayLat},${bayLng}`);
      const zone = matchCamdenZoneHours(zoneRows, clean(row.controlled_parking_zone));
      const suspension = findCamdenSuspension({ id, lat: bayLat, lng: bayLng }, suspensions);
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

async function fetchCamden(lat: number, lng: number, radiusM: number): Promise<{ bays: OnStreetBay[]; status: OnStreetSourceStatus }> {
  const usedRadius = Math.min(800, Math.max(400, radiusM));
  try {
    const [zoneRows, suspensions] = await Promise.all([
      loadCamdenZoneHours().catch(() => [] as CamdenCpzRow[]),
      loadCamdenSuspensions().catch(() => [] as CamdenSuspension[]),
    ]);
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; offset < 1000; offset += 500) {
      const page = await fetchCamdenPage(lat, lng, usedRadius, offset);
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

function parseOsmOnStreet(xml: string, originLat: number, originLng: number): OnStreetBay[] {
  const nodes = new Map<string, { lat: number; lng: number }>();
  const nodeRe = /<node id="(\d+)"[^>]*\blat="([\d.-]+)"\blon="([\d.-]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = nodeRe.exec(xml))) {
    nodes.set(match[1], { lat: Number(match[2]), lng: Number(match[3]) });
  }

  const bays: OnStreetBay[] = [];
  const blockRe = /<(node|way) id="(\d+)"([^>]*)>([\s\S]*?)<\/\1>/g;
  while ((match = blockRe.exec(xml))) {
    const kind = match[1];
    const osmId = match[2];
    const attrs = match[3];
    const body = match[4];
    if (!body.includes('k="parking"') && !body.includes("parking:lane") && !body.includes("parking:condition")) {
      continue;
    }
    const tags: Record<string, string> = {};
    const tagRe = /<tag k="([^"]+)" v="([^"]*)"\s*\/>/g;
    let tag: RegExpExecArray | null;
    while ((tag = tagRe.exec(body))) tags[tag[1]] = decodeXml(tag[2]);

    const parking = tags.parking || "";
    const onStreet =
      parking === "street_side" ||
      parking === "lane" ||
      parking === "on_street" ||
      Object.keys(tags).some((key) => key.startsWith("parking:lane") || key.startsWith("parking:condition"));
    if (!onStreet) continue;

    let lat: number | null = null;
    let lng: number | null = null;
    const path: { lat: number; lng: number }[] = [];
    const latMatch = attrs.match(/\blat="([\d.-]+)"/);
    const lngMatch = attrs.match(/\blon="([\d.-]+)"/);
    if (latMatch && lngMatch) {
      lat = Number(latMatch[1]);
      lng = Number(lngMatch[1]);
    } else {
      const nds = [...body.matchAll(/<nd ref="(\d+)"\s*\/>/g)].map((item) => item[1]);
      let sumLat = 0;
      let sumLng = 0;
      let count = 0;
      for (const ref of nds) {
        const point = nodes.get(ref);
        if (!point) continue;
        path.push(point);
        sumLat += point.lat;
        sumLng += point.lng;
        count += 1;
      }
      if (count > 0) {
        lat = sumLat / count;
        lng = sumLng / count;
      }
    }
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const zoneId = westminsterZoneAt({ lat, lng });
    const osmDescribed = describeOsmOnStreet(tags);
    const westminster = zoneId
      ? describeWestminsterZoneBay({ zoneId, kind: classifyOsmKerbside(tags), osmSummary: osmDescribed.summary })
      : null;
    const described = westminster ?? osmDescribed;
    const capacity = asNumber(tags.capacity);
    bays.push({
      id: `osm-${kind}-${osmId}`,
      roadName: tags.name || tags["addr:street"] || "On-street parking",
      lat,
      lng,
      borough: zoneId ? "Westminster" : "Mapped in OpenStreetMap",
      restrictionType: described.restrictionType,
      timesOfOperation: described.times,
      maximumStay: described.maximumStay,
      tariff: described.tariff,
      capacity,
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
    });
  }

  bays.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
  return bays.slice(0, 30);
}

async function fetchOsm(lat: number, lng: number, radiusM: number): Promise<{ bays: OnStreetBay[]; status: OnStreetSourceStatus }> {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((n) => n.toFixed(6)).join(",");
  try {
    const res = await fetch(`${OSM_MAP}?bbox=${bbox}`, {
      headers: {
        Accept: "application/xml",
        "User-Agent": "SpotOnLondonParking/1.0 (on-street restriction lookup)",
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return {
        bays: [],
        status: {
          id: "openstreetmap",
          status: "unavailable",
          count: 0,
          detail: `OpenStreetMap map API returned HTTP ${res.status}.`,
        },
      };
    }
    const xml = await res.text();
    const bays = parseOsmOnStreet(xml, lat, lng);
    const westminsterCount = bays.filter((bay) => bay.source === "westminster-zone-rules").length;
    return {
      bays,
      status: {
        id: "openstreetmap",
        status: "ok",
        count: bays.length,
        detail: bays.length
          ? `On-street geometry from OpenStreetMap.${westminsterCount ? ` ${westminsterCount} in Westminster zones E, F or G use official zone hours and the 2 March 2026 tariff range, not a bay map.` : " Hours are shown only when a mapper tagged them."}`
          : "No on-street parking was tagged in OpenStreetMap for this small area.",
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "request failed";
    return {
      bays: [],
      status: {
        id: "openstreetmap",
        status: "unavailable",
        count: 0,
        detail: `OpenStreetMap could not be reached (${message}).`,
      },
    };
  }
}

export interface OnStreetSourceResult {
  bays: OnStreetBay[];
  status: OnStreetSourceStatus;
}

export interface OnStreetFetchers {
  camden: (lat: number, lng: number, radiusM: number) => Promise<OnStreetSourceResult>;
  osm: (lat: number, lng: number, radiusM: number) => Promise<OnStreetSourceResult>;
  budgetMs?: number;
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

  const budget = fetchers.budgetMs ?? ON_STREET_BUDGET_MS;
  const camdenRadius = Math.min(800, Math.max(400, radiusM));
  const osmRadius = Math.min(450, radiusM);
  const camdenWork = fetchers.camden(lat, lng, camdenRadius);
  const osmWork = fetchers.osm(lat, lng, osmRadius);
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
  const timedOut = camden === camdenFallback || osm === osmFallback;
  if (!timedOut) cache.set(key, { at: Date.now(), payload });
  if (timedOut) {
    Promise.all([camdenWork, osmWork])
      .then(([finishedCamden, finishedOsm]) => {
        cache.set(key, {
          at: Date.now(),
          payload: {
            bays: [...finishedCamden.bays, ...finishedOsm.bays],
            note: ON_STREET_COVERAGE_NOTE,
            sources: [finishedCamden.status, finishedOsm.status],
          },
        });
      })
      .catch(() => {});
  }
  return payload;
}
