import type { CiRunContext } from "@notploy/core";

/** The subset of the GitHub Actions runtime context the action uses. */
export interface GitHubContext {
  repository: string;
  ref: string;
  refName: string;
  sha: string;
  actor: string;
  eventName: string;
  runId: string;
  runNumber: string;
  runAttempt: string;
  serverUrl: string;
  apiUrl: string;
  workflow: string;
}

export type Getenv = (name: string) => string | undefined;

export function loadGitHubContext(getenv: Getenv): GitHubContext {
  const read = (name: string) => (getenv(name) ?? "").trim();
  return {
    repository: read("GITHUB_REPOSITORY"),
    ref: read("GITHUB_REF"),
    refName: read("GITHUB_REF_NAME"),
    sha: read("GITHUB_SHA"),
    actor: read("GITHUB_ACTOR"),
    eventName: read("GITHUB_EVENT_NAME"),
    runId: read("GITHUB_RUN_ID"),
    runNumber: read("GITHUB_RUN_NUMBER"),
    runAttempt: read("GITHUB_RUN_ATTEMPT"),
    serverUrl: read("GITHUB_SERVER_URL"),
    apiUrl: read("GITHUB_API_URL"),
    workflow: read("GITHUB_WORKFLOW"),
  };
}

export function shortSha(context: GitHubContext): string {
  return context.sha.length > 7 ? context.sha.slice(0, 7) : context.sha;
}

export function commitUrl(context: GitHubContext): string {
  if (!context.serverUrl || !context.repository || !context.sha) {
    return "";
  }
  return `${trimSlash(context.serverUrl)}/${context.repository}/commit/${context.sha}`;
}

export function runUrl(context: GitHubContext): string {
  if (!context.serverUrl || !context.repository || !context.runId) {
    return "";
  }
  return `${trimSlash(context.serverUrl)}/${context.repository}/actions/runs/${context.runId}`;
}

export function runNumberValue(context: GitHubContext): number {
  const value = Number.parseInt(context.runNumber.trim(), 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** `owner/repository@abc1234`, or the most specific part known. */
export function revisionLabel(context: GitHubContext): string {
  if (context.repository && shortSha(context)) {
    return `${context.repository}@${shortSha(context)}`;
  }
  return context.repository || shortSha(context);
}

/**
 * The idempotency key that makes one workflow attempt equal one deployment of
 * one target. Re-running the job uses a new attempt and therefore deploys again.
 * It is empty outside GitHub Actions, where there is no run to key on.
 */
export function defaultIdempotencyKey(
  context: GitHubContext,
  options: { operation?: string; target?: string } = {},
): string {
  if (!context.runId) {
    return "";
  }
  const attempt = context.runAttempt || "1";
  const operation = sanitizeKeyPart(options.operation || "deploy");
  const target = sanitizeKeyPart(options.target || "");
  return ["gha", context.runId, attempt, target, operation]
    .filter((part) => part !== "")
    .join("-")
    .slice(0, 300);
}

/** Human-readable deployment title derived from public run metadata only. */
export function deploymentTitle(context: GitHubContext): string {
  const parts: string[] = [];
  if (context.workflow) {
    parts.push(context.workflow);
  }
  if (context.runNumber) {
    parts.push(`#${context.runNumber}`);
  }
  const revision = revisionLabel(context);
  if (revision) {
    parts.push(revision);
  }
  if (parts.length === 0) {
    return "GitHub Actions deployment";
  }
  return `GitHub Actions: ${parts.join(" ")}`;
}

/** Human-readable deployment description derived from public run metadata only. */
export function deploymentDescription(context: GitHubContext): string {
  const parts: string[] = [];
  if (context.eventName) {
    parts.push(`event ${context.eventName}`);
  }
  if (context.ref) {
    parts.push(`ref ${context.ref}`);
  }
  if (context.actor) {
    parts.push(`by ${context.actor}`);
  }
  if (context.runId) {
    parts.push(`run ${context.runId}`);
  }
  return parts.join(", ");
}

/** Render the accessor as the provider-neutral CI run context. */
export function toCiRunContext(context: GitHubContext): CiRunContext {
  return {
    provider: "github",
    repository: context.repository,
    commitSha: context.sha,
    ref: context.ref,
    workflow: context.workflow,
    runId: context.runId,
    runAttempt: context.runAttempt,
    runUrl: runUrl(context),
    runNumber: runNumberValue(context),
    actor: context.actor,
    eventName: context.eventName,
    serverUrl: context.serverUrl,
  };
}

function sanitizeKeyPart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
