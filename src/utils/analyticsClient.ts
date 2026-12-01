/** Fire-and-forget daily counter. The body is only the event name. */
export function recordAnalytics(event: "page_view" | "search"): void {
  fetch("/api/analytics", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ event }),
    keepalive: true,
  }).catch(() => undefined);
}
