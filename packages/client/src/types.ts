import { ConfigError } from "./errors.js";

export const STATUS_QUEUED = "queued";
export const STATUS_RUNNING = "running";
export const STATUS_DONE = "done";
export const STATUS_ERROR = "error";
export const STATUS_CANCELLED = "cancelled";
/** Reported by the action when `wait` is false and no state was observed. */
export const STATUS_TRIGGERED = "triggered";

export type DeploymentStatus =
  | typeof STATUS_QUEUED
  | typeof STATUS_RUNNING
  | typeof STATUS_DONE
  | typeof STATUS_ERROR
  | typeof STATUS_CANCELLED
  | typeof STATUS_TRIGGERED
  | "unknown";

export type ApiMode = "auto" | "cicd" | "legacy";
export type ServiceType = "application" | "compose";

/** The `source` object persisted next to a CI/CD deployment. */
export interface SourceMetadata {
  provider: string;
  repository: string;
  commitSha: string;
  ref?: string;
  workflow?: string;
  runId?: string;
  runUrl?: string;
  runNumber?: number;
  actor?: string;
  environment?: string;
}

export interface DeployRequest {
  project?: string;
  environment?: string;
  /** v1-compatible Application target (id, appName or dashboard name). */
  application?: string;
  /** v2 service target: an authorized alias or a stable server id. */
  service?: string;
  serviceType?: ServiceType;
  title?: string;
  description?: string;
  source: SourceMetadata;
  idempotencyKey?: string;
}

const COMMIT_SHA = /^[0-9a-f]{7,64}$/i;

/** Reject locally what Notploy would reject with a 400, with an actionable text. */
export function validateDeployRequest(request: DeployRequest): void {
  const application = request.application?.trim() ?? "";
  const service = request.service?.trim() ?? "";

  if (!application && !service) {
    throw new ConfigError("a `service` or `application-id` target is required");
  }
  if (request.serviceType === "compose" && !service) {
    throw new ConfigError("a compose target requires the `service` input");
  }
  if (request.serviceType === "compose" && application) {
    throw new ConfigError("`application-id` cannot target a compose service; use `service`");
  }
  if (!request.source.repository || request.source.repository.length < 3) {
    throw new ConfigError(
      "the CI context is incomplete: repository is missing (required by the CI/CD API)",
    );
  }
  if (!COMMIT_SHA.test(request.source.commitSha)) {
    throw new ConfigError(
      `the CI context is incomplete: ${request.source.commitSha || "the commit sha"} is not a valid commit sha (required by the CI/CD API)`,
    );
  }
  for (const [name, value, limit] of [
    ["ref", request.source.ref, 300],
    ["workflow", request.source.workflow, 300],
    ["actor", request.source.actor, 300],
    ["runId", request.source.runId, 100],
    ["environment", request.source.environment, 200],
  ] as const) {
    if (value && value.length > limit) {
      throw new ConfigError(`the CI context exceeds the ${name} length the CI/CD API accepts`);
    }
  }
  if (request.source.runUrl) {
    if (request.source.runUrl.length > 500) {
      throw new ConfigError("the CI run URL must be at most 500 characters");
    }
    let parsed: URL;
    try {
      parsed = new URL(request.source.runUrl);
    } catch {
      throw new ConfigError("the CI run URL is not a valid http(s) URL");
    }
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !parsed.hostname) {
      throw new ConfigError("the CI run URL is not a valid http(s) URL");
    }
  }
  if ((request.title?.length ?? 0) > 200) {
    throw new ConfigError(
      `input \`title\` must be at most 200 characters, got ${request.title?.length}`,
    );
  }
  if ((request.description?.length ?? 0) > 2000) {
    throw new ConfigError(
      `input \`description\` must be at most 2000 characters, got ${request.description?.length}`,
    );
  }
  if ((request.idempotencyKey?.length ?? 0) > 300) {
    throw new ConfigError(
      `input \`idempotency-key\` must be at most 300 characters, got ${request.idempotencyKey?.length}`,
    );
  }
}

