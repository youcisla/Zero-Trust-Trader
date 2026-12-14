// Alert delivery (OBS-03 / AUTO-12, Sprint 7 slice).
//
// evaluateAlerts (lib/log) decides WHAT is alert-worthy; this module
// decides HOW it reaches an operator. Two channels behind one
// abstraction:
//   - log: always on, one structured line per alert (lib/log redacts).
//   - webhook: env-gated (ALERT_WEBHOOK_URL, server-side only, never
//     NEXT_PUBLIC_). Unset = no webhook, no error — log-only is the
//     honest default until an operator configures a receiver.
// Nothing here is wired into a route yet; callers (status/cron/client-
// error route) opt in via createAlertDeliverer, so merely importing
// this module sends nothing.
//
// No-secrets rules (SEC-12): the webhook URL itself is a credential
// (Slack/Discord-style URLs embed a token in the path), so it is never
// logged, returned in a result, or embedded in an error — results and
// config summaries carry booleans and stable codes only. Alert fields
// are re-sanitised here even though evaluateAlerts already sanitises:
// a caller hand-building an AlertEvent must not be able to smuggle a
// secret, email, URL or CRLF into a log line or webhook body.
// Delivery never throws and never retries inline: a failing webhook
// must not break the request that raised the alert, and an alert storm
// is worse than a delayed repeat (dedupe window below).

import {
  createLogger,
  newCorrelationId,
  redactForLog,
  sanitizeCorrelationId,
  summarizeAlerts,
  type AlertEvent,
  type AlertSeverity,
  type AlertsSummary,
  type LogLevel,
} from "./log";
import { parseClientErrorReport } from "./client-errors";

export const ALERT_WEBHOOK_URL_ENV = "ALERT_WEBHOOK_URL";
export const ALERT_MIN_SEVERITY_ENV = "ALERT_MIN_SEVERITY";
export const ALERT_WEBHOOK_TIMEOUT_ENV = "ALERT_WEBHOOK_TIMEOUT_MS";

export const MAX_ALERTS_PER_DELIVERY = 20;
export const DEFAULT_ALERT_MIN_SEVERITY: AlertSeverity = "medium";
export const DEFAULT_WEBHOOK_TIMEOUT_MS = 3_000;
export const MIN_WEBHOOK_TIMEOUT_MS = 250;
export const MAX_WEBHOOK_TIMEOUT_MS = 10_000;
/** Repeat suppression per instance. Status is polled, so without this
 *  a standing condition (e.g. ephemeral ledger) would page on every
 *  poll. Per-instance memory only — a cold start re-alerts once, which
 *  is the safe direction. */
export const DEFAULT_DEDUPE_WINDOW_MS = 15 * 60_000;

const SEVERITIES: AlertSeverity[] = ["critical", "high", "medium", "low"];
const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 0, high: 1, medium: 2, low: 3,
};
const LOG_LEVEL: Record<AlertSeverity, LogLevel> = {
  critical: "error", high: "error", medium: "warn", low: "info",
};

function safeLabel(value: unknown, fallback = "unknown"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
  return cleaned || fallback;
}

function safeMessage(value: unknown): string {
  if (typeof value !== "string") return "Alert raised.";
  // redactForLog scrubs bearer/API-key/JWT/email shapes and truncates.
  const cleaned = String(redactForLog(value))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Alert raised.";
}

function safeDetails(value: unknown): AlertEvent["details"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  // Redact first (secret-like keys/values at any depth), then keep only
  // flat primitives under plain-label keys, bounded in count.
  const redacted = redactForLog(value) as Record<string, unknown>;
  const out: AlertEvent["details"] = {};
  for (const [key, v] of Object.entries(redacted)) {
    if (Object.keys(out).length >= 10) break;
    const label = safeLabel(key, "");
    if (!label) continue;
    if (typeof v === "string")
      out[label] = v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120);
    else if (typeof v === "boolean") out[label] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[label] = v;
    // Nested objects/arrays/null are dropped, never serialised through.
  }
  return out;
}

/** Re-sanitise one untrusted alert; null when it is not alert-shaped
 *  (unknown severity, missing code). Never echoes raw input. */
export function sanitizeAlertEvent(value: unknown): AlertEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  if (!SEVERITIES.includes(a.severity as AlertSeverity)) return null;
  const code = safeLabel(a.code, "");
  if (!code) return null;
  return {
    severity: a.severity as AlertSeverity,
    code,
    component: safeLabel(a.component),
    message: safeMessage(a.message),
    details: safeDetails(a.details),
  };
}

