// Persisted trial registry (Sprint 7 QUANT; QUANT-13/14, DOC-11).
// Server-only (node:crypto + fetch). Design: docs/ztt-2.0/quant-sprint7.md.
//
// Effective model for this task: Muse Spark (owner-approved
// latest-top-model-available; see docs/ztt-2.0/README.md model policy).
//
// WHAT THIS ADDS over evidence-bar.ts: that module is pure and
// caller-persisted — nothing stopped a caller from persisting a
// registry, quietly dropping an embarrassing trial, and presenting
// the remainder (multiplicity undercounted, QUANT-13). This module
// is the persistence layer:
// - Append-only hash-chained log envelope. Each entry carries
//   seq, prevHash and entryHash = SHA-256(prevHash || canonical
//   {seq, record}); the envelope carries count + headHash. Dropping,
//   reordering or editing any entry breaks the chain on decode.
// - Full re-derivation on every load: the registry is replayed
//   through registerTrial and must reproduce every stored record
//   exactly, so forged eligibility/hashes fail closed (as in
//   evidence-bar.ts) *and* chain tampering fails closed.
// - Atomic compare-and-swap append on the existing Upstash/KV Redis
//   (same env pairs as the ledger, resolved by ledger.ts): the whole
//   envelope lives under one key and a Lua script SETs the new
//   envelope only if the current value is byte-identical to what
//   the writer loaded. Concurrent writers conflict and retry from a
//   fresh load instead of losing each other's trials. The registry
//   is small (<=10,000 trials by evidence-bar bound), so one-key
//   envelope beats a list + separate head pointer that can tear.
// - Idempotent append: re-appending the identical trial (same id,
//   config, window, universe, registeredAt) returns the existing
//   record with duplicate:true — safe retry after an ambiguous
//   timeout. Same id with different content still throws.
// - Honest ephemeral fallback: without a complete durable env pair
//   the store is per-instance memory, health().durable=false, and
//   Promote evaluation refuses ephemeral registries. A corrupt
//   durable value is never overwritten — load/append throw.
//
// WHAT THIS IS NOT: proof a trial was really pre-registered when it
// claims. Hash chains prove the log was not edited *after* the head
// hash was observed; anchoring head hashes outside the store
// (export/backup, owner-visible status) is what makes backdating
// detectable. No route/UI wiring in this slice; coordinator owns
// integration. No edge claim; research mode.

import { createHash } from "node:crypto";
import {
  canonicalizeTrialConfig,
  registerTrial,
  type TrialRecord,
  type TrialRegistrationInput,
} from "./evidence-bar";
import { resolveLedgerStoreConfig } from "./ledger";

export const TRIAL_REGISTRY_SCHEMA = "ztt-trial-registry";
export const TRIAL_REGISTRY_VERSION = 1;
export const TRIAL_REGISTRY_REDIS_KEY = "ztt:trial-registry:v1";
export const TRIAL_REGISTRY_GENESIS_HASH = `sha256:${"0".repeat(64)}`;

const MAX_ENVELOPE_CHARS = 8_000_000;
const MAX_ENTRIES = 10_000;

function fail(message: string): never {
  throw new RangeError(`trial-registry-store: ${message}`);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export type TrialRegistryEntry = {
  seq: number;
  prevHash: string;
  entryHash: string;
  record: TrialRecord;
};

export type TrialRegistryLog = {
  schema: typeof TRIAL_REGISTRY_SCHEMA;
  version: typeof TRIAL_REGISTRY_VERSION;
  count: number;
  headHash: string;
  entries: TrialRegistryEntry[];
};

function entryHashFor(seq: number, prevHash: string, record: TrialRecord): string {
  const canonical = canonicalizeTrialConfig({ seq, record });
  return `sha256:${createHash("sha256").update(`${prevHash}\n${canonical}`).digest("hex")}`;
}

export function emptyTrialRegistryLog(): TrialRegistryLog {
  return {
    schema: TRIAL_REGISTRY_SCHEMA,
    version: TRIAL_REGISTRY_VERSION,
    count: 0,
    headHash: TRIAL_REGISTRY_GENESIS_HASH,
    entries: [],
  };
}

const HASH_RE = /^sha256:[0-9a-f]{64}$/;

function assertExactKeys(obj: Record<string, unknown>, keys: string[], name: string): void {
  const actual = Object.keys(obj).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(`${name} must have exactly the keys [${expected.join(", ")}], got [${actual.join(", ")}]`);
  }
}

