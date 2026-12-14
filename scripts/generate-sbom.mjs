// SBOM generation from package-lock.json (SEC-14 / REG-14, Sprint 4).
//
// Zero new dependencies: reads the committed lockfile (v2/v3 `packages`)
// and emits a deterministic CycloneDX 1.5 JSON document — same lockfile
// in, byte-identical SBOM out (sorted components/dependencies, no
// timestamp, no random serial number), so diffs in review mean the
// dependency set actually changed.
//
// Usage:
//   node scripts/generate-sbom.mjs                 # SBOM to stdout
//   node scripts/generate-sbom.mjs --output sbom.cdx.json
//   node scripts/generate-sbom.mjs --input path/to/package-lock.json
//
// Scope honesty: this inventories what the lockfile pins (name,
// version, licence string as recorded, integrity hash, resolved URL).
// It is not provenance/attestation and does not audit vulnerabilities;
// CI audit + signed provenance remain SEC-14 follow-ups.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HASH_ALGORITHMS = {
  sha1: "SHA-1",
  sha256: "SHA-256",
  sha384: "SHA-384",
  sha512: "SHA-512",
  md5: "MD5",
};

/** Package name for a lockfile path, e.g.
 *  node_modules/a/node_modules/@scope/b -> @scope/b. An explicit
 *  `name` in the entry (npm aliases) wins. */
export function packageNameFromPath(path, entry) {
  if (entry && typeof entry.name === "string" && entry.name) return entry.name;
  const marker = "node_modules/";
  const idx = path.lastIndexOf(marker);
  return idx === -1 ? path : path.slice(idx + marker.length);
}

/** Package URL for an npm package; scope `@` is percent-encoded. */
export function npmPurl(name, version) {
  const encoded = name
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `pkg:npm/${encoded}@${encodeURIComponent(version)}`;
}

/** Lockfile integrity ("sha512-<base64> …") -> CycloneDX hashes (hex). */
export function integrityToHashes(integrity) {
  if (typeof integrity !== "string") return [];
  const hashes = [];
  for (const token of integrity.trim().split(/\s+/)) {
    const dash = token.indexOf("-");
    if (dash <= 0) continue;
    const alg = HASH_ALGORITHMS[token.slice(0, dash).toLowerCase()];
    if (!alg) continue;
    const b64 = token.slice(dash + 1).split("?")[0];
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) continue;
    hashes.push({ alg, content: Buffer.from(b64, "base64").toString("hex") });
  }
  return hashes.sort((a, b) => a.alg.localeCompare(b.alg));
}

/** Resolved tarball URL with query/fragment/userinfo stripped, so a
 *  credential-bearing registry URL can never leak into the SBOM. */
