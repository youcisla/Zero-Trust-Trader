// Sprint 4 slice B — security SEC-11 / SEC-14 / REG-14.
//  SEC-11: CSP Report-Only violations are reported to /api/csp-report;
//          the handler guards method/content-type/size, rate-limits,
//          and logs only allowlisted, sanitised fields.
//  SEC-14/REG-14: deterministic CycloneDX SBOM from package-lock.json
//          (scripts/generate-sbom.mjs, zero new dependencies).
// Fixtures use plain marker strings only — nothing secret-shaped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  MAX_CSP_REPORT_BYTES,
  MAX_CSP_REPORTS_PER_REQUEST,
  handleCspReport,
  isAcceptedCspContentType,
  sanitiseCspReports,
  sanitiseReportUrl,
} from "../src/lib/csp-report.ts";
// @ts-expect-error plain .mjs module, scripts/ is outside typecheck
import { buildSbom as buildSbomRaw, npmPurl, serialiseSbom } from "./generate-sbom.mjs";

type SbomComponent = {
  "bom-ref": string;
  name: string;
  version: string;
  purl: string;
  scope: string;
  licenses?: unknown;
  hashes?: unknown;
  externalReferences?: { type: string; url: string }[];
  properties: { name: string; value: string }[];
};
type Sbom = {
  bomFormat: string;
  specVersion: string;
  metadata: { component: { name: string } };
  components: SbomComponent[];
  dependencies: { ref: string; dependsOn: string[] }[];
};
const buildSbom = buildSbomRaw as (lock: unknown) => Sbom;

const MARKER = "marker-should-not-appear";

function reportRequest(body: string, init: RequestInit = {}): Request {
  return new Request("https://example.test/api/csp-report", {
    method: "POST",
    headers: { "content-type": "application/csp-report" },
    body,
    ...init,
  });
}

const legacyBody = JSON.stringify({
  "csp-report": {
    "document-uri": `https://example.test/markets?next=${MARKER}#frag`,
    "blocked-uri": `https://cdn.example.test/lib.js?next=${MARKER}`,
    "effective-directive": "script-src-elem",
    "violated-directive": "script-src",
    disposition: "report",
    "status-code": 200,
    "script-sample": MARKER,
    "original-policy": MARKER,
    referrer: `https://example.test/?next=${MARKER}`,
  },
});

// ------------------------------------------------------------- SEC-11

test("legacy report-uri payload: 204 and one sanitised log line", async () => {
  const lines: string[] = [];
  const outcome = await handleCspReport(reportRequest(legacyBody), {
    sink: (line) => lines.push(line),
    checkRateLimit: () => ({ ok: true, retryAfterSec: 0 }),
  });
  assert.equal(outcome.status, 204);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(MARKER), "marker leaked into log line");
  const logged = JSON.parse(lines[0]);
  assert.equal(logged.event, "csp.violation");
  assert.equal(logged.effective_directive, "script-src-elem");
  assert.equal(logged.disposition, "report");
  assert.equal(logged.document_uri, "https://example.test/markets");
  assert.equal(logged.blocked_uri, "https://cdn.example.test/lib.js");
  assert.equal(logged.status_code, 200);
});

test("Reporting API payload: camelCase fields sanitised the same way", async () => {
  const lines: string[] = [];
  const body = JSON.stringify([
    {
      type: "csp-violation",
      url: `https://example.test/?next=${MARKER}`,
      body: {
        documentURL: "https://example.test/risk",
        blockedURL: "inline",
        effectiveDirective: "script-src",
        disposition: "report",
        sourceFile: `https://example.test/app.js?next=${MARKER}`,
        lineNumber: 12,
        columnNumber: 3,
        sample: MARKER,
      },
    },
    { type: "deprecation", body: { id: MARKER } },
  ]);
  const outcome = await handleCspReport(
    reportRequest(body, { headers: { "content-type": "application/reports+json" } }),
    { sink: (line) => lines.push(line), checkRateLimit: () => ({ ok: true, retryAfterSec: 0 }) },
  );
  assert.equal(outcome.status, 204);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(MARKER));
  const logged = JSON.parse(lines[0]);
  assert.equal(logged.blocked_uri, "inline");
  assert.equal(logged.source_file, "https://example.test/app.js");
  assert.equal(logged.line_number, 12);
});

