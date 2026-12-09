import type { Config } from "@notploy/config";
import type { DeploymentResult } from "@notploy/core";
import { describe, expect, it } from "vitest";
import { loadGitHubContext, renderSummary } from "../src/index.js";

function context() {
  return loadGitHubContext((name) => {
    const values: Record<string, string> = {
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_SHA: "abcdef1234567890",
      GITHUB_REF: "refs/heads/main",
      GITHUB_ACTOR: "octocat",
      GITHUB_RUN_ID: "42",
      GITHUB_RUN_NUMBER: "7",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_WORKFLOW: "Deploy",
    };
    return values[name];
  });
}

const config = {
  endpoint: "https://notploy.test/api",
  apiKey: "secret",
  apiMode: "auto",
  metadata: true,
  service: "api",
  serviceAlias: "api",
  serviceType: "application",
  environment: "production",
  wait: true,
  timeoutMs: 1800_000,
  pollIntervalMs: 5000,
  cancelOnTimeout: false,
  logTail: 100,
  reportingMode: "auto",
} satisfies Config;

function result(overrides: Partial<DeploymentResult> = {}): DeploymentResult {
  return {
    mode: "cicd",
    deploymentId: "dep_1",
    status: "done",
    serviceName: "api",
    serviceType: "application",
    projectName: "platform",
    environmentName: "production",
    detailsUrl: "https://notploy.test/apps/app_1",
    url: "https://app.test",
    logsUrl: "https://notploy.test/api/cicd/deployments/dep_1/logs",
    idempotent: false,
    accepted: false,
    revision: "rev_1",
    durationMs: 12_000,
    ...overrides,
  };
}

describe("renderSummary", () => {
  it("renders the deployment table", () => {
    const markdown = renderSummary({ context: context(), config, result: result() });
    expect(markdown).toContain("## Notploy deployment");
    expect(markdown).toContain("| Service | api |");
    expect(markdown).toContain("| Environment | production |");
    expect(markdown).toContain("✅ success");
    expect(markdown).toContain("[dep_1](https://notploy.test/apps/app_1)");
    expect(markdown).toContain("| App URL | https://app.test |");
    expect(markdown).toContain("| Duration | 12s |");
    expect(markdown).toContain("[Deploy #7](https://github.com/owner/repo/actions/runs/42)");
  });

  it("notes an idempotent replay", () => {
    const markdown = renderSummary({
      context: context(),
      config,
      result: result({ idempotent: true }),
    });
    expect(markdown).toContain("reused the deployment already recorded");
  });

  it("notes an accepted-but-not-awaited deployment", () => {
    const markdown = renderSummary({
      context: context(),
      config,
      result: result({ status: "triggered", accepted: true }),
    });
    expect(markdown).toContain("accepted but not awaited");
  });

  it("includes the bounded log excerpt in a details block", () => {
    const markdown = renderSummary({
      context: context(),
      config,
      result: result({ status: "error", error: "build failed", logExcerpt: "boom\n```\nmore" }),
    });
    expect(markdown).toContain("**Error:** build failed");
    expect(markdown).toContain("<details>");
    expect(markdown).toContain("````log");
    expect(markdown).toContain("boom");
  });

  it("escapes table-breaking characters", () => {
    const markdown = renderSummary({
      context: context(),
      config,
      result: result({ error: "a | b" }),
    });
    expect(markdown).toContain("a \\| b");
  });
});
