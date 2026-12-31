import { timingSafeEqual } from "crypto";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, type Firestore } from "firebase-admin/firestore";
import { resolveFirestoreSettings } from "./reports/firestoreStore.js";
import { publicStoreError } from "./reports/openStore.js";
import { withTimeout } from "./outbound.js";

/** Daily totals only. Field names are counts, never a person, place, or query. */
export const ANALYTICS_FIELDS = {
  page_view: "pageViews",
  search: "searches",
  report_submission: "reportSubmissions",
  on_street_lookup: "onStreetLookups",
} as const;

export type AnalyticsEvent = keyof typeof ANALYTICS_FIELDS;
export type AnalyticsField = (typeof ANALYTICS_FIELDS)[AnalyticsEvent];

/** Events the browser may send. Reports and on-street lookups are counted on the server. */
export const CLIENT_ANALYTICS_EVENTS = ["page_view", "search"] as const;
export type ClientAnalyticsEvent = (typeof CLIENT_ANALYTICS_EVENTS)[number];

export const ANALYTICS_COLLECTION = "analyticsDaily";

export interface DailyTotals {
  date: string;
  pageViews: number;
  searches: number;
  reportSubmissions: number;
  onStreetLookups: number;
}

export interface AnalyticsSink {
  increment(date: string, event: AnalyticsEvent): Promise<void>;
  read(date: string): Promise<DailyTotals>;
}

export interface AnalyticsHandle {
  configured: boolean;
  reason?: string;
  sink: AnalyticsSink;
}

export function londonDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function emptyTotals(date: string): DailyTotals {
  return { date, pageViews: 0, searches: 0, reportSubmissions: 0, onStreetLookups: 0 };
}

export function totalsFromFields(date: string, data: Record<string, unknown> | undefined): DailyTotals {
  const totals = emptyTotals(date);
  if (!data) return totals;
  for (const field of Object.values(ANALYTICS_FIELDS)) {
    const value = data[field];
    totals[field] = typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
  return totals;
}

export function parseClientAnalyticsEvent(value: unknown): ClientAnalyticsEvent | null {
  return CLIENT_ANALYTICS_EVENTS.includes(value as ClientAnalyticsEvent) ? (value as ClientAnalyticsEvent) : null;
}

export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

/** Compare the presented secret with ADMIN_TOKEN. The values are not logged. */
export function adminTokenDecision(presented: string | undefined, expected: string | undefined): "missing" | "ok" | "rejected" {
  const secret = typeof expected === "string" ? expected.trim() : "";
  if (!secret) return "missing";
  const given = typeof presented === "string" ? presented.trim() : "";
  const left = Buffer.from(given);
  const right = Buffer.from(secret);
  if (left.length !== right.length || left.length === 0) return "rejected";
  return timingSafeEqual(left, right) ? "ok" : "rejected";
}

export function memoryAnalytics(): AnalyticsSink {
  const days = new Map<string, DailyTotals>();
  return {
    async increment(date, event) {
      const current = days.get(date) ?? emptyTotals(date);
      current[ANALYTICS_FIELDS[event]] += 1;
      days.set(date, { ...current });
    },
    async read(date) {
      return days.get(date) ?? emptyTotals(date);
    },
  };
}

const noopAnalytics: AnalyticsSink = {
  async increment() {},
  async read(date) {
    return emptyTotals(date);
  },
};

function firestoreAnalytics(db: Firestore): AnalyticsSink {
  return {
    async increment(date, event) {
      const field = ANALYTICS_FIELDS[event];
      await withTimeout(
        db.collection(ANALYTICS_COLLECTION).doc(date).set(
          { [field]: FieldValue.increment(1) },
          { merge: true }
        ),
        4000,
        "Analytics write timed out"
      );
    },
    async read(date) {
      const snap = await withTimeout(
        db.collection(ANALYTICS_COLLECTION).doc(date).get(),
        4000,
        "Analytics read timed out"
      );
      return totalsFromFields(date, snap.exists ? (snap.data() as Record<string, unknown>) : undefined);
    },
  };
}

function appForSettings(env: NodeJS.ProcessEnv): Firestore {
  const settings = resolveFirestoreSettings(env);
  if (settings.mode === "unconfigured") {
    throw new Error(settings.reason);
  }
  if (getApps().length === 0) {
    if (settings.mode === "service-account") {
      initializeApp({
        credential: cert({
          projectId: settings.projectId,
          clientEmail: settings.clientEmail,
          privateKey: settings.privateKey,
        }),
        projectId: settings.projectId,
      });
    } else {
      initializeApp({
        credential: applicationDefault(),
        ...(settings.projectId ? { projectId: settings.projectId } : {}),
      });
    }
  }
  return getFirestore("(default)");
}

let opened: Promise<AnalyticsHandle> | null = null;

export function resetAnalyticsForTests(): void {
  opened = null;
}

export function openAnalytics(env: NodeJS.ProcessEnv = process.env): Promise<AnalyticsHandle> {
  if (!opened) {
    opened = (async () => {
      const settings = resolveFirestoreSettings(env);
      if (settings.mode === "unconfigured") {
        return { configured: false, reason: settings.reason, sink: noopAnalytics };
      }
      try {
        return { configured: true, sink: firestoreAnalytics(appForSettings(env)) };
      } catch (err) {
        return { configured: false, reason: publicStoreError(err), sink: noopAnalytics };
      }
    })();
  }
  return opened;
}
