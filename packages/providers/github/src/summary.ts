import type { Config } from "@notploy/config";
import type { DeploymentResult } from "@notploy/core";
import { escapeCell, markdownFence, statusLabel, summarizeLog } from "@notploy/core";
import type { GitHubContext } from "./context.js";
import { commitUrl, revisionLabel, runUrl } from "./context.js";

export interface SummaryInput {
  context: GitHubContext;
  config: Config;
  result: DeploymentResult;
}

/** Render the job summary: a glanceable table plus failure details. */
export function renderSummary(input: SummaryInput): string {
  const { context, config, result } = input;
  const lines: string[] = ["## Notploy deployment", "", "| Field | Value |", "| --- | --- |"];

  const target = result.serviceName || result.applicationName || config.serviceAlias;
  row(lines, "Service", target);
  row(lines, "Service type", result.serviceType || config.serviceType);
  row(lines, "Project", result.projectName || config.project);
  row(lines, "Environment", result.environmentName || config.environment);

  const revision = result.revision || context.sha;
  if (revision) {
    const url = commitUrl(context);
    row(
      lines,
      "Commit",
      url ? `[${escapeCell(revisionLabel(context))}](${url})` : escapeCell(revision),
    );
  }
  row(lines, "Repository", context.repository);
  row(lines, "Ref", context.ref);
  row(lines, "Triggered by", context.actor);

  const workflow = workflowLabel(context);
  row(lines, "Workflow", workflow);
  row(lines, "API", modeLabel(result.mode));

  const deployment = result.deploymentId;
  row(
    lines,
    "Deployment",
    deployment && result.detailsUrl
      ? `[${escapeCell(deployment)}](${result.detailsUrl})`
      : deployment,
  );
  row(lines, "Status", statusLabel(result.status));
  if (result.url) {
    row(lines, "App URL", result.url);
  }
  if (result.logsUrl) {
    row(lines, "Logs", `[API](${result.logsUrl})`);
  }
  if (result.durationMs > 0) {
    row(lines, "Duration", formatDuration(result.durationMs));
  }

  lines.push("");
  if (result.idempotent) {
    lines.push(
      "> **Note:** this run reused the deployment already recorded for it (idempotent replay), it did not queue a new one.",
      "",
    );
  }
  if (result.accepted && result.status === "triggered") {
    lines.push(
      "> **Note:** the deployment was accepted but not awaited (`wait: false`); its final state is unknown.",
      "",
    );
  }
  if (result.error) {
    lines.push(`**Error:** ${escapeCell(result.error)}`, "");
  }

  const excerpt = summarizeLog(result.logExcerpt ?? "");
  if (excerpt) {
    const fence = markdownFence(excerpt);
    lines.push(
      "<details>",
      "<summary>Last lines of the deployment log</summary>",
      "",
      `${fence}log`,
      excerpt,
      fence,
      "",
      "</details>",
      "",
    );
  }

  return `${lines.join("\n")}\n`;
}

function row(lines: string[], field: string, value: string | undefined): void {
  if (!value) {
    return;
  }
  lines.push(`| ${escapeCell(field)} | ${escapeCell(value)} |`);
}

function workflowLabel(context: GitHubContext): string {
  let label = "";
  if (context.workflow && context.runNumber) {
    label = `${context.workflow} #${context.runNumber}`;
  } else if (context.workflow) {
    label = context.workflow;
  } else if (context.runNumber) {
    label = `#${context.runNumber}`;
  }
  if (!label) {
    return "";
  }
  const url = runUrl(context);
  return url ? `[${escapeCell(label)}](${url})` : label;
}

function modeLabel(mode: string): string {
  switch (mode) {
    case "cicd":
      return "CI/CD API";
    case "legacy":
      return "classic API";
    default:
      return mode;
  }
}

function formatDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${Number(seconds.toFixed(1))}s`;
  }
  const minutes = seconds / 60;
  if (minutes < 60) {
    return `${Number(minutes.toFixed(1))}m`;
  }
  return `${Number((minutes / 60).toFixed(1))}h`;
}
