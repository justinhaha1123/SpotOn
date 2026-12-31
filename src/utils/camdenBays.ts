export interface CamdenCpzRow {
  controlled_parking_zone_code?: string;
  controlled_parking_zone_name?: string;
  sub_zone_name?: string;
  control_monday_to_friday?: string;
  control_saturday?: string;
  control_sunday?: string;
}

export interface CamdenZoneHoursMatch {
  label: string;
  times: string | null;
  conflict: boolean;
  detail: string | null;
}

export interface CamdenSuspension {
  spaceIdentifier: string;
  bayIdentifier: string;
  status: string;
  start: Date | null;
  end: Date | null;
  reason: string | null;
  type: string | null;
  roadName: string | null;
  lat: number | null;
  lng: number | null;
}

export interface CamdenSuspensionHit {
  reason: string | null;
  type: string | null;
  until: string | null;
  spaceIdentifier: string;
}

function clean(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || /^n\/?a$/i.test(text)) return null;
  return text;
}

export function normalizeCpz(value: string | null | undefined): string {
  return (value || "").trim().toUpperCase().replace(/\s+/g, "");
}

export function formatCamdenZoneHours(row: CamdenCpzRow): string | null {
  const parts: string[] = [];
  const weekday = clean(row.control_monday_to_friday);
  const saturday = clean(row.control_saturday);
  const sunday = clean(row.control_sunday);
  if (weekday) parts.push(`Mon-Fri ${weekday}`);
  if (saturday) parts.push(`Sat ${saturday}`);
  if (sunday) parts.push(`Sun ${sunday}`);
  return parts.length ? parts.join(", ") : null;
}

export function matchCamdenZoneHours(rows: CamdenCpzRow[], bayCpz: string | null): CamdenZoneHoursMatch | null {
  if (!bayCpz) return null;
  const wanted = normalizeCpz(bayCpz);
  if (!wanted) return null;

  const exact = rows.filter((row) => normalizeCpz(row.sub_zone_name) === wanted);
  const byCode = rows.filter((row) => normalizeCpz(row.controlled_parking_zone_code) === wanted.replace(/-/g, ""));
  const candidates = exact.length ? exact : byCode;
  if (!candidates.length) return null;

  const unique = new Map<string, CamdenCpzRow>();
  for (const row of candidates) {
    const times = formatCamdenZoneHours(row) || "hours not published";
    if (!unique.has(times)) unique.set(times, row);
  }
  const labels = [...unique.keys()];
  const name = clean(candidates[0].controlled_parking_zone_name) || bayCpz;
  if (labels.length === 1) {
    const times = labels[0] === "hours not published" ? null : labels[0];
    return {
      label: name,
      times,
      conflict: false,
      detail: times ? `Zone ${bayCpz} hours (${name}): ${times}.` : `Zone ${bayCpz} (${name}) has no published day-by-day hours.`,
    };
  }
  return {
    label: name,
    times: null,
    conflict: true,
    detail: `Zone ${bayCpz} hours vary by sub-area (${labels.join("; ")}). This card uses the bay's own times when they are published. Check the sign.`,
  };
}

export function parseIsoDate(value: unknown): Date | null {
  const text = clean(value);
  if (!text) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function bayIdentifierFromSpace(spaceIdentifier: string | null | undefined): string {
  const text = clean(spaceIdentifier) || "";
  if (/^\d{11}$/.test(text)) return text.slice(0, 8);
  if (/^\d{8,}$/.test(text)) return text.slice(0, 8);
  return text;
}

export function mapCamdenSuspension(row: Record<string, unknown>): CamdenSuspension {
  const spaceIdentifier = clean(row.space_identifier) || "";
  const point = row.location_point as { type?: string; coordinates?: number[] } | undefined;
  const coords = point?.coordinates;
  return {
    spaceIdentifier,
    bayIdentifier: bayIdentifierFromSpace(spaceIdentifier),
    status: clean(row.suspension_status) || "",
    start: parseIsoDate(row.suspension_start_date),
    end: parseIsoDate(row.suspension_end_date),
    reason: clean(row.suspension_reason),
    type: clean(row.suspension_type),
    roadName: clean(row.road_name),
    lat: Array.isArray(coords) && Number.isFinite(coords[1]) ? coords[1] : null,
    lng: Array.isArray(coords) && Number.isFinite(coords[0]) ? coords[0] : null,
  };
}

const LONDON_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function londonDateIso(now = new Date()): string {
  const parts = LONDON_DATE.formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

/** Inclusive calendar-day overlap on the Europe/London date of `now`. */
export function suspensionCoversDate(item: CamdenSuspension, now = new Date(), today = londonDateIso(now)): boolean {
  const start = item.start ? londonDateIso(item.start) : null;
  const end = item.end ? londonDateIso(item.end) : null;
  if (start && start > today) return false;
  if (end && end < today) return false;
  return true;
}

/** Keep only suspensions that can affect a bay today. Call this once per lookup, not once per bay. */
export function suspensionsActiveOn(suspensions: CamdenSuspension[], now = new Date()): CamdenSuspension[] {
  const today = londonDateIso(now);
  return suspensions.filter((item) => isActiveSuspensionStatus(item.status) && suspensionCoversDate(item, now, today));
}

export function isActiveSuspensionStatus(status: string): boolean {
  const text = status.toLowerCase();
  return text === "suspended" || text.includes("future suspension") || text === "active";
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findCamdenSuspension(
  bay: { id?: string | null; lat: number; lng: number },
  suspensions: CamdenSuspension[],
  now = new Date(),
  proximityMeters = 12
): CamdenSuspensionHit | null {
  const unique = String(bay.id || "").replace(/^camden-/, "");
  let hit: CamdenSuspension | null = null;
  const today = londonDateIso(now);
  for (const item of suspensions) {
    if (!isActiveSuspensionStatus(item.status) || !suspensionCoversDate(item, now, today)) continue;
    const idMatch = unique && (item.bayIdentifier === unique || item.spaceIdentifier.startsWith(unique));
    const near =
      item.lat != null &&
      item.lng != null &&
      haversineMeters(bay.lat, bay.lng, item.lat, item.lng) <= proximityMeters;
    if (!idMatch && !near) continue;
    hit = item;
    break;
  }
  if (!hit) return null;
  return {
    reason: hit.reason,
    type: hit.type,
    until: hit.end ? londonDateIso(hit.end) : null,
    spaceIdentifier: hit.spaceIdentifier,
  };
}

export function parseLinePath(raw: unknown): { lat: number; lng: number }[] | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return null;
    try {
      value = JSON.parse(text);
    } catch {
      const wkt = text.match(/LINESTRING\s*\((.+)\)/i);
      if (!wkt) return null;
      const points = wkt[1].split(",").map((pair) => {
        const [lng, lat] = pair.trim().split(/\s+/).map(Number);
        return { lat, lng };
      });
      return points.every((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)) ? points : null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const geom = value as { type?: string; coordinates?: unknown };
  const type = geom.type;
  let line: unknown;
  if (type === "LineString") line = geom.coordinates;
  else if (type === "MultiLineString" && Array.isArray(geom.coordinates)) line = geom.coordinates[0];
  else if (Array.isArray(geom.coordinates) && typeof geom.coordinates[0] === "number") line = geom.coordinates;
  if (!Array.isArray(line)) return null;
  const points: { lat: number; lng: number }[] = [];
  for (const pair of line) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lng = Number(pair[0]);
    const lat = Number(pair[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    points.push({ lat, lng });
  }
  return points.length >= 2 ? points : null;
}
