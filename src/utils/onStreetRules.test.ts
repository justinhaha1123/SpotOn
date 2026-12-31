import assert from "node:assert/strict";
import { test } from "node:test";
import { westminsterZoneAt, classifyOsmKerbside, paidTariffSummary, WESTMINSTER_ZONES } from "../data/westminsterZones.ts";
import {
  bayIdentifierFromSpace,
  findCamdenSuspension,
  suspensionsActiveOn,
  formatCamdenZoneHours,
  matchCamdenZoneHours,
  parseLinePath,
  suspensionCoversDate,
  type CamdenSuspension,
} from "./camdenBays.ts";
import { describeCamdenBay, describeWestminsterZoneBay, controlledHoursStatus } from "./parkingHours.ts";
import { parkHereVerdict } from "./parkHere.ts";

const tuesdayNoon = new Date("2026-11-03T12:40:00Z"); // 12:40 London in November (GMT)
const tuesdayEvening = new Date("2026-11-03T19:00:00Z"); // 19:00 London
const sundayNoon = new Date("2026-11-08T12:00:00Z");
const goodFridayNoon = new Date("2026-04-03T11:00:00Z"); // BST, 12:00 London

test("Chinatown is zone G, Mayfair is E, Fitzrovia is F, Camden is unassigned", () => {
  assert.equal(westminsterZoneAt({ lat: 51.5115, lng: -0.1310 }), "G");
  assert.equal(westminsterZoneAt({ lat: 51.5151, lng: -0.1322 }), "G"); // Soho Square
  assert.equal(westminsterZoneAt({ lat: 51.5094, lng: -0.1458 }), "E"); // Berkeley Square
  assert.equal(westminsterZoneAt({ lat: 51.5185, lng: -0.1405 }), "F"); // Margaret Street
  assert.equal(westminsterZoneAt({ lat: 51.5237, lng: -0.1280 }), null); // Bloomsbury / Camden
});

test("official March 2026 tariff ranges are used, not a single price", () => {
  assert.match(paidTariffSummary(WESTMINSTER_ZONES.G), /£4\.78–£10\.58\/h/);
  assert.match(paidTariffSummary(WESTMINSTER_ZONES.G), /motorcycles £6\.83\/h/);
  assert.match(paidTariffSummary(WESTMINSTER_ZONES.E), /£4\.56–£10\.10\/h/);
  assert.match(paidTariffSummary(WESTMINSTER_ZONES.E), /motorcycles £6\.52\/h/);
  assert.equal(WESTMINSTER_ZONES.F.tariffRange, WESTMINSTER_ZONES.G.tariffRange);
});

test("Westminster paid bays in zone G follow Mon-Sat 08:30-18:30 on the London clock", () => {
  const paidNoon = describeWestminsterZoneBay({ zoneId: "G", kind: "paid" }, tuesdayNoon);
  assert.equal(paidNoon.canParkNow, "pay");
  assert.match(paidNoon.summary, /£4\.78–£10\.58/);
  assert.match(paidNoon.summary, /usually 4 hours/i);
  assert.match(paidNoon.summary, /not a count of free bays/i);
  assert.match(paidNoon.summary, /Check the sign/);

  const paidEvening = describeWestminsterZoneBay({ zoneId: "G", kind: "paid" }, tuesdayEvening);
  assert.equal(paidEvening.canParkNow, "outside_hours");

  const paidSunday = describeWestminsterZoneBay({ zoneId: "G", kind: "paid" }, sundayNoon);
  assert.equal(paidSunday.canParkNow, "outside_hours");
});

test("a bank holiday does not claim paid parking is allowed or required in zone G", () => {
  const paid = describeWestminsterZoneBay({ zoneId: "G", kind: "paid" }, goodFridayNoon);
  assert.equal(paid.canParkNow, "unknown");
  assert.match(paid.summary, /bank holiday/i);
  assert.match(paid.summary, /does not say whether parking is allowed|Do not assume parking is allowed/i);
});

