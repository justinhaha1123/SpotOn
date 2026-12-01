import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aggregateFacilityReports,
  assistantReportAge,
  checkReportRateLimit,
  reportConfidence,
  reportWeight,
  validateReportRequest,
  type StoredReport,
} from "./logic.ts";

const NOW = new Date("2026-11-10T12:00:00Z");

function report(partial: Partial<StoredReport> & Pick<StoredReport, "createdAt" | "status">): StoredReport {
  return {
    id: partial.id ?? "r1",
    facilityId: partial.facilityId ?? "qpark-chinatown",
    status: partial.status,
    createdAt: partial.createdAt,
    deviceHash: partial.deviceHash ?? "hash-a",
  };
}

test("reports older than 2 hours are ignored and reports after 60 minutes fade", () => {
  assert.equal(reportWeight(121), 0);
  assert.ok(reportWeight(30) > reportWeight(70));
  const summary = aggregateFacilityReports(
    [
      report({ id: "old", status: "full", createdAt: "2026-11-10T09:00:00Z" }),
      report({ id: "faded", status: "filling_up", createdAt: "2026-11-10T10:50:00Z" }),
    ],
    NOW
  );
  assert.equal(summary?.status, "filling_up");
  assert.equal(summary?.faded, true);
  assert.equal(summary?.reportCount, 1);
  assert.equal(summary?.confidence, "Low");
});

test("conflicting reports use a recency-weighted majority from the last 30 minutes", () => {
  const summary = aggregateFacilityReports(
    [
      report({ id: "a", status: "full", createdAt: "2026-11-10T11:50:00Z", deviceHash: "h1" }),
      report({ id: "b", status: "spaces_available", createdAt: "2026-11-10T11:58:00Z", deviceHash: "h2" }),
      report({ id: "c", status: "spaces_available", createdAt: "2026-11-10T11:59:00Z", deviceHash: "h3" }),
    ],
    NOW
  );
  assert.equal(summary?.status, "spaces_available");
  assert.equal(summary?.conflicting, true);
  assert.equal(summary?.reportCount, 3);
  assert.equal(summary?.confidence, "Low");
  assert.match(summary?.text || "", /^Drivers reported: Spaces available · Low confidence/);
  assert.doesNotMatch(summary?.text || "", /live sensor/i);
});

test("one device can report a place once every 10 minutes and 20 times an hour", () => {
  const history = [
    { facilityId: "park-a", deviceHash: "dev", createdAt: "2026-11-10T11:55:00Z" },
  ];
  const blocked = checkReportRateLimit(history, { facilityId: "park-a", deviceHash: "dev" }, NOW);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, "facility_cooldown");
  assert.equal(blocked.message, "You reported this place a moment ago. You can report it again in 5 minutes.");

  const almostReady = checkReportRateLimit(
    [{ facilityId: "park-a", deviceHash: "dev", createdAt: new Date(NOW.getTime() - 9 * 60000).toISOString() }],
    { facilityId: "park-a", deviceHash: "dev" },
    NOW
  );
  assert.equal(almostReady.message, "You reported this place a moment ago. You can report it again in 1 minute.");

  const otherPlace = checkReportRateLimit(history, { facilityId: "park-b", deviceHash: "dev" }, NOW);
  assert.equal(otherPlace.ok, true);

  const hourly = Array.from({ length: 20 }, (_, index) => ({
    facilityId: `park-${index}`,
    deviceHash: "dev",
    createdAt: new Date(NOW.getTime() - (index + 1) * 60000).toISOString(),
  }));
  const capped = checkReportRateLimit(hourly, { facilityId: "park-new", deviceHash: "dev" }, NOW);
  assert.equal(capped.ok, false);
  assert.equal(capped.error, "hourly_cap");
});

test("five reports inside a minute are a burst, and forty in a day hit the daily cap", () => {
  const burstHistory = Array.from({ length: 4 }, (_, index) => ({
    facilityId: `park-${index}`,
    deviceHash: "dev",
    createdAt: new Date(NOW.getTime() - (index + 1) * 10_000).toISOString(),
  }));
  const burst = checkReportRateLimit(burstHistory, { facilityId: "park-new", deviceHash: "dev" }, NOW);
  assert.equal(burst.ok, false);
  assert.equal(burst.error, "burst");

  const day = Array.from({ length: 40 }, (_, index) => ({
    facilityId: `park-${index}`,
    deviceHash: "dev",
    createdAt: new Date(NOW.getTime() - (index + 1) * 30 * 60_000).toISOString(),
  }));
  const capped = checkReportRateLimit(day, { facilityId: "park-new", deviceHash: "dev" }, NOW);
  assert.equal(capped.ok, false);
  assert.equal(capped.error, "daily_cap");

  const yesterday = day.map((item) => ({
    ...item,
    createdAt: new Date(NOW.getTime() - 25 * 60 * 60_000).toISOString(),
  }));
  assert.equal(checkReportRateLimit(yesterday, { facilityId: "park-new", deviceHash: "dev" }, NOW).ok, true);
});

