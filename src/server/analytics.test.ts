import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ANALYTICS_FIELDS,
  adminTokenDecision,
  bearerToken,
  emptyTotals,
  londonDateKey,
  memoryAnalytics,
  parseClientAnalyticsEvent,
  totalsFromFields,
} from "./analytics.ts";

test("London dates stay on the London calendar across BST", () => {
  assert.equal(londonDateKey(new Date("2026-12-01T00:30:00.000Z")), "2026-12-01");
  assert.equal(londonDateKey(new Date("2026-07-01T23:30:00.000Z")), "2026-07-02");
});

test("the admin token is required and is not echoed by a mismatch", () => {
  assert.equal(adminTokenDecision(undefined, ""), "missing");
  assert.equal(adminTokenDecision(undefined, "   "), "missing");
  assert.equal(adminTokenDecision("correct-token-value", "correct-token-value"), "ok");
  assert.equal(adminTokenDecision("wrong-token-value", "correct-token-value"), "rejected");
  assert.equal(adminTokenDecision("short", "correct-token-value"), "rejected");
  assert.equal(bearerToken("Bearer correct-token-value"), "correct-token-value");
  assert.equal(bearerToken("bearer correct-token-value"), "correct-token-value");
  assert.equal(bearerToken("Basic abc"), undefined);
});

test("daily counters increment one event and ignore any other fields", async () => {
  const sink = memoryAnalytics();
  const date = "2026-12-01";
  await sink.increment(date, "page_view");
  await sink.increment(date, "page_view");
  await sink.increment(date, "search");
  await sink.increment(date, "report_submission");
  await sink.increment(date, "on_street_lookup");
  const totals = await sink.read(date);
  assert.deepEqual(totals, {
    date,
    pageViews: 2,
    searches: 1,
    reportSubmissions: 1,
    onStreetLookups: 1,
  });
  assert.deepEqual(await sink.read("2026-12-02"), emptyTotals("2026-12-02"));

  const parsed = totalsFromFields(date, {
    pageViews: 4,
    searches: "nope",
    query: "goodge street",
    ip: "203.0.113.9",
    deviceId: "secret",
  });
  assert.deepEqual(parsed, { ...emptyTotals(date), pageViews: 4 });
  assert.equal(JSON.stringify(parsed).includes("goodge"), false);
  assert.equal(Object.keys(ANALYTICS_FIELDS).sort().join(), "on_street_lookup,page_view,report_submission,search");
});

test("the browser can record a page view or a search and nothing else", () => {
  assert.equal(parseClientAnalyticsEvent("page_view"), "page_view");
  assert.equal(parseClientAnalyticsEvent("search"), "search");
  assert.equal(parseClientAnalyticsEvent("report_submission"), null);
  assert.equal(parseClientAnalyticsEvent("on_street_lookup"), null);
  assert.equal(parseClientAnalyticsEvent({ query: "goodge" }), null);
});
