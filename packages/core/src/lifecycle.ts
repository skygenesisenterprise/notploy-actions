import {
  type APIError,
  type ApiMode,
  type Application,
  applicationPublicUrl,
  type CicdLogsResult,
  ConfigError,
  type DeploymentView,
  type DeployRequest,
  effectiveStatus,
  isCicdUnavailable,
  isTerminalStatus,
  type LegacyDeployment,
  NotployError,
  type ServiceType,
  type SourceMetadata,
  STATUS_CANCELLED,
  STATUS_DONE,
  STATUS_ERROR,
  STATUS_RUNNING,
  STATUS_TRIGGERED,
  TimeoutError,
  validateDeployRequest,
} from "@notploy/client";
import type { Logger } from "./logger.js";
import { silentLogger } from "./logger.js";
import type { DeploymentResult } from "./result.js";
import { boundedLogExcerpt, quoteLogLine } from "./security.js";

/** A lifecycle error that may carry the deployment it already created. */
export class LifecycleError extends NotployError {
  readonly deployed: boolean;

  constructor(message: string, options: { cause?: unknown; deployed?: boolean } = {}) {
    super("lifecycle", message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "LifecycleError";
    this.deployed = options.deployed ?? false;
  }
}

export class AmbiguousDeploymentError extends Error {
  readonly count: number;

  constructor(count: number) {
    super(`${count} deployments started since the first listing share this title and description`);
    this.name = "AmbiguousDeploymentError";
    this.count = count;
  }
}

/** The slice of the Notploy client the lifecycle needs. */
export interface LifecycleClient {
  cicdDeploy(request: DeployRequest, signal?: AbortSignal): Promise<DeploymentView>;
  cicdStatus(deploymentId: string, signal?: AbortSignal): Promise<DeploymentView>;
  cicdLogs(deploymentId: string, tail: number, signal?: AbortSignal): Promise<CicdLogsResult>;
  cicdCancel(deploymentId: string, signal?: AbortSignal): Promise<void>;
  triggerDeployment(
    applicationId: string,
    title: string,
    description: string,
    signal?: AbortSignal,
  ): Promise<void>;
  listDeployments(applicationId: string, signal?: AbortSignal): Promise<LegacyDeployment[]>;
  getApplication(applicationId: string, signal?: AbortSignal): Promise<Application>;
  readDeploymentLogs(deploymentId: string, tail: number, signal?: AbortSignal): Promise<string>;
  logsUrl(cicd: boolean, deploymentId: string): string;
}

export interface DeploymentEvent {
  deploymentId?: string;
  status: string;
  serviceName?: string;
  url?: string;
}

export interface DeploymentParams {
  mode: ApiMode;

  service?: string;
  serviceType?: ServiceType;
  applicationId?: string;
  project?: string;
  environment?: string;

  title: string;
  description: string;
  source: SourceMetadata;
  idempotencyKey?: string;

  wait: boolean;
  timeoutMs: number;
  pollIntervalMs: number;
  cancelOnTimeout: boolean;
  logTail: number;

  /** Aborted when the job is cancelled. */
  signal?: AbortSignal;
  /** Redact credentials from diagnostics before they are printed. */
  redactText?: (text: string) => string;

  onEvent?: (event: DeploymentEvent) => void | Promise<void>;
}

/**
 * The result of one lifecycle run. `result` is present as soon as Notploy
 * created a deployment, even when `error` is set, so the caller can still
 * publish the id, status and logs it observed.
 */
export interface DeploymentOutcome {
  result?: DeploymentResult;
  error?: unknown;
}

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const MAX_CONSECUTIVE_ERRORS = 5;
const URL_LOOKUP_TIMEOUT_MS = 10_000;
const LOGS_TIMEOUT_MS = 15_000;

/**
 * The provider-neutral deployment lifecycle: resolve, submit with an
 * idempotency key, observe the exact deployment id, settle, collect logs.
 *
 * It never reads environment variables and contains no GitHub-specific logic.
 */
export class DeploymentLifecycle {
  private readonly client: LifecycleClient;
  private readonly logger: Logger;

  constructor(client: LifecycleClient, logger: Logger = silentLogger) {
    this.client = client;
    this.logger = logger;
  }