export type AlertDeliveryPayload = {
  schema: "ztt.alert.v1";
  ts: string;
  correlation_id: string;
  /** Plain label for the raising leg, e.g. "status" / "cron" / "client". */
  source: string;
  alerts: AlertEvent[];
  summary: AlertsSummary;
};

/** Build the bounded, sanitised payload both channels share. The
 *  correlation id ties the webhook body and log lines back to the
 *  request that raised the alert; an untrusted id is replaced. */
export function buildAlertPayload(
  alerts: unknown[],
  opts: { correlationId?: string; source?: string; now?: () => Date } = {},
): AlertDeliveryPayload & { dropped_invalid: number; truncated: number } {
  const sanitised = alerts
    .map(sanitizeAlertEvent)
    .filter((a): a is AlertEvent => a !== null);
  const kept = sanitised.slice(0, MAX_ALERTS_PER_DELIVERY);
  return {
    schema: "ztt.alert.v1",
    ts: (opts.now ? opts.now() : new Date()).toISOString(),
    correlation_id: sanitizeCorrelationId(opts.correlationId) ?? newCorrelationId(),
    source: safeLabel(opts.source, "app"),
    alerts: kept,
    summary: summarizeAlerts(kept),
    dropped_invalid: alerts.length - sanitised.length,
    truncated: sanitised.length - kept.length,
  };
}

// ------------------------------------------------------------- channels

export type AlertChannelResult = {
  channel: "log" | "webhook";
  ok: boolean;
  /** HTTP status for webhook attempts; never a URL or response body. */
  status?: number;
  /** Stable code only — raw errors can embed the webhook URL. */
  error_code?: string;
};

export interface AlertChannel {
  readonly name: "log" | "webhook";
  deliver: (payload: AlertDeliveryPayload) => Promise<AlertChannelResult>;
}

/** Log channel: one structured line per alert, same correlation id. */
export function createLogAlertChannel(
  opts: { sink?: (line: string) => void; now?: () => Date } = {},
): AlertChannel {
  return {
    name: "log",
    deliver: async (payload) => {
      try {
        const log = createLogger({
          correlationId: payload.correlation_id,
          sink: opts.sink,
          now: opts.now,
        });
        for (const alert of payload.alerts) {
          log[LOG_LEVEL[alert.severity]]("alert.raised", {
            severity: alert.severity,
            // `alert_code`, not `code`: lib/log redacts a bare
            // `code` field as a credential (auth-code rule).
            alert_code: alert.code,
            component: alert.component,
            message: alert.message,
            source: payload.source,
            details: alert.details,
          });
        }
        return { channel: "log", ok: true };
      } catch {
        return { channel: "log", ok: false, error_code: "log_failed" };
      }
    },
  };
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local"))
    return true;
  if (host.includes(":") && (host === "::1" || host.startsWith("fe80:") || /^f[cd]/.test(host)))
    return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/** Validate an operator-supplied webhook URL. Returns a stable error
 *  code or null. HTTPS only, no embedded credentials, no fragment, no
 *  loopback/private literal hosts. (DNS rebinding is out of scope: the
 *  URL comes from server env, i.e. the operator, not a request.) */
export function validateAlertWebhookUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "webhook_url_missing";
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "webhook_url_invalid";
  }
  if (url.protocol !== "https:") return "webhook_url_not_https";
  if (url.username || url.password) return "webhook_url_has_credentials";
  if (url.hash) return "webhook_url_has_fragment";
  if (!url.hostname) return "webhook_url_invalid";
  if (isPrivateHost(url.hostname)) return "webhook_url_private_host";
  return null;
}

export type AlertFetch = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number }>;

/** Webhook channel. Throws only on construction with an invalid URL
 *  (stable code, URL never in the message); deliver() never throws. */
export function createWebhookAlertChannel(opts: {
  url: string;
  fetchFn?: AlertFetch;
  timeoutMs?: number;
}): AlertChannel {
  const invalid = validateAlertWebhookUrl(opts.url);
  if (invalid) throw new TypeError(`alert webhook: ${invalid}`);
  const url = opts.url.trim();
  const fetchFn: AlertFetch =
    opts.fetchFn ?? ((u, init) => fetch(u, init));
  const timeoutMs = Math.min(
    MAX_WEBHOOK_TIMEOUT_MS,
    Math.max(MIN_WEBHOOK_TIMEOUT_MS, opts.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS),
  );
  return {
    name: "webhook",
    deliver: async (payload) => {
      try {
        const res = await fetchFn(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-correlation-id": payload.correlation_id,
          },
          body: JSON.stringify(payload),
          // A redirect could bounce the payload (and only the payload —
          // no auth header is sent) to an internal target; refuse it.
          redirect: "error",
          signal:
            typeof AbortSignal !== "undefined" &&
            typeof AbortSignal.timeout === "function"
              ? AbortSignal.timeout(timeoutMs)
              : undefined,
        });
        return res.ok
          ? { channel: "webhook", ok: true, status: res.status }
          : {
              channel: "webhook", ok: false, status: res.status,
              error_code: "webhook_http_error",
            };
      } catch (e) {
        const name = e instanceof Error ? e.name : "";
        return {
          channel: "webhook", ok: false,
          error_code:
            name === "TimeoutError" || name === "AbortError"
              ? "webhook_timeout"
              : "webhook_unreachable",
        };
      }
    },
  };
}