test("unknown bay types in zone G stay as check the sign", () => {
  const unknown = describeWestminsterZoneBay({ zoneId: "G", kind: "unknown" }, tuesdayNoon);
  assert.equal(unknown.canParkNow, "unknown");
  assert.match(unknown.summary, /does not confirm the bay type/);
  assert.doesNotMatch(unknown.summary, /You can park now/i);
});

test("zone G resident bays are not treated as free when the sub-zone is unknown", () => {
  const resident = describeWestminsterZoneBay({ zoneId: "G", kind: "resident" }, tuesdayEvening);
  assert.equal(resident.canParkNow, "unknown");
  assert.match(resident.summary, /G1/);
  assert.match(resident.summary, /G2/);
  assert.match(resident.summary, /does not say whether a non-permit holder may park/);
});

test("zone E resident bays are 24 hours, zone F is restricted during the shared window only", () => {
  const eResident = describeWestminsterZoneBay({ zoneId: "E", kind: "resident" }, tuesdayEvening);
  assert.equal(eResident.canParkNow, "restricted");

  const fDay = describeWestminsterZoneBay({ zoneId: "F", kind: "resident" }, tuesdayNoon);
  assert.equal(fDay.canParkNow, "restricted");

  const fLate = describeWestminsterZoneBay({ zoneId: "F", kind: "resident" }, new Date("2026-11-03T21:00:00Z"));
  assert.equal(fLate.canParkNow, "unknown");
  assert.match(fLate.summary, /does not say that parking is allowed/);
});

test("OSM tag classification does not invent a paid bay from an empty tag set", () => {
  assert.equal(classifyOsmKerbside({ parking: "lane" }), "unknown");
  assert.equal(classifyOsmKerbside({ fee: "yes", parking: "lane" }), "paid");
  assert.equal(classifyOsmKerbside({ "parking:condition": "residents", parking: "street_side" }), "resident");
  assert.equal(classifyOsmKerbside({ "parking:condition": "no_waiting" }), "yellow_line");
});

test("Camden zone hours join exact sub-zones and flag conflicting CA-G rows", () => {
  const rows = [
    { sub_zone_name: "CA-E", controlled_parking_zone_code: "CAE", controlled_parking_zone_name: "CA-E Bloomsbury Area", control_monday_to_friday: "08:30-18:30", control_saturday: "08:30-18:30" },
    { sub_zone_name: "CA-G", controlled_parking_zone_code: "CAG", controlled_parking_zone_name: "CA-G Somers Town Area", control_monday_to_friday: "08:30-18:30" },
    { sub_zone_name: "CA-G", controlled_parking_zone_code: "CAG", controlled_parking_zone_name: "CA-G(Crown) Crown Estate", control_monday_to_friday: "00:00-23:59", control_saturday: "00:00-23:59", control_sunday: "00:00-23:59" },
  ];
  const bloomsbury = matchCamdenZoneHours(rows, "CA-E");
  assert.equal(bloomsbury?.conflict, false);
  assert.equal(bloomsbury?.times, "Mon-Fri 08:30-18:30, Sat 08:30-18:30");
  assert.equal(controlledHoursStatus(bloomsbury!.times, tuesdayNoon), "in_force");

  const somers = matchCamdenZoneHours(rows, "CA-G");
  assert.equal(somers?.conflict, true);
  assert.equal(somers?.times, null);
});

