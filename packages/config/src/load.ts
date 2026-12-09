import { type ApiMode, ConfigError, normalizeEndpoint, type ServiceType } from "@notploy/client";
import { parseDurationMs } from "./duration.js";
import { type Getenv, maxLength, parseBoolean, parseBoundedInteger, readInput } from "./inputs.js";
import { loadManifest, type Manifest, resolveTarget } from "./manifest.js";

export const DEFAULT_TIMEOUT_MS = 30 * 60_000;
export const DEFAULT_POLL_INTERVAL_MS = 5_000;
export const MIN_POLL_INTERVAL_MS = 1_000;
export const MAX_POLL_INTERVAL_MS = 5 * 60_000;
export const MAX_TIMEOUT_MS = 24 * 60 * 60_000;
export const DEFAULT_LOG_TAIL = 100;
export const MAX_LOG_TAIL = 5_000;
export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 2_000;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 300;
export const MAX_TARGET_NAME_LENGTH = 200;
export const MAX_STATUS_CONTEXT_LENGTH = 100;

export type ReportingMode = "auto" | "commit-status" | "deployments" | "both" | "none";

export interface Config {
  endpoint: string;
  apiKey: string;
  apiMode: ApiMode;
  metadata: boolean;

  /** Resolved service target: manifest alias, environment target or stable id. */
  service?: string;
  serviceAlias?: string;
  serviceType?: ServiceType;
  /** v1-compatible Application target. Mutually exclusive with `service`. */
  applicationId?: string;
  project?: string;
  /** Requested channel or native environment selector. */
  environment?: string;
  /** Repository-level provider environment mapped by the manifest/panel. */
  providerEnvironment?: string;
  composePath?: string;

  ref?: string;
  /** Immutable commit revision; defaults to the verified runner SHA. */
  revision?: string;

  title?: string;
  description?: string;
  idempotencyKey?: string;
  wait: boolean;
  timeoutMs: number;
  pollIntervalMs: number;
  cancelOnTimeout: boolean;
  logTail: number;

  githubToken?: string;
  githubStatusContext?: string;
  reportingMode: ReportingMode;

  manifestPath?: string;
}

export interface LoadOptions {
  cwd?: string;
}

/**
 * Read action inputs and resolve them into one validated configuration.
 *
 * Precedence: explicit inputs > manifest > documented defaults. The manifest
 * can never grant access or override server-side policy; it only maps aliases.
 */
