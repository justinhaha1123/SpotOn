import assert from "node:assert/strict";
import { test } from "node:test";
import { firstForwardedAddress, IpReportLimiter } from "./ipLimit.ts";

const NOW = new Date("2026-11-10T12:00:00.000Z");

test("the client address is the first forwarded hop and is not required", () => {
  assert.equal(firstForwardedAddress("203.0.113.8, 10.0.0.4", "10.0.0.4"), "203.0.113.8");
  assert.equal(firstForwardedAddress(["203.0.113.9, 10.0.0.1"], undefined), "203.0.113.9");
  assert.equal(firstForwardedAddress(undefined, "10.0.0.8"), "10.0.0.8");
  assert.equal(firstForwardedAddress("   ", ""), null);
});

test("one IP hash shares the burst, place, and daily limits and the raw address is not kept", () => {
  const limiter = new IpReportLimiter();
  const hash = "hash-of-address";
  for (let index = 0; index < 4; index += 1) {
    const at = new Date(NOW.getTime() - (4 - index) * 10_000);
    assert.equal(limiter.check(hash, `park-${index}`, at).ok, true);
    limiter.record(hash, `park-${index}`, at);
  }
  const burst = limiter.check(hash, "park-new", NOW);
  assert.equal(burst.ok, false);
  assert.equal(burst.error, "burst");
  assert.doesNotMatch(burst.message || "", /203\.0\.113/);
  assert.equal(JSON.stringify(limiter).includes("203.0.113"), false);

  const later = new Date(NOW.getTime() + 5 * 60_000);
  assert.equal(limiter.check(hash, "park-3", later).error, "facility_cooldown");
  assert.equal(limiter.check(hash, "park-fresh", later).ok, true);
});