  async run(params: DeploymentParams): Promise<DeploymentOutcome> {
    if (!params.service && !params.applicationId) {
      throw new ConfigError("a `service` or `application-id` target is required");
    }
    const mode: ApiMode = params.mode || "auto";
    if (mode !== "auto" && mode !== "cicd" && mode !== "legacy") {
      throw new ConfigError(`unknown api mode \`${mode}\``);
    }

    const pollIntervalMs =
      params.pollIntervalMs > 0 ? params.pollIntervalMs : DEFAULT_POLL_INTERVAL_MS;
    const timeoutMs = params.wait
      ? params.timeoutMs > 0
        ? params.timeoutMs
        : DEFAULT_TIMEOUT_MS
      : params.timeoutMs;
    const normalized: DeploymentParams = { ...params, pollIntervalMs, timeoutMs };
    const started = Date.now();

    if (mode === "auto" || mode === "cicd") {
      const outcome = await this.runCicd(normalized, started);
      if (
        outcome.result ||
        outcome.error === undefined ||
        mode === "cicd" ||
        !isCicdUnavailableDeep(outcome.error)
      ) {
        return outcome;
      }
      this.logger.warning(`The CI/CD API is unavailable: ${errorMessage(outcome.error)}`);
      this.logger.warning(
        "Falling back to the classic endpoints (set `api-mode: cicd` to fail instead of falling back)",
      );
    }

    return this.runLegacy(normalized, started);
  }

  private async runCicd(params: DeploymentParams, started: number): Promise<DeploymentOutcome> {
    const request: DeployRequest = {
      project: params.project,
      environment: params.environment,
      application: params.applicationId,
      service: params.applicationId ? undefined : params.service,
      serviceType: params.applicationId ? "application" : params.serviceType,
      title: params.title,
      description: params.description,
      source: params.source,
      idempotencyKey: params.idempotencyKey,
    };
    validateDeployRequest(request);

    const target = params.applicationId
      ? `application ${params.applicationId}`
      : `service ${params.service}`;
    this.logger.info(`Requesting a deployment of ${target} through the Notploy CI/CD API`);

    let view: DeploymentView;
    try {
      view = await this.client.cicdDeploy(request, params.signal);
    } catch (error) {
      if (params.signal?.aborted) {
        return {
          error: new LifecycleError("the deployment request was cancelled", { cause: error }),
        };
      }
      return {
        error: new LifecycleError(`trigger deployment: ${errorMessage(error)}`, { cause: error }),
      };
    }

    const result = createResult("cicd", view, this.client.logsUrl(true, view.deploymentId));
    this.logDeploymentAccepted(view);

    await this.emit(params, {
      deploymentId: view.deploymentId,
      status: effectiveStatus(view),
      serviceName: result.serviceName,
      url: view.deploymentUrl,
    });

    if (!params.wait) {
      result.accepted = true;
      result.durationMs = Date.now() - started;
      result.url = result.url || (await this.resolvePublicUrl(params, view));
      return { result };
    }

    const wait = createWaitSignal(params.signal, params.timeoutMs);
    let latest: DeploymentView | undefined;
    try {
      latest = await this.waitCicd(params, result, wait.signal);
      this.applyCicdView(result, latest);
      result.durationMs = Date.now() - started;
      result.url = result.url || (await this.resolvePublicUrl(params, latest));
      const error = await this.settleCicd(params, result);
      return error ? { result, error } : { result };
    } catch (error) {
      result.durationMs = Date.now() - started;
      if (latest) {
        this.applyCicdView(result, latest);
      }

      if (wait.timedOut()) {
        if (params.cancelOnTimeout) {
          await this.bestEffortCancel(result.deploymentId);
        } else {
          this.logger.warning(
            `Deployment ${result.deploymentId} keeps running in Notploy; set \`cancel-on-timeout: true\` to stop it when the wait gives up`,
          );
        }
        return {
          result,
          error: new TimeoutError(
            `deployment ${result.deploymentId} did not reach a final state within ${formatDuration(params.timeoutMs)}`,
          ),
        };
      }
      if (params.signal?.aborted) {
        if (params.cancelOnTimeout) {
          await this.bestEffortCancel(result.deploymentId);
        }
        return {
          result,
          error: new LifecycleError("the deployment wait was cancelled", {
            cause: error,
            deployed: true,
          }),
        };
      }
      return { result, error };
    } finally {
      wait.dispose();
    }
  }

