/**
 * Westminster on-street zone rules from the official tariff table
 * in force from 2 March 2026. Zone polygons are approximate areas
 * taken from the published zone names (not an official bay map).
 *
 * Sources:
 * https://www.westminster.gov.uk/parking/parking-zones-and-prices
 * https://www.westminster.gov.uk/sites/default/files/media/documents/hours-of-control-parking-tariffs-from-march-2026.pdf
 * https://www.westminster.gov.uk/sites/default/files/media/documents/parking-prices-from-2-march-2026.pdf
 */

export type WestminsterZoneId = "E" | "F" | "G";

export type WestminsterKerbsideKind = "paid" | "resident" | "yellow_line" | "unknown";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface WestminsterZoneRule {
  id: WestminsterZoneId;
  name: string;
  subZones: string;
  /** Paid bays and single yellow lines. */
  paidAndYellowHours: string;
  paidIncludesBankHolidays: boolean;
  /** Official parent-zone resident hours, with sub-zone caveats in the text. */
  residentHoursNote: string;
  /** Hours that are in force in every sub-zone that has resident bays. */
  residentAlwaysInForceHours: string | null;
  tariffRange: string;
  tariffDetail: string;
  motorcycleHourly: string;
  dieselNote: string;
  maxStayNote: string;
}

const SOURCE_PAGE = "https://www.westminster.gov.uk/parking/parking-zones-and-prices";
const TARIFF_PDF =
  "https://www.westminster.gov.uk/sites/default/files/media/documents/hours-of-control-parking-tariffs-from-march-2026.pdf";
const PRICES_PDF =
  "https://www.westminster.gov.uk/sites/default/files/media/documents/parking-prices-from-2-march-2026.pdf";

const DIESEL_NOTE =
  "Pre-2015 diesel vehicles pay an extra 50% on CO2 bands 2–5. The hours table prints this as “pre-2105”; the prices table says pre-2015, which is the figure used here.";

const OPERATOR_FEE = "A payment-app fee of up to 30p may also apply.";

const MAX_STAY = "Maximum stay is usually 4 hours — check the sign.";

export const WESTMINSTER_ZONE_SOURCE = {
  label: "Westminster zone rules, from 2 March 2026; bay location from OpenStreetMap",
  url: SOURCE_PAGE,
  tariffPdf: TARIFF_PDF,
  pricesPdf: PRICES_PDF,
} as const;

export const WESTMINSTER_ZONES: Record<WestminsterZoneId, WestminsterZoneRule> = {
  E: {
    id: "E",
    name: "Mayfair & St James’s",
    subZones: "E1",
    paidAndYellowHours: "Mon-Sat 08:30-18:30",
    paidIncludesBankHolidays: false,
    residentHoursNote:
      "Resident bays in E1 are controlled 24 hours every day, including bank and public holidays.",
    residentAlwaysInForceHours: "24 hours every day (incl. bank holidays)",
    tariffRange: "£4.56–£10.10/h",
    tariffDetail: "CO2 bands 1–5: £4.56, £5.41, £7.43, £8.34, £10.10 per hour",
    motorcycleHourly: "£6.52/h",
    dieselNote: DIESEL_NOTE,
    maxStayNote: MAX_STAY,
  },
  F: {
    id: "F",
    name: "Hyde Park, Marylebone and Fitzrovia",
    subZones: "F1, F2, F3, F4, F5, F6",
    paidAndYellowHours: "Mon-Sat 08:30-18:30",
    paidIncludesBankHolidays: false,
    residentHoursNote:
      "Resident-bay hours in zone F depend on the sub-zone: F1, F4, F5 and F6 are 24 hours every day including bank holidays; F2 and F3 are 08:30–20:30 every day including bank holidays. F8 taxi bays have no resident hours.",
    residentAlwaysInForceHours: "08:30-20:30 every day (incl. bank holidays)",
    tariffRange: "£4.78–£10.58/h",
    tariffDetail: "CO2 bands 1–5: £4.78, £5.66, £7.78, £8.74, £10.58 per hour",
    motorcycleHourly: "£6.83/h",
    dieselNote: DIESEL_NOTE,
    maxStayNote: MAX_STAY,
  },
  G: {
    id: "G",
    name: "Soho, West End and Covent Garden",
    subZones: "G1, G2",
    paidAndYellowHours: "Mon-Sat 08:30-18:30",
    paidIncludesBankHolidays: false,
    residentHoursNote:
      "Resident bays in G1 are controlled 24 hours every day, including bank and public holidays. The official table lists G2 resident-bay hours as n/a. This app cannot confirm the sub-zone from a mapped point alone.",
    residentAlwaysInForceHours: null,
    tariffRange: "£4.78–£10.58/h",
    tariffDetail: "CO2 bands 1–5: £4.78, £5.66, £7.78, £8.74, £10.58 per hour",
    motorcycleHourly: "£6.83/h",
    dieselNote: DIESEL_NOTE,
    maxStayNote: MAX_STAY,
  },
};

