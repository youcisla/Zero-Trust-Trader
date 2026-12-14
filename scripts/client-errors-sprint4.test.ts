import assert from "node:assert";
import test from "node:test";
import {
  buildClientErrorReport,
  createClientErrorReporter,
  isAcceptedClientErrorContentType,
  MAX_CLIENT_ERROR_BYTES,
  MAX_CLIENT_ERROR_MESSAGE,
  MAX_REPORTS_PER_SESSION,
  parseClientErrorReport,
  readClientErrorBodyCapped,
  sanitizeClientErrorPath,
  type ClientErrorReport,
} from "../src/lib/client-errors";

// OBS-05 / UX-09 slice. Credential-shaped strings are assembled at
// runtime so no secret-shaped fixture ever lands in the repo.

const fakeCredential = ["Bear", "er ", "x".repeat(24)].join("");
const fakePair = ["tok", "en=", "y".repeat(24)].join("");
const fakeEmail = ["someone", "@", "example.com"].join("");

test("report carries no stack, query string, email or credential shapes", () => {
  const err = Object.assign(
    new Error(
      `fetch https://example.com/callback?next=/portfolio failed for ${fakeEmail} with ${fakeCredential} and ${fakePair}`,
    ),
    { name: "TypeError", digest: "123456" },
  );
  const report = buildClientErrorReport(err, {
    boundary: "route",
    path: "/decide/AAPL?connected=1#frag",
  });
  const serialised = JSON.stringify(report);
  assert.equal(report.kind, "render");
  assert.equal(report.path, "/decide/AAPL");
  assert.equal(report.digest, "123456");
  assert.ok(!serialised.includes("example.com"), serialised);
  assert.ok(!serialised.includes("x".repeat(24)), serialised);
  assert.ok(!serialised.includes("y".repeat(24)), serialised);
  assert.ok(!serialised.includes("connected=1"), serialised);
  assert.ok(!("stack" in report));
});

test("chunk failures are classified and messages are bounded", () => {
  const err = Object.assign(new Error(`Loading chunk 9 failed ${"z".repeat(500)}`), {
    name: "ChunkLoadError",
  });
  const report = buildClientErrorReport(err, { boundary: "global", path: "/" });
  assert.equal(report.kind, "chunk_load");
  assert.ok(report.message.length <= MAX_CLIENT_ERROR_MESSAGE + 1);
  assert.ok(JSON.stringify(report).length <= MAX_CLIENT_ERROR_BYTES);
});

test("invalid digests and unsafe paths are dropped, not echoed", () => {
  const report = buildClientErrorReport(
    Object.assign(new Error("boom"), { digest: "not a digest!" }),
    { boundary: "route", path: "https://example.com/portfolio" },
  );
  assert.equal(report.digest, null);
  assert.equal(report.path, "/");
  assert.equal(sanitizeClientErrorPath("//example.com/x"), "/");
  assert.equal(sanitizeClientErrorPath(`/x/${"a".repeat(40)}`), "/x/[redacted]");
  assert.equal(sanitizeClientErrorPath(undefined), "/");
});

test("server parse allowlists fields and re-sanitises untrusted input", () => {
  const parsed = parseClientErrorReport({
    kind: "render",
    boundary: "route",
    name: "TypeError",
    message: `failed for ${fakeEmail} ${fakePair}`,
    digest: "abc123",
    path: "/risk?x=1",
    account_id: "should-be-dropped",
    stack: "should-be-dropped",
  });
  assert.ok(parsed);
  assert.equal(parsed.path, "/risk");
  assert.ok(!JSON.stringify(parsed).includes("should-be-dropped"));
  assert.ok(!JSON.stringify(parsed).includes("example.com"));
  assert.ok(!JSON.stringify(parsed).includes("y".repeat(24)));
});

test("server parse rejects non-reports", () => {
  for (const bad of [
    null,
    "boom",
    [],
    { kind: "other", boundary: "route", name: "E", message: "m" },
    { kind: "render", boundary: "elsewhere", name: "E", message: "m" },
    { kind: "render", boundary: "route", name: 42, message: "m" },
    { kind: "render", boundary: "route", name: "E" },
  ]) {
    assert.equal(parseClientErrorReport(bad), null, JSON.stringify(bad));
  }
});

test("reporter dedupes repeats and caps reports per session", () => {
  const sent: ClientErrorReport[] = [];
  let now = 1_000_000;
  const report = createClientErrorReporter((r) => sent.push(r), () => now);
  assert.equal(report(new Error("boom"), "route", "/"), true);
  assert.equal(report(new Error("boom"), "route", "/"), false, "deduped in window");
  now += 61_000;
  assert.equal(report(new Error("boom"), "route", "/"), true, "allowed after window");
  for (let i = 0; i < MAX_REPORTS_PER_SESSION; i++) {
    report(new Error(`distinct ${i}`), "route", "/");
  }
  assert.equal(sent.length, MAX_REPORTS_PER_SESSION, "hard session cap");
});