  private async waitCicd(
    params: DeploymentParams,
    result: DeploymentResult,
    signal: AbortSignal,
  ): Promise<DeploymentView> {
    let consecutiveErrors = 0;
    let lastReported = result.status;

    for (;;) {
      if (signal.aborted) {
        break;
      }
      try {
        const view = await this.client.cicdStatus(result.deploymentId, signal);
        consecutiveErrors = 0;
        this.applyCicdView(result, view);
        const status = effectiveStatus(view);
        if (status !== lastReported) {
          this.logger.info(
            lastReported
              ? `Deployment ${view.deploymentId} is now ${status}`
              : `Deployment ${view.deploymentId} is ${status}`,
          );
          lastReported = status;
          await this.emit(params, {
            deploymentId: view.deploymentId,
            status,
            serviceName: result.serviceName,
            url: view.deploymentUrl,
          });
        }
        if (isTerminalStatus(status)) {
          return view;
        }
      } catch (error) {
        if (signal.aborted) {
          break;
        }
        consecutiveErrors += 1;
        this.logger.warning(
          `Could not read the deployment status (attempt ${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}): ${errorMessage(error)}`,
        );
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          throw new LifecycleError(
            `gave up after ${consecutiveErrors} failed status lookups: ${errorMessage(error)}`,
            { cause: error, deployed: true },
          );
        }
      }

      await sleep(params.pollIntervalMs, signal);
    }

    throw new LifecycleError("the deployment wait was cancelled", { deployed: true });
  }

  private async settleCicd(
    params: DeploymentParams,
    result: DeploymentResult,
  ): Promise<Error | undefined> {
    switch (result.status) {
      case STATUS_DONE:
      case "":
        return undefined;
      case STATUS_CANCELLED:
        this.logger.warning(`Deployment ${result.deploymentId} was cancelled in Notploy`);
        await this.collectLogs(params, result, true);
        return undefined;
      default: {
        await this.collectLogs(params, result, true);
        const message = result.error?.trim() || "the deployment failed without an error message";
        result.error = message;
        return new LifecycleError(`deployment ${result.deploymentId} failed: ${message}`, {
          deployed: true,
        });
      }
    }
  }