test("method, content-type, size and shape guards fail closed", async () => {
  const deps = { sink: () => undefined, checkRateLimit: () => ({ ok: true, retryAfterSec: 0 }) };
  assert.equal(
    (await handleCspReport(reportRequest(legacyBody, { method: "GET", body: undefined }), deps))
      .status,
    405,
  );
  assert.equal(
    (
      await handleCspReport(
        reportRequest(legacyBody, { headers: { "content-type": "text/plain" } }),
        deps,
      )
    ).status,
    415,
  );
  const oversized = "x".repeat(MAX_CSP_REPORT_BYTES + 1);
  assert.equal((await handleCspReport(reportRequest(oversized), deps)).status, 413);
  assert.equal((await handleCspReport(reportRequest("not json"), deps)).status, 400);
  assert.equal((await handleCspReport(reportRequest('{"hello":1}'), deps)).status, 400);
  assert.equal(
    (await handleCspReport(reportRequest('[{"type":"deprecation","body":{}}]'), deps)).status,
    400,
  );
});

test("rate limit: injected limiter yields 429 + Retry-After", async () => {
  const outcome = await handleCspReport(reportRequest(legacyBody), {
    sink: () => undefined,
    checkRateLimit: () => ({ ok: false, retryAfterSec: 42 }),
  });
  assert.equal(outcome.status, 429);
  assert.equal(outcome.headers["Retry-After"], "42");
});

test("rate limit: default per-IP limiter eventually trips", async () => {
  let last = 0;
  for (let i = 0; i < 70; i += 1) {
    const req = reportRequest(legacyBody, {
      headers: {
        "content-type": "application/csp-report",
        "x-forwarded-for": "203.0.113.99",
      },
    });
    last = (await handleCspReport(req, { sink: () => undefined })).status;
    if (last === 429) break;
  }
  assert.equal(last, 429);
});

test("report count is bounded per request, extras counted not logged", async () => {
  const lines: string[] = [];
  const entry = {
    type: "csp-violation",
    body: { effectiveDirective: "img-src", blockedURL: "https://cdn.example.test/x.png" },
  };
  const body = JSON.stringify(Array.from({ length: 8 }, () => entry));
  const outcome = await handleCspReport(
    reportRequest(body, { headers: { "content-type": "application/reports+json" } }),
    { sink: (line) => lines.push(line), checkRateLimit: () => ({ ok: true, retryAfterSec: 0 }) },
  );
  assert.equal(outcome.status, 204);
  assert.equal(lines.length, MAX_CSP_REPORTS_PER_REQUEST);
  assert.equal(JSON.parse(lines[0]).reports_dropped, 8 - MAX_CSP_REPORTS_PER_REQUEST);
});

test("sanitiser drops unparseable/odd values instead of echoing them", () => {
  assert.equal(sanitiseReportUrl(`data:text/html,${MARKER}`), "data:");
  assert.equal(sanitiseReportUrl("blob:https://example.test/abc"), "blob:");
  assert.equal(sanitiseReportUrl("not a url"), null);
  assert.equal(sanitiseReportUrl(42), null);
  const { reports } = sanitiseCspReports({
    "csp-report": {
      "effective-directive": `script-src; ${MARKER}`,
      disposition: "something-else",
      "status-code": 9999,
      "line-number": -1,
    },
  });
  // Punctuation-bearing directive is not echoed at all.
  assert.equal(reports[0].effective_directive, "unknown");
  // …but a violated-directive carrying its value yields the directive.
  const violated = sanitiseCspReports({
    "csp-report": { "violated-directive": "script-src 'self'" },
  });
  assert.equal(violated.reports[0].effective_directive, "script-src");
  assert.equal(reports[0].disposition, null);
  assert.equal(reports[0].status_code, null);
  assert.equal(reports[0].line_number, null);
});