/** Ring of {lat,lng}, first point repeated at the end is fine. */
const ZONE_POLYGONS: Record<WestminsterZoneId, LatLng[]> = {
  // South of Oxford Street, east of Regent Street, west of Kingsway, north of the Strand.
  G: [
    { lat: 51.5154, lng: -0.1419 },
    { lat: 51.5158, lng: -0.1365 },
    { lat: 51.5163, lng: -0.1308 },
    { lat: 51.5167, lng: -0.1268 },
    { lat: 51.5170, lng: -0.1235 },
    { lat: 51.5172, lng: -0.1202 },
    { lat: 51.5155, lng: -0.1190 },
    { lat: 51.5130, lng: -0.1185 },
    { lat: 51.5115, lng: -0.1178 },
    { lat: 51.5112, lng: -0.1165 },
    { lat: 51.5103, lng: -0.1195 },
    { lat: 51.5105, lng: -0.1235 },
    { lat: 51.5102, lng: -0.1273 },
    { lat: 51.5094, lng: -0.1284 },
    { lat: 51.5098, lng: -0.1318 },
    { lat: 51.5099, lng: -0.1344 },
    { lat: 51.5126, lng: -0.1385 },
    { lat: 51.5154, lng: -0.1419 },
  ],
  // South of Oxford Street, west of Regent Street, east of Park Lane, north of The Mall.
  E: [
    { lat: 51.5154, lng: -0.1419 },
    { lat: 51.5126, lng: -0.1385 },
    { lat: 51.5099, lng: -0.1344 },
    { lat: 51.5085, lng: -0.1340 },
    { lat: 51.5062, lng: -0.1345 },
    { lat: 51.5048, lng: -0.1370 },
    { lat: 51.5040, lng: -0.1420 },
    { lat: 51.5028, lng: -0.1485 },
    { lat: 51.5028, lng: -0.1525 },
    { lat: 51.5048, lng: -0.1528 },
    { lat: 51.5080, lng: -0.1555 },
    { lat: 51.5115, lng: -0.1575 },
    { lat: 51.5136, lng: -0.1588 },
    { lat: 51.5142, lng: -0.1490 },
    { lat: 51.5154, lng: -0.1419 },
  ],
  // North of Oxford Street: Fitzrovia and Marylebone, west of Tottenham Court Road,
  // south of Euston / Marylebone Road, east of Edgware Road. A narrow Park Lane
  // fringe covers Hyde Park's east edge without stretching into Bayswater (zone B).
  F: [
    { lat: 51.5155, lng: -0.1419 },
    { lat: 51.5143, lng: -0.1490 },
    { lat: 51.5137, lng: -0.1588 },
    { lat: 51.5198, lng: -0.1635 },
    { lat: 51.5223, lng: -0.1640 },
    { lat: 51.5226, lng: -0.1520 },
    { lat: 51.5232, lng: -0.1430 },
    { lat: 51.5247, lng: -0.1380 },
    { lat: 51.5255, lng: -0.1340 },
    { lat: 51.5164, lng: -0.1308 },
    { lat: 51.5159, lng: -0.1365 },
    { lat: 51.5155, lng: -0.1419 },
  ],
};

const HYDE_PARK_FRINGE: LatLng[] = [
  { lat: 51.5136, lng: -0.1588 },
  { lat: 51.5110, lng: -0.1605 },
  { lat: 51.5080, lng: -0.1590 },
  { lat: 51.5048, lng: -0.1545 },
  { lat: 51.5048, lng: -0.1528 },
  { lat: 51.5080, lng: -0.1555 },
  { lat: 51.5115, lng: -0.1575 },
  { lat: 51.5136, lng: -0.1588 },
];

export function pointInPolygon(point: LatLng, ring: LatLng[]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ai = ring[i];
    const aj = ring[j];
    const intersects =
      ai.lat > point.lat !== aj.lat > point.lat &&
      point.lng < ((aj.lng - ai.lng) * (point.lat - ai.lat)) / (aj.lat - ai.lat || Number.EPSILON) + ai.lng;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Assigns zones E, F or G from the published area names. Not an official bay map. */
export function westminsterZoneAt(point: LatLng): WestminsterZoneId | null {
  // G and E meet at Regent Street; check G first so Chinatown / Soho stay in G.
  if (pointInPolygon(point, ZONE_POLYGONS.G)) return "G";
  if (pointInPolygon(point, ZONE_POLYGONS.E)) return "E";
  if (pointInPolygon(point, ZONE_POLYGONS.F)) return "F";
  if (pointInPolygon(point, HYDE_PARK_FRINGE)) return "F";
  return null;
}

export function classifyOsmKerbside(tags: Record<string, string>): WestminsterKerbsideKind {
  const blob = Object.entries(tags)
    .map(([key, value]) => `${key} ${value}`)
    .join(" ")
    .toLowerCase();
  if (/disabled|blue.?badge|disability/.test(blob)) return "unknown";
  if (
    /no_parking|no_waiting|no_stopping|single yellow|yellow line|parking:lane(?::\w+)? (no|no_parking|no_stopping)/.test(
      blob
    ) ||
    tags.parking === "no" ||
    (tags["parking:condition"] || "").toLowerCase() === "no_parking" ||
    (tags["parking:condition"] || "").toLowerCase() === "no_waiting"
  ) {
    return "yellow_line";
  }
  if (/resident|permit|residents only/.test(blob)) return "resident";
  if (
    (tags.fee || "").toLowerCase() === "yes" ||
    /ticket|pay and display|pay-and-display|paid|cashless|disc/.test(blob)
  ) {
    return "paid";
  }
  return "unknown";
}

export function paidTariffSummary(zone: WestminsterZoneRule): string {
  return `${zone.tariffRange} (${zone.tariffDetail}); motorcycles ${zone.motorcycleHourly}; ${zone.dieselNote} ${OPERATOR_FEE}`;
}