test("Camden suspensions match by bay id prefix and never leave a paid status in place", () => {
  assert.equal(bayIdentifierFromSpace("46035781001"), "46035781");
  const suspensions: CamdenSuspension[] = [
    {
      spaceIdentifier: "46035781001",
      bayIdentifier: "46035781",
      status: "Suspended",
      start: new Date("2026-11-23T00:00:00.000Z"),
      end: new Date("2026-12-12T23:59:00.000Z"),
      reason: "Footway Works",
      type: "Paid-For",
      roadName: "Goodge Place",
      lat: 51.519702,
      lng: -0.137055,
    },
  ];
  const duringWorks = new Date("2026-11-30T12:00:00Z");
  const hit = findCamdenSuspension({ id: "camden-46035781", lat: 51.5197, lng: -0.137045 }, suspensions, duringWorks);
  assert.ok(hit);
  assert.equal(hit?.reason, "Footway Works");
  assert.equal(suspensionCoversDate(suspensions[0], duringWorks), true);
  assert.equal(suspensionCoversDate(suspensions[0], tuesdayNoon), false);
  assert.equal(suspensionCoversDate(suspensions[0], new Date("2026-12-13T12:00:00Z")), false);

  const described = describeCamdenBay(
    {
      restrictionType: "paid-for",
      times: "mon-sat 08:30-18:30",
      maximumStay: "2 hours",
      tariff: "1: £8.41",
      cashlessIdentifier: "13909",
      suspension: hit,
    },
    duringWorks
  );
  assert.equal(described.canParkNow, "restricted");
  assert.match(described.summary, /suspended today/i);
  assert.doesNotMatch(described.summary, /You can park now only if you pay/);
  assert.match(described.summary, /Cashless \(RingGo\) code 13909/);
});

test("a suspended bay is not a yes in the park-here verdict", () => {
  const verdict = parkHereVerdict(
    {
      restrictionType: "paid-for",
      times: "Mon-Sat 08:30-18:30",
      tariff: "£4.78–£10.58/h",
      sourceLabel: "Camden Council open data",
      suspended: true,
      suspensionReason: "Footway Works",
    },
    tuesdayNoon
  );
  assert.equal(verdict.state, "not_now");
  assert.equal(verdict.headline, "Not right now");
});

test("Camden polyline geometry is parsed from GeoJSON or WKT", () => {
  const geo = parseLinePath('{"type":"LineString","coordinates":[[-0.140105,51.523723],[-0.14013,51.523713],[-0.140082,51.523667]]}');
  assert.equal(geo?.length, 3);
  assert.equal(geo?.[0].lng, -0.140105);
  assert.equal(geo?.[0].lat, 51.523723);
  const wkt = parseLinePath("LINESTRING (-0.140105 51.523723,-0.14013 51.523713)");
  assert.equal(wkt?.length, 2);
  assert.equal(parseLinePath("not geometry"), null);
});

test("formatCamdenZoneHours skips empty weekend columns", () => {
  assert.equal(
    formatCamdenZoneHours({ control_monday_to_friday: "08:30-18:30" }),
    "Mon-Fri 08:30-18:30"
  );
});

test("matching hundreds of bays against a full suspension feed stays cheap", () => {
  const now = new Date("2026-12-31T12:00:00Z");
  const suspensions: CamdenSuspension[] = Array.from({ length: 2000 }, (_, index) => ({
    spaceIdentifier: `4603${String(index).padStart(4, "0")}`,
    bayIdentifier: `4603${String(index).padStart(4, "0")}`.slice(0, 8),
    status: "Suspended",
    start: new Date("2026-12-01T00:00:00.000Z"),
    end: new Date("2026-12-31T23:59:00.000Z"),
    reason: "Works",
    type: "Paid-For",
    roadName: "Test Street",
    lat: 51.52,
    lng: -0.13,
  }));
  const started = Date.now();
  const active = suspensionsActiveOn(suspensions, now);
  let hits = 0;
  for (let index = 0; index < 400; index += 1) {
    if (findCamdenSuspension({ id: `camden-${active[index % active.length].bayIdentifier}`, lat: 51.52, lng: -0.13 }, active, now)) {
      hits += 1;
    }
  }
  assert.equal(active.length, 2000);
  assert.equal(hits, 400);
  assert.ok(Date.now() - started < 500, `suspension matching took ${Date.now() - started} ms`);
});