export function sanitiseResolvedUrl(resolved) {
  if (typeof resolved !== "string" || !resolved) return null;
  try {
    const url = new URL(resolved);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

function licensesFor(entry) {
  const license = typeof entry.license === "string" ? entry.license.trim() : "";
  if (!license) return undefined;
  // A bare SPDX id goes in license.id; anything compound
  // ("(MIT OR Apache-2.0)", "SEE LICENSE IN …") is an expression.
  if (/^[A-Za-z0-9][A-Za-z0-9.+-]*$/.test(license))
    return [{ license: { id: license } }];
  return [{ expression: license }];
}

function scopeFor(entry) {
  if (entry.dev) return "excluded"; // dev-only: not shipped
  if (entry.optional) return "optional";
  return "required";
}
const SCOPE_RANK = { required: 0, optional: 1, excluded: 2 };

/** Resolve a dependency name from a package's lockfile path the way
 *  Node does: the package's own node_modules, then each ancestor's,
 *  then the root. Returns the lockfile path or null. */
export function resolveDependencyPath(packages, fromPath, depName) {
  let dir = fromPath;
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${depName}` : `node_modules/${depName}`;
    if (packages[candidate]) return candidate;
    if (!dir) return null;
    const idx = dir.lastIndexOf("/node_modules/");
    dir = idx === -1 ? "" : dir.slice(0, idx);
  }
}

/** Build the CycloneDX document (plain object, deterministic order). */
export function buildSbom(lock) {
  if (!lock || typeof lock !== "object" || !lock.packages || typeof lock.packages !== "object")
    throw new Error(
      "unsupported lockfile: expected lockfileVersion 2/3 with a `packages` map",
    );
  const packages = lock.packages;
  const rootEntry = packages[""] ?? {};
  const rootName = rootEntry.name || lock.name || "unknown";
  const rootVersion = rootEntry.version || lock.version || "0.0.0";
  const rootRef = `application:${rootName}@${rootVersion}`;

  // Group identical installs (same name/version/integrity nested in
  // several places) into one component recording every lockfile path.
  const byKey = new Map();
  const refByPath = new Map();
  for (const path of Object.keys(packages).sort()) {
    if (path === "") continue;
    const entry = packages[path] ?? {};
    if (entry.link) continue; // workspace link, not an installed package
    const name = packageNameFromPath(path, entry);
    const version = typeof entry.version === "string" ? entry.version : "0.0.0";
    const purl = npmPurl(name, version);
    const key = [name, version, entry.integrity ?? "", entry.resolved ?? ""].join("\n");
    let component = byKey.get(key);
    if (!component) {
      component = {
        type: "library",
        "bom-ref": purl,
        name,
        version,
        ...(licensesFor(entry) ? { licenses: licensesFor(entry) } : {}),
        ...(integrityToHashes(entry.integrity).length
          ? { hashes: integrityToHashes(entry.integrity) }
          : {}),
        ...(sanitiseResolvedUrl(entry.resolved)
          ? {
              externalReferences: [
                { type: "distribution", url: sanitiseResolvedUrl(entry.resolved) },
              ],
            }
          : {}),
        purl,
        scope: scopeFor(entry),
        paths: [],
      };
      byKey.set(key, component);
    }
    if (SCOPE_RANK[scopeFor(entry)] < SCOPE_RANK[component.scope])
      component.scope = scopeFor(entry);
    component.paths.push(path);
    refByPath.set(path, component);
  }

  // Same purl but different integrity/resolved (tampered or mirrored
  // tarball): keep both, disambiguate bom-refs deterministically.
  const refCounts = new Map();
  for (const component of byKey.values())
    refCounts.set(component["bom-ref"], (refCounts.get(component["bom-ref"]) ?? 0) + 1);
  for (const component of byKey.values()) {
    if (refCounts.get(component["bom-ref"]) > 1)
      component["bom-ref"] = `${component.purl}#${component.paths[0]}`;
  }

  const components = [...byKey.values()]
    .sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"]))
    .map(({ paths, ...component }) => ({
      ...component,
      properties: [
        { name: "ztt:lockfile-paths", value: paths.sort().join(",") },
      ],
    }));

  // Dependency graph: root + every component, edges resolved through
  // the lockfile tree. Peer deps are not edges (the host provides
  // them); optional deps are edges when actually installed.
  const edgesFor = (fromPath, entry) => {
    const names = new Set([
      ...Object.keys(entry.dependencies ?? {}),
      ...Object.keys(entry.optionalDependencies ?? {}),
    ]);
    if (fromPath === "")
      for (const name of Object.keys(entry.devDependencies ?? {})) names.add(name);
    const refs = new Set();
    for (const name of names) {
      const target = resolveDependencyPath(packages, fromPath, name);
      const component = target ? refByPath.get(target) : undefined;
      if (component) refs.add(component["bom-ref"]);
    }
    return [...refs].sort();
  };

  const dependencies = [
    { ref: rootRef, dependsOn: edgesFor("", rootEntry) },
    ...[...byKey.values()]
      .sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"]))
      .map((component) => {
        const refs = new Set();
        for (const path of component.paths)
          for (const ref of edgesFor(path, packages[path] ?? {})) refs.add(ref);
        refs.delete(component["bom-ref"]);
        return { ref: component["bom-ref"], dependsOn: [...refs].sort() };
      }),
  ];

  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      tools: [{ vendor: "zero-trust-trader", name: "generate-sbom.mjs", version: "1" }],
      component: {
        type: "application",
        "bom-ref": rootRef,
        name: rootName,
        version: rootVersion,
      },
    },
    components,
    dependencies,
  };
}

/** Deterministic serialisation: fixed key order by construction,
 *  sorted arrays, trailing newline. No timestamp on purpose. */
export function serialiseSbom(sbom) {
  return `${JSON.stringify(sbom, null, 2)}\n`;
}

function main(argv) {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  let input = join(scriptDir, "..", "package-lock.json");
  let output = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--input" && argv[i + 1]) input = resolve(argv[++i]);
    else if (argv[i] === "--output" && argv[i + 1]) output = resolve(argv[++i]);
    else if (argv[i] === "--help" || argv[i] === "-h") {
      process.stdout.write(
        "Usage: node scripts/generate-sbom.mjs [--input package-lock.json] [--output sbom.cdx.json]\n",
      );
      return 0;
    } else {
      process.stderr.write(`unknown argument: ${argv[i]}\n`);
      return 2;
    }
  }
  const lock = JSON.parse(readFileSync(input, "utf8"));
  const text = serialiseSbom(buildSbom(lock));
  if (output) writeFileSync(output, text);
  else process.stdout.write(text);
  return 0;
}

const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) process.exitCode = main(process.argv.slice(2));