export async function loadConfig(getenv: Getenv, options: LoadOptions = {}): Promise<Config> {
  const endpoint = normalizeEndpoint(readInput(getenv, "endpoint"));
  const apiKey = readInput(getenv, "api-key").trim();
  if (!apiKey) {
    throw new ConfigError("missing required input(s): api-key");
  }

  const apiMode = parseApiMode(readInput(getenv, "api-mode"));
  const metadata = parseBoolean(readInput(getenv, "metadata"), "metadata", true);
  if (!metadata && apiMode === "cicd") {
    throw new ConfigError(
      "input `api-mode: cicd` requires the CI run metadata; keep `metadata: true` or set `api-mode: legacy`",
    );
  }
  const effectiveApiMode: ApiMode = metadata ? apiMode : "legacy";

  const configPath = readInput(getenv, "config").trim();
  let manifest: Manifest | undefined;
  if (configPath) {
    manifest = await loadManifest(options.cwd ?? process.cwd(), configPath);
  }

  const serviceInput = maxLength(
    readInput(getenv, "service").trim(),
    "service",
    MAX_TARGET_NAME_LENGTH,
  );
  const applicationId = maxLength(
    readInput(getenv, "application-id").trim(),
    "application-id",
    MAX_TARGET_NAME_LENGTH,
  );
  if (serviceInput && applicationId) {
    throw new ConfigError(
      "inputs `service` and `application-id` are mutually exclusive; `application-id` is a deprecated alias for Application targets",
    );
  }
  if (!serviceInput && !applicationId) {
    throw new ConfigError("missing required input(s): service (or application-id)");
  }

  const projectInput = maxLength(
    readInput(getenv, "project").trim(),
    "project",
    MAX_TARGET_NAME_LENGTH,
  );
  const environmentInput = maxLength(
    readInput(getenv, "environment").trim(),
    "environment",
    MAX_TARGET_NAME_LENGTH,
  );
  const serviceTypeInput = readInput(getenv, "service-type").trim().toLowerCase();

  let resolved: ReturnType<typeof resolveTarget>;
  if (applicationId) {
    if (serviceTypeInput && serviceTypeInput !== "application") {
      throw new ConfigError(
        "`application-id` can only target an Application; use `service` for compose",
      );
    }
    resolved = {
      serviceType: "application",
      project: projectInput || undefined,
      environment: environmentInput || undefined,
      providerEnvironment: environmentInput || undefined,
    };
  } else {
    resolved = resolveTarget(manifest, {
      service: serviceInput,
      serviceType: serviceTypeInput,
      project: projectInput,
      environment: environmentInput,
    });
    if (!resolved.serviceType) {
      throw new ConfigError(
        "input `service-type` is required when `service` is a stable target id and no manifest declares it",
      );
    }
  }

  const waitRaw = readInput(getenv, "wait");
  const wait = parseBoolean(waitRaw, "wait", resolved.wait ?? true);

  const timeoutRaw = readInput(getenv, "timeout");
  const timeoutMs = timeoutRaw
    ? parseDurationMs(timeoutRaw, "timeout")
    : parseDurationMs(resolved.timeout ?? "30m", "timeout");
  if (timeoutMs > MAX_TIMEOUT_MS) {
    throw new ConfigError(
      `input \`timeout\` must be at most 24h, got ${Math.round(timeoutMs / 60_000)}m`,
    );
  }

  const pollIntervalMs = readInput(getenv, "poll-interval")
    ? parseDurationMs(readInput(getenv, "poll-interval"), "poll-interval")
    : DEFAULT_POLL_INTERVAL_MS;
  if (pollIntervalMs < MIN_POLL_INTERVAL_MS) {
    throw new ConfigError(`input \`poll-interval\` must be at least 1s`);
  }
  if (pollIntervalMs > MAX_POLL_INTERVAL_MS) {
    throw new ConfigError(`input \`poll-interval\` must be at most 5m`);
  }

  const revision = readInput(getenv, "revision").trim();
  if (revision && !/^[0-9a-f]{7,64}$/i.test(revision)) {
    throw new ConfigError("input `revision` must be a commit sha (7 to 64 hexadecimal characters)");
  }

  const config: Config = {
    endpoint,
    apiKey,
    apiMode: effectiveApiMode,
    metadata,

    service: resolved.service,
    serviceAlias: resolved.serviceAlias,
    serviceType: resolved.serviceType,
    applicationId,
    project: resolved.project,
    environment: resolved.environment,
    providerEnvironment: resolved.providerEnvironment,
    composePath: resolved.composePath,

    ref: maxLength(readInput(getenv, "ref").trim(), "ref", 300) || undefined,
    revision: revision || undefined,

    title: maxLength(readInput(getenv, "title").trim(), "title", MAX_TITLE_LENGTH) || undefined,
    description:
      maxLength(readInput(getenv, "description").trim(), "description", MAX_DESCRIPTION_LENGTH) ||
      undefined,
    idempotencyKey:
      maxLength(
        readInput(getenv, "idempotency-key").trim(),
        "idempotency-key",
        MAX_IDEMPOTENCY_KEY_LENGTH,
      ) || undefined,

    wait,
    timeoutMs,
    pollIntervalMs,
    cancelOnTimeout: parseBoolean(
      readInput(getenv, "cancel-on-timeout"),
      "cancel-on-timeout",
      false,
    ),
    logTail: parseBoundedInteger(
      readInput(getenv, "log-tail"),
      "log-tail",
      DEFAULT_LOG_TAIL,
      0,
      MAX_LOG_TAIL,
    ),

    githubToken: readInput(getenv, "github-token").trim() || undefined,
    githubStatusContext:
      maxLength(
        readInput(getenv, "github-status-context").trim(),
        "github-status-context",
        MAX_STATUS_CONTEXT_LENGTH,
      ) || undefined,
    reportingMode: parseReportingMode(readInput(getenv, "reporting-mode")),

    manifestPath: manifest?.path,
  };

  return config;
}

function parseApiMode(raw: string): ApiMode {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return "auto";
  }
  if (value === "auto" || value === "cicd" || value === "legacy") {
    return value;
  }
  throw new ConfigError(
    `input \`api-mode\` must be one of \`auto\`, \`cicd\` or \`legacy\`, got \`${raw.trim()}\``,
  );
}

function parseReportingMode(raw: string): ReportingMode {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return "auto";
  }
  switch (value) {
    case "auto":
    case "commit-status":
    case "deployments":
    case "both":
    case "none":
      return value;
    default:
      throw new ConfigError(
        `input \`reporting-mode\` must be one of \`auto\`, \`commit-status\`, \`deployments\`, \`both\` or \`none\`, got \`${raw.trim()}\``,
      );
  }
}