test("path segments: token/id shapes redacted, route names and tickers kept", () => {
  // Opaque values assembled at runtime; nothing secret-shaped in repo.
  const opaque = ["a1", "b2", "c3", "d4", "e5"].join("").repeat(2); // 20 mixed chars
  const hexId = ["0123456789", "abcdef"].join("");
  const uuid = ["123e4567", "e89b", "42d3", "a456", "426614174000"].join("-");
  assert.equal(sanitizeClientErrorPath(`/x/${opaque}`), "/x/[redacted]");
  assert.equal(
    sanitizeClientErrorPath(`/x/${["a1", "b2", "c3", "d4", "e5", "f6"].join("")}`),
    "/x/[redacted]",
  );
  assert.equal(sanitizeClientErrorPath(`/reset/${"q".repeat(10)}`), "/reset/[redacted]");
  assert.equal(sanitizeClientErrorPath(`/invite/${"q".repeat(8)}/accept`),
    "/invite/[redacted]/accept");
  assert.equal(sanitizeClientErrorPath(`/${fakeEmail}/settings`), "/[redacted]/settings");
  assert.equal(sanitizeClientErrorPath(`/orders/${hexId}`), "/orders/[redacted]");
  assert.equal(sanitizeClientErrorPath(`/orders/${uuid}`), "/orders/[redacted]");
  assert.equal(sanitizeClientErrorPath(`/orders/${"7".repeat(10)}`), "/orders/[redacted]");
  // Ordinary app paths survive untouched.
  assert.equal(sanitizeClientErrorPath("/decide/AAPL"), "/decide/AAPL");
  assert.equal(sanitizeClientErrorPath("/decide/BRK.B"), "/decide/BRK.B");
  assert.equal(sanitizeClientErrorPath("/mentions-legales"), "/mentions-legales");
  assert.equal(sanitizeClientErrorPath("/markets"), "/markets");
});

test("content-type: application/json only, parameters allowed", () => {
  assert.ok(isAcceptedClientErrorContentType("application/json"));
  assert.ok(isAcceptedClientErrorContentType("application/json; charset=utf-8"));
  assert.ok(isAcceptedClientErrorContentType("Application/JSON"));
  assert.ok(!isAcceptedClientErrorContentType("text/plain"));
  assert.ok(!isAcceptedClientErrorContentType("application/x-www-form-urlencoded"));
  assert.ok(!isAcceptedClientErrorContentType("multipart/form-data; boundary=x"));
  assert.ok(!isAcceptedClientErrorContentType(null));
  assert.ok(!isAcceptedClientErrorContentType(""));
});

function streamedRequest(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
  onCancel?: () => void,
): Request {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]);
      else controller.close();
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Request("https://example.test/api/client-errors", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    // Node requires duplex for stream bodies; browsers infer it.
    duplex: "half",
  } as RequestInit);
}

test("body cap: chunked stream over the cap is cancelled before parsing", async () => {
  let cancelled = false;
  const chunk = new TextEncoder().encode("x".repeat(1024));
  // No content-length at all (chunked): 3 KiB against a 2 KiB cap.
  const req = streamedRequest([chunk, chunk, chunk], {}, () => { cancelled = true; });
  assert.equal(req.headers.get("content-length"), null);
  assert.equal(await readClientErrorBodyCapped(req), null);
  assert.ok(cancelled, "stream cancelled as soon as the cap was exceeded");
});

test("body cap: a lying content-length does not bypass the actual byte cap", async () => {
  const chunk = new TextEncoder().encode("x".repeat(1024));
  const req = streamedRequest([chunk, chunk, chunk], { "content-length": "2" });
  assert.equal(await readClientErrorBodyCapped(req), null);
  // Declared over the cap: rejected without reading.
  const declared = streamedRequest([chunk], {
    "content-length": String(MAX_CLIENT_ERROR_BYTES + 1),
  });
  assert.equal(await readClientErrorBodyCapped(declared), null);
});

test("body cap: under-cap bodies pass, multibyte counts as bytes", async () => {
  const ok = streamedRequest([new TextEncoder().encode('{"ok":true}')]);
  assert.equal(await readClientErrorBodyCapped(ok), '{"ok":true}');
  // 1500 two-byte chars = 3000 bytes > cap, though chars alone would fit.
  const wide = streamedRequest([new TextEncoder().encode("é".repeat(1500))]);
  assert.equal(await readClientErrorBodyCapped(wide), null);
});

test("a throwing sender never breaks the error boundary", () => {
  const report = createClientErrorReporter(() => {
    throw new Error("beacon unavailable");
  });
  assert.equal(report(new Error("boom"), "global", "/"), false);
});