// ------------------------------------------------------------ env config

export type AlertDeliveryConfig = {
  /** Internal only — contains the credential-bearing URL. Never log
   *  this object; use alertDeliveryConfigSummary for anything exposed. */
  webhookUrl: string | null;
  minSeverity: AlertSeverity;
  webhookTimeoutMs: number;
  /** Stable code when env is set-but-invalid (webhook then stays off,
   *  log channel unaffected); null when unset-or-valid. */
  configError: string | null;
};

/** Parse env-gated delivery config. Unset webhook = log-only, not an
 *  error. Set-but-invalid values fail closed for the webhook only. */
export function parseAlertDeliveryConfig(
  env: Record<string, string | undefined> = process.env,
): AlertDeliveryConfig {
  let configError: string | null = null;

  const rawUrl = env[ALERT_WEBHOOK_URL_ENV]?.trim();
  let webhookUrl: string | null = null;
  if (rawUrl) {
    const invalid = validateAlertWebhookUrl(rawUrl);
    if (invalid) configError = invalid;
    else webhookUrl = rawUrl;
  }

  let minSeverity = DEFAULT_ALERT_MIN_SEVERITY;
  const rawSeverity = env[ALERT_MIN_SEVERITY_ENV]?.trim().toLowerCase();
  if (rawSeverity) {
    if (SEVERITIES.includes(rawSeverity as AlertSeverity))
      minSeverity = rawSeverity as AlertSeverity;
    else configError ??= "alert_min_severity_invalid";
  }

  let webhookTimeoutMs = DEFAULT_WEBHOOK_TIMEOUT_MS;
  const rawTimeout = env[ALERT_WEBHOOK_TIMEOUT_ENV]?.trim();
  if (rawTimeout) {
    const parsed = Number(rawTimeout);
    if (Number.isFinite(parsed) && parsed > 0)
      webhookTimeoutMs = Math.min(
        MAX_WEBHOOK_TIMEOUT_MS,
        Math.max(MIN_WEBHOOK_TIMEOUT_MS, Math.floor(parsed)),
      );
    else configError ??= "alert_webhook_timeout_invalid";
  }

  return { webhookUrl, minSeverity, webhookTimeoutMs, configError };
}

/** Booleans/codes only — safe for a status body or log line. */
export function alertDeliveryConfigSummary(config: AlertDeliveryConfig): {
  log_enabled: true;
  webhook_configured: boolean;
  min_severity: AlertSeverity;
  config_error: string | null;
} {
  return {
    log_enabled: true,
    webhook_configured: config.webhookUrl !== null,
    min_severity: config.minSeverity,
    config_error: config.configError,
  };
}

// -------------------------------------------------------------- deliverer

export type AlertDeliveryResult = {
  correlation_id: string;
  /** Alerts handed in. */
  considered: number;
  /** Alerts actually sent to channels (after filter/dedupe/cap). */
  delivered_alerts: number;
  filtered_below_min_severity: number;
  suppressed_duplicates: number;
  dropped_invalid: number;
  truncated: number;
  config_error: string | null;
  channels: AlertChannelResult[];
};

export type AlertDeliverer = {
  configSummary: ReturnType<typeof alertDeliveryConfigSummary>;
  deliver: (
    alerts: unknown[],
    opts?: { correlationId?: string; source?: string },
  ) => Promise<AlertDeliveryResult>;
};

/** Stateful deliverer: severity floor + per-instance dedupe window on
 *  top of the channels. Channels default to log + env-gated webhook;
 *  inject `channels`/`fetchFn`/`logSink` in tests. deliver() never
 *  throws — alerting must not break the leg that raised the alert. */