  private async runLegacy(params: DeploymentParams, started: number): Promise<DeploymentOutcome> {
    const applicationId = params.applicationId;
    if (!applicationId) {
      return {
        error: new ConfigError(
          "the classic API requires `application-id`; compose targets need the CI/CD API (`api-mode: cicd`)",
        ),
      };
    }

    const wait = createWaitSignal(params.signal, params.timeoutMs);
    try {
      let known: Set<string> | undefined;
      try {
        known = new Set(
          (await this.client.listDeployments(applicationId, wait.signal)).map(
            (deployment) => deployment.deploymentId,
          ),
        );
      } catch (error) {
        if (!params.wait) {
          this.logger.warning(
            `Could not list existing deployments, the deployment id will not be reported: ${errorMessage(error)}`,
          );
        } else if (wait.timedOut()) {
          return {
            error: new TimeoutError(
              `listing existing deployments did not complete within ${formatDuration(params.timeoutMs)}`,
            ),
          };
        } else {
          return {
            error: new LifecycleError(`list existing deployments: ${errorMessage(error)}`, {
              cause: error,
            }),
          };
        }
      }

      this.logger.info(
        `Triggering deployment for application ${applicationId} through the classic API`,
      );
      try {
        await this.client.triggerDeployment(
          applicationId,
          params.title,
          params.description,
          wait.signal,
        );
      } catch (error) {
        if (params.signal?.aborted) {
          return {
            error: new LifecycleError("the deployment request was cancelled", { cause: error }),
          };
        }
        return {
          error: new LifecycleError(`trigger deployment: ${errorMessage(error)}`, {
            cause: error,
          }),
        };
      }

      const result: DeploymentResult = {
        mode: "legacy",
        applicationId,
        deploymentId: "",
        status: STATUS_TRIGGERED,
        idempotent: false,
        accepted: true,
        logsUrl: this.client.logsUrl(false, ""),
        durationMs: 0,
      };

      const info = await this.applicationInfo(applicationId, wait.signal);
      result.url = info.url || undefined;
      result.applicationName = info.name || undefined;

      await this.emit(params, {
        status: STATUS_TRIGGERED,
        serviceName: result.applicationName,
      });

      if (!params.wait) {
        if (known) {
          try {
            const deployment = await this.findNewDeployment(
              applicationId,
              params,
              known,
              wait.signal,
            );
            if (deployment) {
              applyLegacyDeployment(result, deployment);
              result.logsUrl = this.client.logsUrl(false, deployment.deploymentId);
            }
          } catch (error) {
            this.logger.warning(`Could not identify this run's deployment: ${errorMessage(error)}`);
          }
        }
        result.durationMs = Date.now() - started;
        return { result };
      }

      try {
        const deployment = await this.waitLegacy(params, result, known, wait.signal);
        if (wait.timedOut()) {
          return {
            result,
            error: new TimeoutError(
              `deployment did not reach a final state within ${formatDuration(params.timeoutMs)}`,
            ),
          };
        }
        if (params.signal?.aborted) {
          return {
            result,
            error: new LifecycleError("the deployment wait was cancelled", { deployed: true }),
          };
        }

        result.durationMs = Date.now() - started;
        applyLegacyDeployment(result, deployment);
        result.logsUrl = this.client.logsUrl(false, deployment.deploymentId);

        if (deployment.status === STATUS_ERROR) {
          await this.collectLogs(params, result, false);
          const message = result.error?.trim() || "the deployment failed without an error message";
          return {
            result,
            error: new LifecycleError(`deployment ${deployment.deploymentId} failed: ${message}`, {
              deployed: true,
            }),
          };
        }
        if (deployment.status === STATUS_CANCELLED) {
          this.logger.warning(`Deployment ${deployment.deploymentId} was cancelled in Notploy`);
          await this.collectLogs(params, result, false);
        }
        return { result };
      } catch (error) {
        result.durationMs = Date.now() - started;
        if (wait.timedOut()) {
          if (params.cancelOnTimeout) {
            this.logger.warning(
              "The classic API cannot cancel a deployment; it keeps running in Notploy",
            );
          }
          return {
            result,
            error: new TimeoutError(
              `deployment did not reach a final state within ${formatDuration(params.timeoutMs)}`,
            ),
          };
        }
        if (params.signal?.aborted) {
          return {
            result,
            error: new LifecycleError("the deployment wait was cancelled", {
              cause: error,
              deployed: true,
            }),
          };
        }
        return { result, error };
      }
    } finally {
      wait.dispose();
    }
  }

  private async waitLegacy(
    params: DeploymentParams,
    result: DeploymentResult,
    known: Set<string> | undefined,
    signal: AbortSignal,
  ): Promise<LegacyDeployment> {
    let consecutiveErrors = 0;
    let warnedAmbiguity = false;
    let lastReported = "";

    for (;;) {
      if (signal.aborted) {
        break;
      }
      try {
        const deployment = await this.findNewDeployment(
          params.applicationId as string,
          params,
          known,
          signal,
        );
        consecutiveErrors = 0;
        if (deployment) {
          const status = deployment.status ?? STATUS_RUNNING;
          if (status !== lastReported) {
            this.logger.info(
              lastReported
                ? `Deployment ${deployment.deploymentId} is now ${status}`
                : `Deployment ${deployment.deploymentId} is ${status}`,
            );
            lastReported = status;
            await this.emit(params, {
              deploymentId: deployment.deploymentId,
              status,
              serviceName: result.applicationName,
            });
          }
          if (isTerminalStatus(status)) {
            return deployment;
          }
        }
      } catch (error) {
        if (signal.aborted) {
          break;
        }
        if (error instanceof AmbiguousDeploymentError) {
          if (!warnedAmbiguity) {
            this.logger.warning(
              `${error.message}; the deployment id of this run cannot be reported, and the wait may time out`,
            );
            warnedAmbiguity = true;
          }
        } else {
          consecutiveErrors += 1;
          this.logger.warning(
            `Could not read the deployment status (attempt ${consecutiveErrors}/${MAX_CONSECUTIVE_ERRORS}): ${errorMessage(error)}`,
          );
          if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            throw new LifecycleError(
              `gave up after ${consecutiveErrors} failed status lookups: ${errorMessage(error)}`,
              { cause: error, deployed: true },
            );
          }
        }
      }

      await sleep(params.pollIntervalMs, signal);
    }

