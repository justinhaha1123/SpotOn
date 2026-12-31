import { checkReportRateLimit, reportAgeMinutes, type RateLimitDecision } from "./logic.js";

export interface IpLimitEntry {
  facilityId: string;
  createdAt: string;
}

/** First hop of X-Forwarded-For, otherwise the socket address. Empty when neither is present. */
export function firstForwardedAddress(header: string | string[] | undefined, socketAddress?: string): string | null {
  const raw = Array.isArray(header) ? header[0] : header;
  const forwarded = raw?.split(",")[0]?.trim() ?? "";
  const candidate = forwarded || socketAddress?.trim() || "";
  if (!candidate) return null;
  return candidate.slice(0, 80);
}

/**
 * Same report rules as a device, keyed by a hash of the client address.
 * The raw address is not stored. This memory is per server process.
 */
const IP_LIMIT_KEYS = 5000;

export class IpReportLimiter {
  private history = new Map<string, IpLimitEntry[]>();

  check(ipHash: string, facilityId: string, now = new Date()): RateLimitDecision {
    const kept = this.prune(ipHash, now);
    return checkReportRateLimit(
      kept.map((entry) => ({ facilityId: entry.facilityId, deviceHash: ipHash, createdAt: entry.createdAt })),
      { facilityId, deviceHash: ipHash },
      now
    );
  }

  record(ipHash: string, facilityId: string, now = new Date()): void {
    const list = this.prune(ipHash, now);
    list.push({ facilityId, createdAt: now.toISOString() });
    this.history.set(ipHash, list);
  }

  private prune(ipHash: string, now: Date): IpLimitEntry[] {
    const list = (this.history.get(ipHash) ?? []).filter((entry) => reportAgeMinutes(entry.createdAt, now) <= 24 * 60);
    if (list.length === 0) this.history.delete(ipHash);
    else this.history.set(ipHash, list);
    while (this.history.size > IP_LIMIT_KEYS) {
      const oldest = this.history.keys().next().value;
      if (oldest == null) break;
      this.history.delete(oldest);
    }
    return list;
  }
}
