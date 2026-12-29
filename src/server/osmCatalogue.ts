/** Greater London OpenStreetMap car parks. Pure helpers: no network and no Firestore. */

export const OSM_COPYRIGHT = "© OpenStreetMap contributors";
export const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
export const OSM_DEDUPE_METRES = 150;
export const OSM_INDIVIDUAL_LIMIT = 250;
export const OSM_AVAILABILITY_LABEL = "Unknown";

export interface CataloguePlace {
  id: string;
  name: string;
  operator: string | null;
  postcode: string | null;
  lat: number;
  lng: number;
}

export interface OsmParkingFeature extends CataloguePlace {
  capacity: number | null;
  fee: "yes" | "no" | null;
  access: string | null;
  accessLabel: string | null;
  sourceUrl: string;
}

export interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

export interface OsmBBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface OsmCluster {
  id: string;
  lat: number;
  lng: number;
  count: number;
  park?: OsmParkingFeature;
}

export interface OsmViewport {
  mode: "parks" | "clusters";
  parks: OsmParkingFeature[];
  clusters: OsmCluster[];
  inView: number;
}

export interface OsmDedupeResult {
  kept: OsmParkingFeature[];
  raw: number;
  droppedAgainstExisting: number;
  droppedWithinOsm: number;
  labelledPrivate: number;
  labelledCustomersOnly: number;
}

export function cleanParkingName(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(car parks|car park|carpark|parking)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalPostcode(value: string | null | undefined): string {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** A missing or non-positive count is unknown. Never treat a blank OSM tag as zero spaces. */
export function unknownOrPositiveCount(value: unknown): number | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || /^n\/?a$/i.test(text) || text === "0") return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed);
}

export function feeFromTag(value: string | null | undefined): "yes" | "no" | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "yes") return "yes";
  if (text === "no") return "no";
  return null;
}

/** Restricted car parks stay on the map. The badge is a label, not a filter. */
export function accessBadge(access: string | null | undefined): string | null {
  const value = String(access ?? "").toLowerCase().split(/[;,]/)[0].trim();
  if (!value || value === "yes" || value === "public" || value === "permissive" || value === "designated") return null;
  if (value === "private" || value === "no" || value === "employees" || value === "staff") return "Private";
  if (value === "customers" || value === "customer") return "Customers only";
  if (value === "permit") return "Permit holders";
  if (value === "residents") return "Residents only";
  if (value === "destination") return "Destination only";
  return null;
}

export function osmCapacityLabel(capacity: number | null): string {
  return capacity == null ? "Unknown" : String(capacity);
}

export function osmPriceLabel(fee: "yes" | "no" | null): string {
  if (fee === "no") return "Free";
  if (fee === "yes") return "Paid — price unknown";
  return "Unknown";
}