export function createAlertDeliverer(
  opts: {
    env?: Record<string, string | undefined>;
    channels?: AlertChannel[];
    fetchFn?: AlertFetch;
    logSink?: (line: string) => void;
    minSeverity?: AlertSeverity;
    dedupeWindowMs?: number;
    now?: () => Date;
  } = {},
): AlertDeliverer {
  const config = parseAlertDeliveryConfig(opts.env);
  const minSeverity = opts.minSeverity ?? config.minSeverity;
  const dedupeWindowMs = opts.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const now = opts.now ?? (() => new Date());
  const channels: AlertChannel[] =
    opts.channels ??
    [
      createLogAlertChannel({ sink: opts.logSink, now }),
      ...(config.webhookUrl
        ? [
            createWebhookAlertChannel({
              url: config.webhookUrl,
              fetchFn: opts.fetchFn,
              timeoutMs: config.webhookTimeoutMs,
            }),
          ]
        : []),
    ];
  const lastSent = new Map<string, number>();

  return {
    configSummary: alertDeliveryConfigSummary(config),
    deliver: async (alerts, deliverOpts = {}) => {
      const correlationId =
        sanitizeCorrelationId(deliverOpts.correlationId) ?? newCorrelationId();
      const base: AlertDeliveryResult = {
        correlation_id: correlationId,
        considered: Array.isArray(alerts) ? alerts.length : 0,
        delivered_alerts: 0,
        filtered_below_min_severity: 0,
        suppressed_duplicates: 0,
        dropped_invalid: 0,
        truncated: 0,
        config_error: config.configError,
        channels: [],
      };
      if (!Array.isArray(alerts) || alerts.length === 0) return base;

      const payload = buildAlertPayload(alerts, {
        correlationId,
        source: deliverOpts.source,
        now,
      });
      base.dropped_invalid = payload.dropped_invalid;
      base.truncated = payload.truncated;

      const atOrAboveFloor = payload.alerts.filter(
        (a) => SEVERITY_RANK[a.severity] <= SEVERITY_RANK[minSeverity],
      );
      base.filtered_below_min_severity =
        payload.alerts.length - atOrAboveFloor.length;

      // Fingerprint includes the (sanitised) message so distinct
      // client errors alert separately while standing conditions with
      // static messages dedupe. Marked on attempt, not only on full
      // success: a down webhook must not be retried on every poll.
      const t = now().getTime();
      const fresh = atOrAboveFloor.filter((a) => {
        const key = `${a.severity}|${a.code}|${a.component}|${a.message}`;
        const last = lastSent.get(key);
        if (last !== undefined && t - last < dedupeWindowMs) return false;
        lastSent.set(key, t);
        return true;
      });
      base.suppressed_duplicates = atOrAboveFloor.length - fresh.length;
      if (lastSent.size > 500) {
        for (const [k, v] of lastSent)
          if (t - v >= dedupeWindowMs) lastSent.delete(k);
      }
      if (fresh.length === 0) return base;

      const finalPayload: AlertDeliveryPayload = {
        schema: payload.schema,
        ts: payload.ts,
        correlation_id: payload.correlation_id,
        source: payload.source,
        alerts: fresh,
        summary: summarizeAlerts(fresh),
      };
      base.delivered_alerts = fresh.length;
      base.channels = await Promise.all(
        channels.map(async (channel) => {
          try {
            return await channel.deliver(finalPayload);
          } catch {
            return {
              channel: channel.name, ok: false,
              error_code: "channel_failed",
            } satisfies AlertChannelResult;
          }
        }),
      );
      return base;
    },
  };
}

// --------------------------------------------------------- client errors

/** Adapt a client-error report (OBS-05) to an alert. The report is
 *  re-parsed/re-sanitised — never trust the shape a caller hands in.
 *  Chunk-load errors auto-reload and usually self-heal (low, below the
 *  default floor: log-visible via the route, not paged); a global
 *  render crash is high, a route render crash medium. The digest and
 *  raw stack are deliberately not carried into the alert. */
export function clientErrorAlert(report: unknown): AlertEvent | null {
  const parsed = parseClientErrorReport(report);
  if (!parsed) return null;
  const severity: AlertSeverity =
    parsed.kind === "chunk_load"
      ? "low"
      : parsed.boundary === "global"
        ? "high"
        : "medium";
  return {
    severity,
    code:
      parsed.kind === "chunk_load"
        ? "client_error_chunk_load"
        : "client_error_render",
    component: "client",
    message: `Client ${parsed.kind === "chunk_load" ? "chunk-load" : "render"} error (${parsed.boundary} boundary) at ${parsed.path}: ${parsed.name}: ${parsed.message}`,
    details: {
      kind: parsed.kind,
      boundary: parsed.boundary,
      error_name: parsed.name,
      path: parsed.path,
    },
  };
}