/** Validate a log envelope end-to-end and return the registry.
 *  Throws on any inconsistency — callers must fail closed, never
 *  fall back to an empty registry (that would erase multiplicity). */
export function verifyTrialRegistryLog(log: unknown): {
  log: TrialRegistryLog;
  registry: TrialRecord[];
} {
  if (!isPlainObject(log)) fail("registry log must be an object");
  assertExactKeys(log, ["schema", "version", "count", "headHash", "entries"], "registry log");
  if (log.schema !== TRIAL_REGISTRY_SCHEMA) fail(`schema must be ${TRIAL_REGISTRY_SCHEMA}`);
  if (log.version !== TRIAL_REGISTRY_VERSION) {
    fail(`unsupported registry version ${String(log.version)}; migration is a deliberate, reviewed step`);
  }
  if (!Array.isArray(log.entries) || log.entries.length > MAX_ENTRIES) {
    fail(`entries must be an array of at most ${MAX_ENTRIES}`);
  }
  if (log.count !== log.entries.length) {
    fail(`count ${String(log.count)} disagrees with entries length ${log.entries.length}`);
  }
  if (typeof log.headHash !== "string" || !HASH_RE.test(log.headHash)) {
    fail("headHash must be a sha256 hash");
  }

  let prevHash = TRIAL_REGISTRY_GENESIS_HASH;
  let registry: TrialRecord[] = [];
  const entries: TrialRegistryEntry[] = [];
  for (let seq = 0; seq < log.entries.length; seq++) {
    const entry = log.entries[seq] as unknown;
    if (!isPlainObject(entry)) fail(`entry ${seq} must be an object`);
    assertExactKeys(entry, ["seq", "prevHash", "entryHash", "record"], `entry ${seq}`);
    if (entry.seq !== seq) fail(`entry seq must be contiguous from 0, got ${String(entry.seq)} at position ${seq}`);
    if (entry.prevHash !== prevHash) {
      fail(`entry ${seq} prevHash breaks the chain (dropped/reordered/edited entry?)`);
    }
    if (typeof entry.entryHash !== "string" || !HASH_RE.test(entry.entryHash)) {
      fail(`entry ${seq} entryHash must be a sha256 hash`);
    }
    if (!isPlainObject(entry.record)) fail(`entry ${seq} record must be an object`);
    const record = entry.record as unknown as TrialRecord;
    if (entryHashFor(seq, prevHash, record) !== entry.entryHash) {
      fail(`entry ${seq} entryHash mismatch (record edited after append?)`);
    }
    // Replay through registerTrial: re-derives eligibility, hashes,
    // ordering and duplicates from first principles.
    let config: unknown;
    try {
      config = JSON.parse(record.canonicalConfig);
    } catch {
      fail(`entry ${seq} canonicalConfig is not valid JSON`);
    }
    const replayed = registerTrial(registry, {
      trialId: record.trialId,
      familyId: record.familyId,
      config: config as Record<string, unknown>,
      dataWindow: record.dataWindow,
      universeSize: record.universeSize,
      registeredAt: record.registeredAt,
    });
    if (canonicalizeTrialConfig(replayed.record) !== canonicalizeTrialConfig(record)) {
      fail(`entry ${seq} record does not re-derive exactly (forged eligibility or fields?)`);
    }
    registry = replayed.registry;
    entries.push({ seq, prevHash, entryHash: entry.entryHash, record: replayed.record });
    prevHash = entry.entryHash;
  }
  if (log.headHash !== prevHash) {
    fail("headHash does not match the last entry (truncated or extended log?)");
  }
  return {
    log: {
      schema: TRIAL_REGISTRY_SCHEMA,
      version: TRIAL_REGISTRY_VERSION,
      count: entries.length,
      headHash: prevHash,
      entries,
    },
    registry,
  };
}

export function encodeTrialRegistryLog(log: TrialRegistryLog): string {
  const { log: verified } = verifyTrialRegistryLog(log);
  return JSON.stringify(verified);
}

export function decodeTrialRegistryLog(text: string): {
  log: TrialRegistryLog;
  registry: TrialRecord[];
} {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_ENVELOPE_CHARS) {
    fail(`encoded registry must be a string of 1..${MAX_ENVELOPE_CHARS} chars`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("encoded registry is not valid JSON");
  }
  return verifyTrialRegistryLog(parsed);
}

