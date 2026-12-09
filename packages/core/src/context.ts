import type { ServiceType, SourceMetadata } from "@notploy/client";

/** Provider-neutral description of one CI run. */
export interface CiRunContext {
  provider: string;
  repository: string;
  commitSha: string;
  ref?: string;
  workflow?: string;
  runId?: string;
  runAttempt?: string;
  runUrl?: string;
  runNumber?: number;
  actor?: string;
  eventName?: string;
  serverUrl?: string;
  environment?: string;
}

export function shortSha(sha: string): string {
  return sha.length > 7 ? sha.slice(0, 7) : sha;
}

export function revisionLabel(context: CiRunContext): string {
  if (context.repository && shortSha(context.commitSha)) {
    return `${context.repository}@${shortSha(context.commitSha)}`;
  }
  return context.repository || shortSha(context.commitSha);
}

export function defaultIdempotencyKey(context: CiRunContext, operation = "deploy"): string {
  if (!context.runId) {
    return "";
  }
  const attempt = context.runAttempt?.trim() || "1";
  return `${context.provider}-${context.runId}-${attempt}-${operation}`;
}

export function toSourceMetadata(
  context: CiRunContext,
  overrides: { ref?: string; revision?: string } = {},
): SourceMetadata {
  return {
    provider: context.provider,
    repository: context.repository,
    commitSha: overrides.revision || context.commitSha,
    ref: overrides.ref || context.ref,
    workflow: context.workflow,
    runId: context.runId,
    runUrl: context.runUrl,
    runNumber: context.runNumber,
    actor: context.actor,
    environment: context.environment,
  };
}

export interface ServiceTarget {
  type: ServiceType;
  id: string;
}
