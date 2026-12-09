import { type ServiceType, STATUS_CANCELLED, STATUS_DONE, STATUS_ERROR } from "@notploy/client";

export type ResultMode = "cicd" | "legacy";

export interface DeploymentResult {
  mode: ResultMode;

  serviceId?: string;
  serviceType?: ServiceType;
  serviceName?: string;
  applicationId?: string;
  applicationName?: string;
  projectId?: string;
  projectName?: string;
  environmentId?: string;
  environmentName?: string;

  deploymentId: string;
  status: string;
  error?: string;

  /** Public URL of the deployed application, when the server reports one. */
  url?: string;
  /** Dashboard/details page of the target. */
  detailsUrl?: string;
  /** Authenticated API endpoint returning this deployment's log. */
  logsUrl?: string;

  /** The CI/CD API replayed an existing deployment instead of queueing one. */
  idempotent: boolean;
  /** `wait: false`; the request was accepted but the outcome is unknown. */
  accepted: boolean;

  revision?: string;
  correlationId?: string;
  externalId?: string;

  logExcerpt?: string;
  durationMs: number;
}

export function resultFailed(result: DeploymentResult | undefined): boolean {
  return result?.status === STATUS_ERROR;
}

export function resultCancelled(result: DeploymentResult | undefined): boolean {
  return result?.status === STATUS_CANCELLED;
}

export function resultSucceeded(result: DeploymentResult | undefined): boolean {
  return result?.status === STATUS_DONE;
}

/** Commit-status vocabulary; anything unknown stays pending. */
export function commitStatusState(status: string): "pending" | "success" | "failure" | "error" {
  switch (status) {
    case STATUS_DONE:
      return "success";
    case STATUS_ERROR:
      return "failure";
    case STATUS_CANCELLED:
      return "error";
    default:
      return "pending";
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case STATUS_DONE:
      return "✅ success";
    case STATUS_ERROR:
      return "❌ failed";
    case STATUS_CANCELLED:
      return "⚠️ cancelled";
    case "queued":
      return "🕓 queued";
    case "running":
      return "⏳ running";
    case "triggered":
      return "🚀 triggered";
    case "":
      return "";
    default:
      return status;
  }
}

export function statusDescription(status: string): string {
  switch (status) {
    case "triggered":
      return "deployment triggered";
    case "queued":
      return "deployment queued";
    case "running":
      return "deployment in progress";
    case STATUS_DONE:
      return "deployment succeeded";
    case STATUS_ERROR:
      return "deployment failed";
    case STATUS_CANCELLED:
      return "deployment cancelled";
    default:
      return status;
  }
}