/** The deployment payload returned by `cicd.deploy`, `cicd.status` and `cicd.list`. */
export interface DeploymentView {
  deploymentId: string;
  status?: string;
  githubStatus?: string;
  queued?: boolean;
  title?: string;
  description?: string;
  errorMessage?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  logsAvailable?: boolean;

  applicationId?: string;
  projectId?: string;
  environmentId?: string;
  serviceId?: string;
  serviceType?: ServiceType;
  projectName?: string;
  environmentName?: string;
  applicationName?: string;
  serviceName?: string;

  /** Dashboard page of the target (Notploy has no per-deployment page yet). */
  deploymentUrl?: string;
  /** Public URL of the application, when it has a domain. */
  environmentUrl?: string;

  /** Immutable revision the server actually deployed, when it reports one. */
  revision?: string;
  correlationId?: string;
  externalId?: string;

  cicd?: CicdDeploymentMetadata;
  idempotent?: boolean;
  message?: string;
}

export interface CicdDeploymentMetadata {
  provider?: string;
  repository?: string;
  commitSha?: string;
  ref?: string;
  workflow?: string;
  workflowRunId?: string;
  workflowRunUrl?: string;
  runNumber?: number;
  actor?: string;
  externalId?: string;
}

/** Fold the synthetic `queued` state into the status vocabulary. */
export function effectiveStatus(view: DeploymentView): DeploymentStatus {
  if (view.queued && (view.status === STATUS_RUNNING || !view.status)) {
    return STATUS_QUEUED;
  }
  switch (view.status) {
    case STATUS_QUEUED:
    case STATUS_RUNNING:
    case STATUS_DONE:
    case STATUS_ERROR:
    case STATUS_CANCELLED:
      return view.status;
    case undefined:
    case "":
      return STATUS_RUNNING;
    default:
      return "unknown";
  }
}

export function isTerminalStatus(status: string): boolean {
  return status === STATUS_DONE || status === STATUS_ERROR || status === STATUS_CANCELLED;
}

/** One deployment record as returned by `deployment.all` (classic surface). */
export interface LegacyDeployment {
  deploymentId: string;
  title?: string;
  description?: string;
  status?: string;
  applicationId?: string | null;
  createdAt?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  errorMessage?: string | null;
}

/** One domain attached to an application (`application.one`). */
export interface Domain {
  host?: string;
  https?: boolean;
  port?: number;
  path?: string;
  enabled?: boolean | null;
}

export interface Application {
  applicationId?: string;
  name?: string;
  appName?: string;
  applicationStatus?: string;
  domains?: Domain[];
}

/** A domain as a browsable URL, or "" when it has no host. */
export function domainUrl(domain: Domain): string {
  const host = (domain.host ?? "").trim();
  if (!host) {
    return "";
  }
  const scheme = domain.https ? "https" : "http";
  const path = (domain.path ?? "").replace(/^\/+|\/+$/g, "");
  return path ? `${scheme}://${host}/${path}` : `${scheme}://${host}`;
}

/** The first enabled domain, preferring HTTPS. `null` when none is served. */
export function applicationPublicUrl(application: Application): string {
  let fallback = "";
  for (const domain of application.domains ?? []) {
    if (domain.enabled === false) {
      continue;
    }
    const url = domainUrl(domain);
    if (!url) {
      continue;
    }
    if (domain.https) {
      return url;
    }
    if (!fallback) {
      fallback = url;
    }
  }
  return fallback;
}

export function applicationDisplayName(application: Application): string {
  return application.name || application.appName || application.applicationId || "";
}

export interface CicdLogsResult {
  deploymentId?: string;
  status?: string;
  logs?: string;
  lineCount?: number;
  tail?: number;
  truncated?: boolean;
}