test("CSP report URLs: token-shaped path segments are redacted", async () => {
  // Opaque values assembled at runtime; nothing secret-shaped in repo.
  const opaque = ["a1", "b2", "c3", "d4", "e5"].join("").repeat(2); // 20 mixed chars
  const email = ["someone", "@", "example.com"].join("");
  assert.equal(
    sanitiseReportUrl(`https://example.test/reset/${opaque}`),
    "https://example.test/reset/[redacted]",
  );
  assert.equal(
    sanitiseReportUrl(`https://example.test/invite/${"q".repeat(8)}/accept`),
    "https://example.test/invite/[redacted]/accept",
  );
  assert.equal(
    sanitiseReportUrl(`https://example.test/${email}/settings`),
    "https://example.test/[redacted]/settings",
  );
  assert.equal(
    sanitiseReportUrl(`https://example.test/x/${opaque}/y?next=${MARKER}`),
    "https://example.test/x/[redacted]/y",
  );
  // Ordinary document/blocked/source paths stay readable.
  assert.equal(sanitiseReportUrl("https://example.test/markets"),
    "https://example.test/markets");
  assert.equal(sanitiseReportUrl("https://example.test/decide/AAPL"),
    "https://example.test/decide/AAPL");
  assert.equal(sanitiseReportUrl("https://cdn.example.test/lib.js"),
    "https://cdn.example.test/lib.js");
  // End to end: the token in a document-uri path never reaches the log.
  const lines: string[] = [];
  const body = JSON.stringify({
    "csp-report": {
      "document-uri": `https://example.test/reset/${opaque}`,
      "blocked-uri": "inline",
      "effective-directive": "script-src",
      disposition: "report",
    },
  });
  const outcome = await handleCspReport(reportRequest(body), {
    sink: (line) => lines.push(line),
    checkRateLimit: () => ({ ok: true, retryAfterSec: 0 }),
  });
  assert.equal(outcome.status, 204);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(opaque), "path token leaked into log line");
  assert.equal(JSON.parse(lines[0]).document_uri,
    "https://example.test/reset/[redacted]");
});

test("content-type guard accepts browser report types with parameters", () => {
  assert.ok(isAcceptedCspContentType("application/csp-report"));
  assert.ok(isAcceptedCspContentType("application/reports+json; charset=utf-8"));
  assert.ok(isAcceptedCspContentType("Application/JSON"));
  assert.ok(!isAcceptedCspContentType("text/plain"));
  assert.ok(!isAcceptedCspContentType(null));
});

test("next.config.ts wires report-uri/report-to into Report-Only only", () => {
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.ok(config.includes('"report-uri /api/csp-report"'));
  assert.ok(config.includes('"report-to csp-endpoint"'));
  assert.ok(config.includes('csp-endpoint="/api/csp-report"'));
  // Enforced policy stays minimal and report-free (promotion is a
  // separate, evidence-based step).
  const enforced = config.match(/key: "Content-Security-Policy",\s+value: "([^"]+)"/);
  assert.ok(enforced && !enforced[1].includes("report-"));
});

// -------------------------------------------------- SEC-14 / REG-14 SBOM

function syntheticLock() {
  const integrity = `sha512-${Buffer.from("abcd", "utf8").toString("base64")}`;
  return {
    name: "demo-app",
    version: "1.2.3",
    lockfileVersion: 3,
    packages: {
      "": {
        name: "demo-app",
        version: "1.2.3",
        dependencies: { "@scope/lib": "^2.0.0", plain: "^1.0.0" },
        devDependencies: { tool: "^3.0.0" },
      },
      "node_modules/@scope/lib": {
        version: "2.0.1",
        resolved: `https://registry.example.test/lib.tgz?next=${MARKER}`,
        integrity,
        license: "MIT",
        dependencies: { plain: "^1.0.0" },
      },
      "node_modules/plain": { version: "1.0.0", license: "(MIT OR Apache-2.0)" },
      "node_modules/tool": {
        version: "3.0.0",
        dev: true,
        license: "ISC",
        dependencies: { plain: "^1.0.0" },
        peerDependencies: { "@scope/lib": "^2.0.0" },
      },
      // Same plain@1.0.0 nested again: must group into one component.
      "node_modules/tool/node_modules/plain": {
        version: "1.0.0",
        dev: true,
        license: "(MIT OR Apache-2.0)",
      },
    },
  };
}