/** Pure append: verify, register, chain. Input log is not mutated. */
export function appendTrialToLog(
  log: TrialRegistryLog,
  input: TrialRegistrationInput,
): { log: TrialRegistryLog; registry: TrialRecord[]; record: TrialRecord } {
  const { log: verified, registry } = verifyTrialRegistryLog(log);
  const { registry: nextRegistry, record } = registerTrial(registry, input);
  const seq = verified.entries.length;
  const entry: TrialRegistryEntry = {
    seq,
    prevHash: verified.headHash,
    entryHash: entryHashFor(seq, verified.headHash, record),
    record,
  };
  return {
    log: {
      schema: TRIAL_REGISTRY_SCHEMA,
      version: TRIAL_REGISTRY_VERSION,
      count: seq + 1,
      headHash: entry.entryHash,
      entries: [...verified.entries, entry],
    },
    registry: nextRegistry,
    record,
  };
}

/** Identical re-append (safe retry) vs conflicting reuse of an id. */
function findIdenticalTrial(
  registry: readonly TrialRecord[],
  input: TrialRegistrationInput,
): TrialRecord | null {
  const existing = registry.find((r) => r.trialId === input.trialId);
  if (!existing) return null;
  const identical =
    existing.familyId === input.familyId &&
    existing.canonicalConfig === canonicalizeTrialConfig(input.config) &&
    existing.dataWindow.start === input.dataWindow?.start &&
    existing.dataWindow.end === input.dataWindow?.end &&
    existing.universeSize === input.universeSize &&
    existing.registeredAt === input.registeredAt;
  if (!identical) {
    fail(`duplicate_trial_id: ${input.trialId} is already registered with different content`);
  }
  return existing;
}

// ---------------------------------------------------------------------------
// Store contract. append is atomic + idempotent; load verifies.
// ---------------------------------------------------------------------------

export type TrialRegistryLoad = {
  log: TrialRegistryLog;
  registry: TrialRecord[];
  headHash: string;
  durable: boolean;
};

export type TrialRegistryAppend = TrialRegistryLoad & {
  record: TrialRecord;
  duplicate: boolean;
};

export type TrialRegistryHealth = {
  durable: boolean;
  mode: "durable" | "ephemeral";
  configError: string | null;
  note: string;
};

export interface TrialRegistryStore {
  health(): TrialRegistryHealth;
  load(): Promise<TrialRegistryLoad>;
  append(input: TrialRegistrationInput): Promise<TrialRegistryAppend>;
}

export function createMemoryTrialRegistryStore(
  configError: string | null = null,
): TrialRegistryStore {
  let raw: string | null = null;
  const loadSync = (): TrialRegistryLoad => {
    if (raw === null) {
      const log = emptyTrialRegistryLog();
      return { log, registry: [], headHash: log.headHash, durable: false };
    }
    const { log, registry } = decodeTrialRegistryLog(raw);
    return { log, registry, headHash: log.headHash, durable: false };
  };
  return {
    health: () => ({
      durable: false,
      mode: "ephemeral",
      configError,
      note:
        "Ephemeral per-instance trial registry — resets on cold start and " +
        "cannot support promotion or claims. Provision Upstash/KV (same env " +
        "pairs as the ledger) for a durable registry.",
    }),
    load: async () => loadSync(),
    append: async (input) => {
      const current = loadSync();
      const existing = findIdenticalTrial(current.registry, input);
      if (existing) return { ...current, record: existing, duplicate: true };
      const appended = appendTrialToLog(current.log, input);
      raw = encodeTrialRegistryLog(appended.log);
      return {
        log: appended.log,
        registry: appended.registry,
        headHash: appended.log.headHash,
        durable: false,
        record: appended.record,
        duplicate: false,
      };
    },
  };
}

type FetchFn = typeof fetch;

/** Lua compare-and-swap (exported for regression tests). ARGV[1] is
 *  the exact current envelope the writer loaded ("" = key absent);
 *  the new envelope is SET only on a byte-identical match. */
export const TRIAL_REGISTRY_CAS_LUA =
  "local t = redis.call('TYPE', KEYS[1]).ok " +
  "if t ~= 'none' and t ~= 'string' then return redis.error_reply('ERR trial registry key has wrong type') end " +
  "local cur = redis.call('GET', KEYS[1]) " +
  "if cur == false then cur = '' end " +
  "if cur ~= ARGV[1] then return 0 end " +
  "redis.call('SET', KEYS[1], ARGV[2]) " +
  "return 1";