    throw new LifecycleError("the deployment wait was cancelled", { deployed: true });
  }

  private async findNewDeployment(
    applicationId: string,
    params: DeploymentParams,
    known: Set<string> | undefined,
    signal: AbortSignal,
  ): Promise<LegacyDeployment | null> {
    const deployments = await this.client.listDeployments(applicationId, signal);
    const expectedTitle = params.title || "Manual deployment";
    const matched = deployments.filter(
      (deployment) =>
        !(known?.has(deployment.deploymentId) ?? false) &&
        deployment.title === expectedTitle &&
        deployment.description === params.description,
    );

    if (matched.length === 0) {
      return null;
    }
    if (matched.length === 1) {
      return matched[0] as LegacyDeployment;
    }
    throw new AmbiguousDeploymentError(matched.length);
  }

  private async collectLogs(
    params: DeploymentParams,
    result: DeploymentResult,
    cicd: boolean,
  ): Promise<void> {
    if (params.logTail <= 0 || !result.deploymentId) {
      return;
    }

    const signal = AbortSignal.timeout(LOGS_TIMEOUT_MS);
    let text: string;
    try {
      text = cicd
        ? ((await this.client.cicdLogs(result.deploymentId, params.logTail, signal)).logs ?? "")
        : await this.client.readDeploymentLogs(result.deploymentId, params.logTail, signal);
    } catch (error) {
      this.logger.warning(`Could not read the deployment log: ${errorMessage(error)}`);
      return;
    }

    text = text.replace(/[\r\n]+$/, "");
    if (!text) {
      return;
    }

    const safe = params.redactText ? params.redactText(text) : text;
    result.logExcerpt = safe;
    this.logger.info(`Last lines of deployment ${result.deploymentId}:`);
    for (const line of safe.split("\n")) {
      this.logger.info(quoteLogLine(line));
    }
  }

  private async resolvePublicUrl(
    params: DeploymentParams,
    view: DeploymentView | undefined,
  ): Promise<string> {
    if (view?.environmentUrl) {
      return view.environmentUrl;
    }
    const applicationId = view?.applicationId ?? params.applicationId;
    if (!applicationId) {
      return "";
    }

    const signal = params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(URL_LOOKUP_TIMEOUT_MS)])
      : AbortSignal.timeout(URL_LOOKUP_TIMEOUT_MS);
    try {
      const application = await this.client.getApplication(applicationId, signal);
      return applicationPublicUrl(application);
    } catch (error) {
      this.logger.warning(`Could not resolve the application URL: ${errorMessage(error)}`);
      return "";
    }
  }

  private async applicationInfo(
    applicationId: string,
    signal: AbortSignal,
  ): Promise<{ url: string; name: string }> {
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(URL_LOOKUP_TIMEOUT_MS)]);
    try {
      const application = await this.client.getApplication(applicationId, lookup);
      return {
        url: applicationPublicUrl(application),
        name: application.name || application.appName || "",
      };
    } catch (error) {
      this.logger.warning(`Could not resolve the application URL: ${errorMessage(error)}`);
      return { url: "", name: "" };
    }
  }

  private logDeploymentAccepted(view: DeploymentView): void {
    if (view.idempotent) {
      this.logger.info(
        `Notploy already recorded deployment ${view.deploymentId} for this run; not queueing another one`,
      );
      return;
    }
    const message = view.message?.trim();
    if (message) {
      this.logger.info(`Deployment ${view.deploymentId} queued: ${message}`);
      return;
    }
    this.logger.info(`Deployment ${view.deploymentId} queued`);
  }

  private applyCicdView(result: DeploymentResult, view: DeploymentView | undefined): void {
    if (!view) {
      return;
    }
    if (view.deploymentId) {
      result.deploymentId = view.deploymentId;
    }
    const status = effectiveStatus(view);
    if (status) {
      result.status = status;
    }
    result.serviceId = firstNonEmpty(view.serviceId, view.applicationId, result.serviceId);
    result.serviceType = view.serviceType ?? result.serviceType;
    result.serviceName = firstNonEmpty(view.serviceName, view.applicationName, result.serviceName);
    result.applicationId = firstNonEmpty(view.applicationId, result.applicationId);
    result.applicationName = firstNonEmpty(view.applicationName, result.applicationName);
    result.projectId = firstNonEmpty(view.projectId, result.projectId);
    result.projectName = firstNonEmpty(view.projectName, result.projectName);
    result.environmentId = firstNonEmpty(view.environmentId, result.environmentId);
    result.environmentName = firstNonEmpty(view.environmentName, result.environmentName);
    result.detailsUrl = firstNonEmpty(view.deploymentUrl, result.detailsUrl);
    result.error = view.errorMessage?.trim() || undefined;
    if (view.environmentUrl && !result.url) {
      result.url = view.environmentUrl;
    }
    result.revision = firstNonEmpty(view.revision, result.revision);
    result.correlationId = firstNonEmpty(view.correlationId, result.correlationId);
    result.externalId = firstNonEmpty(view.externalId, result.externalId);
  }

  private async emit(params: DeploymentParams, event: DeploymentEvent): Promise<void> {
    if (!params.onEvent) {
      return;
    }
    try {
      await params.onEvent(event);
    } catch (error) {
      this.logger.warning(`Could not report the deployment state: ${errorMessage(error)}`);
    }
  }

  private async bestEffortCancel(deploymentId: string): Promise<void> {
    if (!deploymentId) {
      return;
    }
    try {
      await this.client.cicdCancel(deploymentId, AbortSignal.timeout(LOGS_TIMEOUT_MS));
      this.logger.warning(`Cancelled deployment ${deploymentId} in Notploy`);
    } catch (error) {
      this.logger.warning(`Could not cancel deployment ${deploymentId}: ${errorMessage(error)}`);
    }
  }
}