export function haversineMetres(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radius = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isSameCarPark(a: CataloguePlace, b: CataloguePlace, metres = OSM_DEDUPE_METRES): boolean {
  const name = cleanParkingName(a.name);
  if (!name || name !== cleanParkingName(b.name)) return false;
  if (haversineMetres(a.lat, a.lng, b.lat, b.lng) > metres) return false;
  const postcode = normalPostcode(a.postcode) && normalPostcode(a.postcode) === normalPostcode(b.postcode);
  const operator = cleanParkingName(a.operator) && cleanParkingName(a.operator) === cleanParkingName(b.operator);
  return Boolean(postcode || operator);
}

function richness(park: OsmParkingFeature): number {
  return (
    (park.capacity != null ? 4 : 0) +
    (park.postcode ? 2 : 0) +
    (park.operator ? 2 : 0) +
    (park.fee != null ? 1 : 0) +
    (park.accessLabel ? 1 : 0)
  );
}

/** Fields the map and the car-park card read. Coordinates are rounded to about 1 metre. */
export function compactOsmPark(park: OsmParkingFeature): Record<string, string | number> {
  const row: Record<string, string | number> = {
    id: park.id,
    name: park.name,
    lat: Math.round(park.lat * 1e5) / 1e5,
    lng: Math.round(park.lng * 1e5) / 1e5,
  };
  if (park.capacity != null) row.capacity = park.capacity;
  if (park.fee != null) row.fee = park.fee;
  if (park.accessLabel) row.accessLabel = park.accessLabel;
  return row;
}

export function featureFromOverpass(element: OverpassElement): OsmParkingFeature | null {
  const type = element.type;
  if ((type !== "node" && type !== "way" && type !== "relation") || typeof element.id !== "number") return null;
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const tags = element.tags ?? {};
  if (tags.amenity !== "parking") return null;
  const named = (tags.name || tags["name:en"] || "").trim();
  const access = tags.access?.trim() || null;
  return {
    id: `osm-${type}-${element.id}`,
    name: named || "Unnamed car park",
    operator: tags.operator?.trim() || null,
    postcode: tags["addr:postcode"]?.trim() || null,
    lat,
    lng,
    capacity: unknownOrPositiveCount(tags.capacity),
    fee: feeFromTag(tags.fee),
    access,
    accessLabel: accessBadge(access),
    sourceUrl: `https://www.openstreetmap.org/${type}/${element.id}`,
  };
}

/**
 * Drop an OSM row when it is the same place as a seed or TfL car park, or as an OSM row already kept.
 * Existing places are not copied or modified.
 */
export function dedupeOsmCarParks(existing: readonly CataloguePlace[], incoming: readonly OsmParkingFeature[]): OsmDedupeResult {
  const raw = incoming.length;
  const novel = incoming.filter((park) => !existing.some((place) => isSameCarPark(place, park)));
  const ranked = [...novel].sort((a, b) => richness(b) - richness(a) || a.id.localeCompare(b.id));
  const kept: OsmParkingFeature[] = [];
  for (const park of ranked) {
    if (kept.some((chosen) => isSameCarPark(chosen, park))) continue;
    kept.push(park);
  }
  kept.sort((a, b) => a.id.localeCompare(b.id));
  return {
    kept,
    raw,
    droppedAgainstExisting: raw - novel.length,
    droppedWithinOsm: novel.length - kept.length,
    labelledPrivate: kept.filter((park) => park.accessLabel === "Private").length,
    labelledCustomersOnly: kept.filter((park) => park.accessLabel === "Customers only").length,
  };
}

export function parksInside(parks: readonly OsmParkingFeature[], bbox: OsmBBox): OsmParkingFeature[] {
  return parks.filter(
    (park) => park.lat >= bbox.south && park.lat <= bbox.north && park.lng >= bbox.west && park.lng <= bbox.east
  );
}

export function presentViewport(parks: readonly OsmParkingFeature[], bbox: OsmBBox, individualLimit = OSM_INDIVIDUAL_LIMIT): OsmViewport {
  const inside = parksInside(parks, bbox);
  if (inside.length <= individualLimit) {
    return { mode: "parks", parks: inside, clusters: [], inView: inside.length };
  }
  const latSpan = Math.max(bbox.north - bbox.south, 0.001);
  const lngSpan = Math.max(bbox.east - bbox.west, 0.001);
  const columns = 8;
  const rows = 8;
  const buckets = new Map<string, OsmParkingFeature[]>();
  for (const park of inside) {
    const column = Math.min(columns - 1, Math.max(0, Math.floor(((park.lng - bbox.west) / lngSpan) * columns)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor(((park.lat - bbox.south) / latSpan) * rows)));
    const key = `${column}:${row}`;
    const list = buckets.get(key) ?? [];
    list.push(park);
    buckets.set(key, list);
  }
  const clusters: OsmCluster[] = [...buckets.entries()].map(([key, list]) => ({
    id: `cluster-${key}`,
    lat: list.reduce((sum, park) => sum + park.lat, 0) / list.length,
    lng: list.reduce((sum, park) => sum + park.lng, 0) / list.length,
    count: list.length,
    ...(list.length === 1 ? { park: list[0] } : {}),
  }));
  const singles = clusters.filter((cluster) => cluster.park).map((cluster) => cluster.park!);
  const groups = clusters.filter((cluster) => !cluster.park);
  if (groups.length === 0) {
    return { mode: "parks", parks: singles, clusters: [], inView: inside.length };
  }
  return { mode: "clusters", parks: singles, clusters: groups, inView: inside.length };
}
