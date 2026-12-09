import type { APIError } from "@notploy/client";
import { NotployClient, NotployError } from "@notploy/client";
import { type Config, loadConfig } from "@notploy/config";
import {
  commitStatusState,
  type DeploymentEvent,
  DeploymentLifecycle,
  type DeploymentOutcome,
  statusDescription,
} from "@notploy/core";
import {
  defaultIdempotencyKey,
  deploymentDescription,
  deploymentTitle,
  type Getenv,
  type GitHubContext,
  loadGitHubContext,
  runUrl,
  toCiRunContext,
} from "./context.js";
import { WorkflowLogger } from "./logger.js";
import { writeOutputs, writeSummary } from "./outputs.js";
import { createReporter, deploymentState, type GitHubReporter } from "./status.js";
import { renderSummary } from "./summary.js";

/** Replaced at build time by esbuild. */
declare const __NOTPLOY_ACTION_VERSION__: string;
const VERSION = typeof __NOTPLOY_ACTION_VERSION__ === "string" ? __NOTPLOY_ACTION_VERSION__ : "dev";

export interface RunOptions {
  getenv?: Getenv;
  cwd?: string;
  signal?: AbortSignal;
  write?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
}

/**
 * The GitHub adapter: read runner inputs, run the provider-neutral lifecycle
 * and publish the outcome back to the workflow (outputs, summary, status).
 *
 * It returns the process exit code; it never calls process.exit so it can be
 * exercised by tests.
 */
export async function runAction(options: RunOptions = {}): Promise<number> {
  const getenv: Getenv = options.getenv ?? ((name) => process.env[name]);
  const write = options.write ?? ((chunk: string) => void process.stdout.write(chunk));
  const logger = new WorkflowLogger(write);

  let config: Config;
  try {
    config = await loadConfig(getenv, { cwd: options.cwd ?? process.cwd() });
  } catch (error) {
    logger.error(`Invalid configuration: ${message(error)}`);
    return 1;
  }

  // Register secrets before anything else can print them.
  logger.mask(config.apiKey);
  if (config.githubToken) {
    logger.mask(config.githubToken);
  }

  const context = loadGitHubContext(getenv);
  if (!context.repository) {
    logger.warning("GITHUB_REPOSITORY is not set; is this running inside GitHub Actions?");
  }

  const client = new NotployClient({
    endpoint: config.endpoint,
    apiKey: config.apiKey,
    userAgent: `notploy-action/${VERSION}`,
    fetchImpl: options.fetchImpl,
  });

  reportHeader(logger, context, config);

  const reporter = createReporter({
    getenv,
    token: config.githubToken ?? "",
    repository: context.repository,
    sha: context.sha,
    fetchImpl: options.fetchImpl,
  });
  const reporting = createReporting({ getenv, config, context, reporter, logger });

  const lifecycle = new DeploymentLifecycle(client, logger);
  const idempotencyKey =
    config.idempotencyKey ||
    defaultIdempotencyKey(context, {
      target: config.service ?? config.applicationId,
      operation: "deploy",
    });

  const outcome = await lifecycle.run({
    mode: config.apiMode,
    service: config.service,
    serviceType: config.serviceType,
    applicationId: config.applicationId,
    project: config.project,
    environment: config.providerEnvironment ?? config.environment,
    title: config.title || deploymentTitle(context),
    description: config.description || deploymentDescription(context),
    source: {
      ...toCiRunContext(context),
      environment: config.providerEnvironment ?? config.environment,
      ref: config.ref || context.ref,
      commitSha: config.revision || context.sha,
    },
    idempotencyKey: idempotencyKey || undefined,
    wait: config.wait,
    timeoutMs: config.timeoutMs,
    pollIntervalMs: config.pollIntervalMs,
    cancelOnTimeout: config.cancelOnTimeout,
    logTail: config.logTail,
    signal: options.signal,
    redactText: (text) => client.redact(text),
    onEvent: async (event) => {
      await reporting.publish(event);
    },
  });

  if (outcome.result) {
    await reporting.publishFinal(outcome.result);

    try {
      await writeOutputs(getenv, outputs(outcome.result, config));
    } catch (error) {
      logger.warning(`Could not write the step outputs: ${message(error)}`);
    }
    try {
      await writeSummary(getenv, renderSummary({ context, config, result: outcome.result }));
    } catch (error) {
      logger.warning(`Could not write the job summary: ${message(error)}`);
    }
  }

  if (outcome.error) {
    logger.error(`Notploy deployment failed: ${message(outcome.error)}`);
    const hint = hintOf(outcome.error);
    if (hint) {
      logger.info(`Hint: ${hint}`);
    }
    return 1;
  }

  reportSuccess(logger, outcome);
  return 0;
}