function createResult(
  mode: "cicd" | "legacy",
  view: DeploymentView,
  logsUrl: string,
): DeploymentResult {
  const result: DeploymentResult = {
    mode,
    deploymentId: view.deploymentId,
    status: effectiveStatus(view),
    idempotent: Boolean(view.idempotent),
    accepted: false,
    logsUrl,
    durationMs: 0,
  };
  applyCicdFields(result, view);
  return result;
}

function applyCicdFields(result: DeploymentResult, view: DeploymentView): void {
  result.serviceId = firstNonEmpty(view.serviceId, view.applicationId);
  result.serviceType = view.serviceType;
  result.serviceName = firstNonEmpty(view.serviceName, view.applicationName);
  result.applicationId = view.applicationId;
  result.applicationName = view.applicationName;
  result.projectId = view.projectId;
  result.projectName = view.projectName;
  result.environmentId = view.environmentId;
  result.environmentName = view.environmentName;
  result.detailsUrl = view.deploymentUrl;
  result.url = view.environmentUrl;
  result.error = view.errorMessage?.trim() || undefined;
  result.revision = view.revision;
  result.correlationId = view.correlationId;
  result.externalId = view.externalId;
}

function applyLegacyDeployment(result: DeploymentResult, deployment: LegacyDeployment): void {
  result.deploymentId = deployment.deploymentId;
  if (deployment.status) {
    result.status = deployment.status;
  }
  if (deployment.status === STATUS_ERROR) {
    result.error = deployment.errorMessage?.trim() || undefined;
  }
}

function createWaitSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new TimeoutError("deployment wait timed out"));
        }, timeoutMs)
      : undefined;
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  return {
    signal,
    timedOut: () => timedOut,
    dispose: () => {
      if (timer) {
        clearTimeout(timer);
      }
    },
  };
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(finish, Math.max(1, ms));
    const onAbort = () => finish();
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve();
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isCicdUnavailableDeep(error: unknown): boolean {
  return isCicdUnavailable(findApiError(error) ?? error);
}

function findApiError(error: unknown): APIError | undefined {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current && !seen.has(current)) {
    seen.add(current);
    if (isApiError(current)) {
      return current;
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return undefined;
}

function isApiError(value: unknown): value is APIError {
  return (
    typeof value === "object" &&
    value !== null &&
    "statusCode" in value &&
    "operation" in value &&
    "retryable" in value
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => value !== undefined && value.trim() !== "")?.trim();
}

function formatDuration(ms: number): string {
  if (ms < 60_000) {
    return `${Math.round(ms / 1000)}s`;
  }
  if (ms < 3_600_000) {
    return `${Number((ms / 60_000).toFixed(1))}m`;
  }
  return `${Number((ms / 3_600_000).toFixed(1))}h`;
}

/** Bound the log excerpt a provider may put in a summary. */
export function summarizeLog(excerpt: string): string {
  return boundedLogExcerpt(excerpt, { maxLines: 60, maxBytes: 8 * 1024 });
}
