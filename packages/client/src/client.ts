import { normalizeEndpoint } from "./endpoint.js";
import { ProtocolError } from "./errors.js";
import { HttpTransport, type HttpTransportOptions } from "./http.js";
import {
  type Application,
  type CicdLogsResult,
  type DeploymentView,
  type DeployRequest,
  type LegacyDeployment,
  validateDeployRequest,
} from "./types.js";

const CICD_DEPLOY = "cicd/deploy";
const CICD_DEPLOYMENTS = "cicd/deployments";
const CICD_LOGS_TAIL = 5000;
const LEGACY_LOGS_TAIL = 10_000;

export interface NotployClientOptions extends Omit<HttpTransportOptions, "baseUrl"> {
  endpoint: string;
}

/**
 * A dependency-free client for the Notploy REST API.
 *
 * Two surfaces are modelled: the preferred CI/CD API, which returns the
 * deployment id, accepts run metadata and is idempotent; and the classic
 * endpoints kept for v1 credentials and older instances.
 */
export class NotployClient {
  readonly baseUrl: string;
  private readonly transport: HttpTransport;

  constructor(options: NotployClientOptions) {
    this.baseUrl = normalizeEndpoint(options.endpoint);
    this.transport = new HttpTransport({ ...options, baseUrl: this.baseUrl });
  }

  /** Redact the credential from text that may reach a log. */
  redact(text: string): string {
    return this.transport.redact(text);
  }

  /**
   * Queue a deployment and return the created (or replayed) deployment.
   * Retried only when an idempotency key was sent.
   */
  async cicdDeploy(request: DeployRequest, signal?: AbortSignal): Promise<DeploymentView> {
    validateDeployRequest(request);
    const body = {
      project: request.project || undefined,
      environment: request.environment || undefined,
      application: request.application || undefined,
      service: request.service || undefined,
      serviceType: request.serviceType || undefined,
      title: request.title || undefined,
      description: request.description || undefined,
      source: request.source,
      idempotencyKey: request.idempotencyKey || undefined,
    };
    const view = await this.transport.request<DeploymentView>({
      method: "POST",
      operation: CICD_DEPLOY,
      body,
      retry: Boolean(request.idempotencyKey),
      signal,
    });
    if (!view?.deploymentId) {
      throw new ProtocolError("cicd.deploy", "Notploy did not return a deployment id");
    }
    return view;
  }

  async cicdStatus(deploymentId: string, signal?: AbortSignal): Promise<DeploymentView> {
    const view = await this.transport.request<DeploymentView>({
      method: "GET",
      operation: `${CICD_DEPLOYMENTS}/${encodeURIComponent(deploymentId)}`,
      retry: true,
      signal,
    });
    if (!view) {
      throw new ProtocolError("cicd.status", "Notploy returned an empty deployment status");
    }
    return view;
  }

  async cicdLogs(
    deploymentId: string,
    tail: number,
    signal?: AbortSignal,
  ): Promise<CicdLogsResult> {
    const bounded = Math.min(Math.max(tail, 1), CICD_LOGS_TAIL);
    const result = await this.transport.request<CicdLogsResult>({
      method: "GET",
      operation: `${CICD_DEPLOYMENTS}/${encodeURIComponent(deploymentId)}/logs`,
      query: { tail: String(bounded) },
      retry: true,
      signal,
    });
    return result ?? {};
  }

  /** Never retried: a deployment already cancelled answers 400, not success. */
  async cicdCancel(deploymentId: string, signal?: AbortSignal): Promise<void> {
    await this.transport.request<void>({
      method: "POST",
      operation: `${CICD_DEPLOYMENTS}/${encodeURIComponent(deploymentId)}/cancel`,
      retry: false,
      signal,
    });
  }

  /** Classic trigger. Never retried: it has no idempotency contract. */
  async triggerDeployment(
    applicationId: string,
    title: string,
    description: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.transport.request<void>({
      method: "POST",
      operation: "application.deploy",
      body: {
        applicationId,
        title: title || undefined,
        description: description || undefined,
      },
      retry: false,
      signal,
    });
  }

  async listDeployments(applicationId: string, signal?: AbortSignal): Promise<LegacyDeployment[]> {
    const deployments = await this.transport.request<LegacyDeployment[]>({
      method: "GET",
      operation: "deployment.all",
      query: { applicationId },
      retry: true,
      signal,
    });
    return deployments ?? [];
  }

  async getApplication(applicationId: string, signal?: AbortSignal): Promise<Application> {
    const application = await this.transport.request<Application>({
      method: "GET",
      operation: "application.one",
      query: { applicationId },
      retry: true,
      signal,
    });
    return application ?? {};
  }

  async readDeploymentLogs(
    deploymentId: string,
    tail: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const bounded = Math.min(Math.max(tail, 1), LEGACY_LOGS_TAIL);
    const logs = await this.transport.request<string | { logs?: string }>({
      method: "GET",
      operation: "deployment.readLogs",
      query: { deploymentId, tail: String(bounded) },
      retry: true,
      signal,
    });
    if (typeof logs === "string") {
      return logs;
    }
    return logs?.logs ?? "";
  }

  /** Absolute URL of the log endpoint for the selected API surface. */
  logsUrl(cicd: boolean, deploymentId: string): string {
    if (!deploymentId) {
      return "";
    }
    if (cicd) {
      return `${this.baseUrl}/${CICD_DEPLOYMENTS}/${encodeURIComponent(deploymentId)}/logs`;
    }
    return `${this.baseUrl}/deployment.readLogs?deploymentId=${encodeURIComponent(deploymentId)}`;
  }
}