export interface Reporting {
  publish(event: DeploymentEvent): Promise<void>;
  publishFinal(result: NonNullable<DeploymentOutcome["result"]>): Promise<void>;
}

interface ReportingOptions {
  getenv: Getenv;
  config: Config;
  context: GitHubContext;
  reporter: GitHubReporter | undefined;
  logger: WorkflowLogger;
}

/**
 * Owns the provider record / commit status publication. Reporting is always
 * best effort: a failed status update must never fail a successful deployment.
 */
function createReporting(options: ReportingOptions): Reporting {
  const { config, context, reporter, logger } = options;
  const mode = resolveReportingMode(config, reporter, logger);
  const enabled = mode !== "none" && reporter?.usable === true;

  let contextName = "";
  let lastKey = "";
  let deploymentId = "";
  let deploymentFailed = false;
  const environment = config.providerEnvironment || config.environment || "production";

  const statusContext = (event?: DeploymentEvent): string => {
    if (config.githubStatusContext) {
      return config.githubStatusContext;
    }
    if (contextName) {
      return contextName;
    }
    const target = event?.serviceName || config.service || config.applicationId || "deployment";
    contextName = `notploy/${target}`.slice(0, 100);
    return contextName;
  };

  const targetUrl = (event?: DeploymentEvent, resultUrl?: string): string =>
    resultUrl || event?.url || runUrl(context);

  const publish = async (event: DeploymentEvent, resultUrl?: string): Promise<void> => {
    if (!enabled || !reporter) {
      return;
    }
    const description = `Notploy: ${statusDescription(event.status)}`;
    const target = targetUrl(event, resultUrl);
    const key = `${event.status}\u0000${description}\u0000${target}\u0000${event.deploymentId ?? ""}`;
    if (key === lastKey) {
      return;
    }
    lastKey = key;

    if (mode === "commit-status" || mode === "both") {
      try {
        await reporter.publishCommitStatus({
          state: commitStatusState(event.status),
          description,
          targetUrl: target,
          context: statusContext(event),
        });
      } catch (error) {
        logger.warning(`Could not publish the commit status: ${message(error)}`);
      }
    }

    if ((mode === "deployments" || mode === "both") && !deploymentFailed) {
      try {
        if (!deploymentId) {
          deploymentId = await reporter.createDeployment({
            ref: config.revision || context.sha,
            environment,
            description: statusDescription(event.status),
            targetUrl: target,
          });
          if (!deploymentId) {
            deploymentFailed = true;
            logger.warning(
              "GitHub did not return a deployment id; deployment status reporting is disabled",
            );
            return;
          }
        }
        await reporter.publishDeploymentStatus(deploymentId, {
          state: deploymentState(event.status),
          description: statusDescription(event.status),
          targetUrl: target,
          environmentUrl: event.url,
        });
      } catch (error) {
        deploymentFailed = true;
        logger.warning(`Could not publish the GitHub deployment status: ${message(error)}`);
      }
    }
  };

  return {
    publish: (event) => publish(event),
    publishFinal: async (result) => {
      await publish(
        {
          deploymentId: result.deploymentId || undefined,
          status: result.status,
          serviceName: result.serviceName,
          url: result.url,
        },
        result.detailsUrl || result.url,
      );
    },
  };
}

function resolveReportingMode(
  config: Config,
  reporter: GitHubReporter | undefined,
  logger: WorkflowLogger,
): Config["reportingMode"] {
  if (config.reportingMode !== "auto") {
    if (config.reportingMode !== "none" && !reporter?.usable) {
      logger.warning(
        `reporting-mode: ${config.reportingMode} requires a usable \`github-token\`; provider reporting is disabled`,
      );
      return "none";
    }
    return config.reportingMode;
  }
  return reporter?.usable ? "commit-status" : "none";
}