const MAX_CAS_ATTEMPTS = 5;

export function createRedisTrialRegistryStore(
  url: string,
  token: string,
  fetchFn: FetchFn = fetch,
  key: string = TRIAL_REGISTRY_REDIS_KEY,
): TrialRegistryStore {
  async function cmd(args: (string | number)[]): Promise<unknown> {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`trial registry store HTTP ${res.status}`);
    const j = (await res.json().catch(() => null)) as
      | { result?: unknown; error?: string }
      | null;
    if (!j || j.error) throw new Error("trial registry store command failed");
    return j.result;
  }

  async function loadRaw(): Promise<{ raw: string | null; load: TrialRegistryLoad }> {
    const result = await cmd(["GET", key]);
    if (result === null || result === undefined) {
      const log = emptyTrialRegistryLog();
      return {
        raw: null,
        load: { log, registry: [], headHash: log.headHash, durable: true },
      };
    }
    if (typeof result !== "string") {
      fail("durable trial registry value is not a string; refusing to overwrite it");
    }
    // Corrupt durable value throws here — never silently reset.
    const { log, registry } = decodeTrialRegistryLog(result);
    return {
      raw: result,
      load: { log, registry, headHash: log.headHash, durable: true },
    };
  }

  return {
    health: () => ({
      durable: true,
      mode: "durable",
      configError: null,
      note:
        "Durable trial registry in Upstash/KV Redis: append-only hash-chained " +
        "envelope, atomic compare-and-swap append, full re-derivation on load.",
    }),
    load: async () => (await loadRaw()).load,
    append: async (input) => {
      for (let attempt = 1; attempt <= MAX_CAS_ATTEMPTS; attempt++) {
        const { raw, load } = await loadRaw();
        const existing = findIdenticalTrial(load.registry, input);
        if (existing) return { ...load, record: existing, duplicate: true };
        const appended = appendTrialToLog(load.log, input);
        const nextRaw = encodeTrialRegistryLog(appended.log);
        let swapped: unknown;
        try {
          swapped = await cmd(["EVAL", TRIAL_REGISTRY_CAS_LUA, 1, key, raw ?? "", nextRaw]);
        } catch {
          // Ambiguous: the CAS may have landed server-side. Reconcile
          // by trial id before reporting failure or retrying.
          const reconciled = await loadRaw().catch(() => null);
          if (reconciled) {
            const landed = findIdenticalTrial(reconciled.load.registry, input);
            if (landed) return { ...reconciled.load, record: landed, duplicate: true };
            if (attempt < MAX_CAS_ATTEMPTS) continue;
          }
          throw new Error(
            "trial registry append failed or ambiguous; trial not confirmed stored",
          );
        }
        if (swapped === 1) {
          return {
            log: appended.log,
            registry: appended.registry,
            headHash: appended.log.headHash,
            durable: true,
            record: appended.record,
            duplicate: false,
          };
        }
        // CAS conflict: another writer appended first. Reload and
        // retry so neither trial is lost (multiplicity stays honest).
      }
      throw new Error(
        `trial registry append conflicted ${MAX_CAS_ATTEMPTS} times; retry the registration`,
      );
    },
  };
}

/** Store selection from the same env pairs as the ledger. Complete
 *  pair => durable Redis; otherwise ephemeral memory with the config
 *  error surfaced in health (never silent). */
export function createTrialRegistryStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch,
): TrialRegistryStore {
  const config = resolveLedgerStoreConfig(env);
  return config.kind === "durable"
    ? createRedisTrialRegistryStore(config.url, config.token, fetchFn)
    : createMemoryTrialRegistryStore(config.config_error);
}

const g = globalThis as unknown as { __zttTrialRegistry?: TrialRegistryStore };

/** Per-instance singleton, mirroring getLedgerStore. */
export function getTrialRegistryStore(
  env: NodeJS.ProcessEnv = process.env,
): TrialRegistryStore {
  if (!g.__zttTrialRegistry) g.__zttTrialRegistry = createTrialRegistryStore(env);
  return g.__zttTrialRegistry;
}

/** Test hook: forget the cached store (env changes between tests). */
export function resetTrialRegistryStoreForTests(): void {
  delete g.__zttTrialRegistry;
}
