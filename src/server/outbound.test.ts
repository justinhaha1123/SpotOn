import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { fetchBoundedText, OutboundError, readBoundedText, withTimeout } from "./outbound.ts";

test("a hanging upstream is aborted by the outbound timeout", async () => {
  const server = createServer(() => {
    // Leave the request open.
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const started = Date.now();
  await assert.rejects(
    () => fetchBoundedText(`http://127.0.0.1:${port}/hang`, { timeoutMs: 80, maxBytes: 1000 }),
    (err: unknown) => err instanceof Error
  );
  assert.ok(Date.now() - started < 1000);
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

test("a response larger than the byte cap is rejected", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("x".repeat(50));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await assert.rejects(
    () => fetchBoundedText(`http://127.0.0.1:${port}/big`, { timeoutMs: 1000, maxBytes: 10 }),
    (err: unknown) => err instanceof OutboundError
  );
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

test("withTimeout rejects a promise that never settles", async () => {
  const started = Date.now();
  await assert.rejects(() => withTimeout(new Promise(() => {}), 40, "deadline"), /deadline/);
  assert.ok(Date.now() - started < 500);
});

test("readBoundedText accepts a body inside the cap", async () => {
  const response = new Response("ok");
  assert.equal(await readBoundedText(response, 10), "ok");
});