test("a report under a minute says just now", () => {
  const fresh = aggregateFacilityReports(
    [report({ status: "filling_up", createdAt: "2026-11-10T11:59:20Z" })],
    NOW
  );
  assert.match(fresh?.text || "", /Drivers reported: Filling up · Low confidence · just now · 1 report/);
  assert.doesNotMatch(fresh?.text || "", /0 min/);
  assert.equal(fresh?.confidence, "Low");
  assert.equal(fresh ? assistantReportAge(fresh) : "", "just now");
  const older = aggregateFacilityReports(
    [report({ status: "full", createdAt: "2026-11-10T11:48:00Z" })],
    NOW
  );
  assert.match(older?.text || "", /12 min ago/);
  assert.equal(older ? assistantReportAge(older) : "", "12 min ago");
});

test("report confidence follows agreement within 30 minutes and stays low when statuses mix", () => {
  const one = [
    report({ id: "only", status: "full", createdAt: "2026-11-10T11:55:00Z" }),
  ];
  assert.equal(reportConfidence(one, NOW), "Low");
  assert.equal(aggregateFacilityReports(one, NOW)?.confidence, "Low");

  const two = [
    report({ id: "a", status: "spaces_available", createdAt: "2026-11-10T11:40:00Z", deviceHash: "h1" }),
    report({ id: "b", status: "spaces_available", createdAt: "2026-11-10T11:50:00Z", deviceHash: "h2" }),
  ];
  assert.equal(reportConfidence(two, NOW), "Medium");
  assert.match(aggregateFacilityReports(two, NOW)?.text || "", /Spaces available · Medium confidence/);

  const three = [
    report({ id: "a", status: "full", createdAt: "2026-11-10T11:40:00Z", deviceHash: "h1" }),
    report({ id: "b", status: "full", createdAt: "2026-11-10T11:48:00Z", deviceHash: "h2" }),
    report({ id: "c", status: "full", createdAt: "2026-11-10T11:55:00Z", deviceHash: "h3" }),
  ];
  assert.equal(reportConfidence(three, NOW), "High");
  assert.match(aggregateFacilityReports(three, NOW)?.text || "", /Full · High confidence/);

  const mixed = [
    ...three,
    report({ id: "old-other", status: "spaces_available", createdAt: "2026-11-10T10:40:00Z", deviceHash: "h4" }),
  ];
  assert.equal(reportConfidence(mixed, NOW), "Low");
  const mixedSummary = aggregateFacilityReports(mixed, NOW);
  assert.equal(mixedSummary?.confidence, "Low");
  assert.equal(mixedSummary?.faded, false);
  assert.equal(mixedSummary?.reportCount, 4);

  const onTheBoundary = [
    report({ id: "edge", status: "full", createdAt: "2026-11-10T11:30:00Z", deviceHash: "h1" }),
    report({ id: "newer", status: "full", createdAt: "2026-11-10T11:31:00Z", deviceHash: "h2" }),
  ];
  assert.equal(reportConfidence(onTheBoundary, NOW), "Medium");
  const justOutside = [
    report({ id: "out", status: "full", createdAt: "2026-11-10T11:29:00Z", deviceHash: "h1" }),
    report({ id: "in", status: "full", createdAt: "2026-11-10T11:31:00Z", deviceHash: "h2" }),
  ];
  assert.equal(reportConfidence(justOutside, NOW), "Low");

  const agreedButStale = [
    report({ id: "s1", status: "filling_up", createdAt: "2026-11-10T10:40:00Z", deviceHash: "h1" }),
    report({ id: "s2", status: "filling_up", createdAt: "2026-11-10T10:50:00Z", deviceHash: "h2" }),
  ];
  assert.equal(reportConfidence(agreedButStale, NOW), "Low");
  assert.equal(aggregateFacilityReports(agreedButStale, NOW)?.faded, true);

  const expired = report({ id: "gone", status: "full", createdAt: "2026-11-10T09:00:00Z" });
  const withExpired = [
    report({ id: "a", status: "closed", createdAt: "2026-11-10T11:45:00Z", deviceHash: "h1" }),
    report({ id: "b", status: "closed", createdAt: "2026-11-10T11:50:00Z", deviceHash: "h2" }),
    expired,
  ];
  assert.equal(reportConfidence(withExpired, NOW), "Medium");
  assert.equal(aggregateFacilityReports([expired], NOW), null);
});

test("validation rejects unknown places, bad statuses and bad device ids", () => {
  const known = new Set(["qpark-chinatown"]);
  const deviceId = "11111111-1111-4111-8111-111111111111";
  assert.equal(validateReportRequest({ facilityId: "missing", status: "full", deviceId }, known).ok, false);
  assert.equal(validateReportRequest({ facilityId: "qpark-chinatown", status: "invented", deviceId }, known).ok, false);
  assert.equal(validateReportRequest({ facilityId: "qpark-chinatown", status: "full", deviceId: "not-a-uuid" }, known).ok, false);
  const ok = validateReportRequest({ facilityId: "qpark-chinatown", status: "full", deviceId }, known);
  assert.equal(ok.ok, true);
});
