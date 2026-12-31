/** Shared limits for outbound HTTP. A hung or oversized upstream must not pin the process. */

export const OUTBOUND_TIMEOUT_MS = 4000;
export const OUTBOUND_MAX_BYTES = 1_500_000;

export class OutboundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutboundError";
  }
}

export function outboundSignal(timeoutMs = OUTBOUND_TIMEOUT_MS, parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!parent) return timeout;
  return AbortSignal.any([timeout, parent]);
}

/** Read a response body and abort once it passes maxBytes. */
export async function readBoundedText(res: Response, maxBytes = OUTBOUND_MAX_BYTES): Promise<string> {
  const declared = Number(res.headers.get("content-length") || "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new OutboundError(`response larger than ${maxBytes} bytes`);
  }
  if (!res.body) {
    const text = await res.text();
    if (text.length > maxBytes) throw new OutboundError(`response larger than ${maxBytes} bytes`);
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new OutboundError(`response larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

export async function fetchBoundedText(
  url: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {}
): Promise<{ status: number; ok: boolean; text: string }> {
  const { timeoutMs = OUTBOUND_TIMEOUT_MS, maxBytes = OUTBOUND_MAX_BYTES, signal, ...rest } = init;
  const res = await fetch(url, { ...rest, signal: outboundSignal(timeoutMs, signal ?? undefined) });
  const text = await readBoundedText(res, maxBytes);
  return { status: res.status, ok: res.ok, text };
}

export async function fetchBoundedJson<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {}
): Promise<T> {
  const result = await fetchBoundedText(url, init);
  if (!result.ok) throw new OutboundError(`HTTP ${result.status}`);
  return JSON.parse(result.text) as T;
}

/** Resolve when work finishes, or reject when the deadline passes. The timer is always cleared. */
export async function withTimeout<T>(work: Promise<T>, ms: number, label = "timed out"): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