function reportHeader(logger: WorkflowLogger, context: GitHubContext, config: Config): void {
  logger.info("Notploy");
  logger.info("-".repeat(28));
  logger.info(`Endpoint:    ${config.endpoint}`);
  logger.info(`Service:     ${config.service ?? config.applicationId ?? ""}`);
  if (config.serviceAlias) {
    logger.info(`Alias:       ${config.serviceAlias}`);
  }
  if (config.serviceType) {
    logger.info(`Type:        ${config.serviceType}`);
  }
  if (config.project) {
    logger.info(`Project:     ${config.project}`);
  }
  if (config.environment) {
    logger.info(`Environment: ${config.environment}`);
  }
  logger.info(`API mode:    ${config.apiMode}`);
  if (context.repository) {
    logger.info(`Repository:  ${context.repository}`);
  }
  if (context.sha) {
    logger.info(`Commit:      ${context.sha.slice(0, 7)}`);
  }
  if (context.ref) {
    logger.info(`Ref:         ${context.ref}`);
  }
  if (context.actor) {
    logger.info(`Actor:       ${context.actor}`);
  }
  if (context.eventName) {
    logger.info(`Event:       ${context.eventName}`);
  }
  if (config.wait) {
    logger.info(`Timeout:     ${config.timeoutMs}ms`);
    logger.info(`Poll:        ${config.pollIntervalMs}ms`);
  } else {
    logger.info("Wait:        disabled");
  }
  logger.info("");
}

export function outputs(
  result: NonNullable<DeploymentOutcome["result"]>,
  config: Config,
): Record<string, string> {
  return {
    "deployment-id": result.deploymentId,
    "deployment-status": result.status,
    "deployment-url": result.url ?? "",
    "deployment-details-url": result.detailsUrl ?? "",
    "deployment-logs-url": result.logsUrl ?? "",
    "deployment-environment": result.environmentName || config.environment || "",
    "deployment-idempotent": result.mode === "cicd" ? bool(result.idempotent) : "",
    "deployment-accepted": bool(result.accepted),
    "deployment-mode": result.mode,
    "deployment-service": result.serviceName || config.serviceAlias || "",
    "deployment-service-id": result.serviceId ?? "",
    "deployment-service-type": result.serviceType || config.serviceType || "",
    "deployment-project": result.projectName || config.project || "",
    "deployment-project-id": result.projectId ?? "",
    "deployment-environment-id": result.environmentId ?? "",
    "deployment-revision": result.revision ?? "",
    "deployment-correlation-id": result.correlationId ?? "",
    "deployment-external-id": result.externalId ?? "",
  };
}

function reportSuccess(logger: WorkflowLogger, outcome: DeploymentOutcome): void {
  const result = outcome.result;
  if (!result) {
    return;
  }

  if (result.deploymentId) {
    logger.info(`Deployment ID: ${result.deploymentId}`);
  }
  logger.info(`Status: ${result.status}`);
  if (result.url) {
    logger.info(`URL: ${result.url}`);
  }
  if (result.detailsUrl) {
    logger.info(`Details: ${result.detailsUrl}`);
  }
  if (result.durationMs > 0) {
    logger.info(`Duration: ${Math.round(result.durationMs / 1000)}s`);
  }

  if (result.status === "cancelled") {
    logger.warning("Deployment was cancelled in Notploy");
  } else if (result.status === "triggered") {
    logger.info("🚀 Deployment triggered (not waiting for it to finish)");
  } else if (result.status === "done") {
    logger.info("✓ Deployment successful");
  } else {
    logger.info(`Deployment finished with status ${result.status}`);
  }
}

function hintOf(error: unknown): string {
  const apiError = findApiError(error);
  return apiError?.hint() ?? "";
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
    value instanceof NotployError &&
    "statusCode" in value &&
    "hint" in value &&
    typeof (value as { hint?: unknown }).hint === "function"
  );
}

function bool(value: boolean): string {
  return value ? "true" : "false";
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    process.exitCode = await runAction({ signal: controller.signal });
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

const invokedDirectly =
  process.argv[1]?.endsWith("index.cjs") || process.argv[1]?.endsWith("main.js");
if (invokedDirectly) {
  void main();
}