test("SBOM: CycloneDX shape, purls, hashes, licences, scopes", () => {
  const sbom = buildSbom(syntheticLock());
  assert.equal(sbom.bomFormat, "CycloneDX");
  assert.equal(sbom.specVersion, "1.5");
  assert.equal(sbom.metadata.component.name, "demo-app");
  assert.equal(npmPurl("@scope/lib", "2.0.1"), "pkg:npm/%40scope/lib@2.0.1");

  const byName = new Map(sbom.components.map((c) => [c.name, c]));
  assert.equal(sbom.components.length, 3, "duplicate installs grouped");
  const lib = byName.get("@scope/lib");
  assert.equal(lib["bom-ref"], "pkg:npm/%40scope/lib@2.0.1");
  assert.deepEqual(lib.licenses, [{ license: { id: "MIT" } }]);
  assert.deepEqual(lib.hashes, [
    { alg: "SHA-512", content: Buffer.from("abcd", "utf8").toString("hex") },
  ]);
  assert.equal(lib.scope, "required");
  assert.ok(!JSON.stringify(sbom).includes(MARKER), "resolved query leaked");
  assert.equal(
    lib.externalReferences[0].url,
    "https://registry.example.test/lib.tgz",
  );
  assert.deepEqual(byName.get("plain").licenses, [
    { expression: "(MIT OR Apache-2.0)" },
  ]);
  // plain is required at root even though a dev copy is nested.
  assert.equal(byName.get("plain").scope, "required");
  assert.ok(
    byName.get("plain").properties[0].value.includes("node_modules/tool/node_modules/plain"),
  );
  assert.equal(byName.get("tool").scope, "excluded");
});

test("SBOM: dependency graph resolves through the lockfile tree", () => {
  const sbom = buildSbom(syntheticLock());
  const deps = new Map(sbom.dependencies.map((d) => [d.ref, d.dependsOn]));
  assert.deepEqual(deps.get("application:demo-app@1.2.3"), [
    "pkg:npm/%40scope/lib@2.0.1",
    "pkg:npm/plain@1.0.0",
    "pkg:npm/tool@3.0.0",
  ]);
  assert.deepEqual(deps.get("pkg:npm/%40scope/lib@2.0.1"), ["pkg:npm/plain@1.0.0"]);
  // Peer dependency of tool is not an edge; its real dep is.
  assert.deepEqual(deps.get("pkg:npm/tool@3.0.0"), ["pkg:npm/plain@1.0.0"]);
});

test("SBOM: deterministic regardless of lockfile key order", () => {
  const lock = syntheticLock();
  const shuffled = {
    ...lock,
    packages: Object.fromEntries(Object.entries(lock.packages).reverse()),
  };
  assert.equal(serialiseSbom(buildSbom(lock)), serialiseSbom(buildSbom(shuffled)));
  assert.equal(serialiseSbom(buildSbom(lock)), serialiseSbom(buildSbom(lock)));
  assert.ok(!serialiseSbom(buildSbom(lock)).includes("timestamp"));
});

test("SBOM: unsupported lockfile fails loudly, real lockfile inventories", () => {
  assert.throws(() => buildSbom({ lockfileVersion: 1, dependencies: {} }), /unsupported/);
  const real = JSON.parse(
    readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"),
  );
  const sbom = buildSbom(real);
  assert.ok(sbom.components.length > 50);
  assert.ok(sbom.components.some((c) => c.name === "next"));
  assert.ok(sbom.components.every((c) => c.version && c.purl));
  const refs = sbom.components.map((c) => c["bom-ref"]);
  assert.equal(new Set(refs).size, refs.length, "bom-refs unique");
});
