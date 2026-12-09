import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type RunOptions, runAction } from "../src/index.js";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

const baseEnv: Record<string, string> = {
  INPUT_ENDPOINT: "https://notploy.test",
  "INPUT_API-KEY": "secret",
  INPUT_SERVICE: "api",
  "INPUT_SERVICE-TYPE": "application",
  GITHUB_REPOSITORY: "owner/repo",
  GITHUB_SHA: "abcdef1234567890",
  GITHUB_REF: "refs/heads/main",
  GITHUB_ACTOR: "octocat",
  GITHUB_EVENT_NAME: "push",
  GITHUB_RUN_ID: "42",
  GITHUB_RUN_NUMBER: "7",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_WORKFLOW: "Deploy",
};

async function harness(
  overrides: Record<string, string>,
  fetchImpl: typeof fetch,
  options: Partial<RunOptions> = {},
): Promise<{ code: number; log: string; output: string; summary: string; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "notploy-action-"));
  const outputPath = join(root, "output");
  const summaryPath = join(root, "summary");
  const values: Record<string, string> = {
    ...baseEnv,
    GITHUB_OUTPUT: outputPath,
    GITHUB_STEP_SUMMARY: summaryPath,
    ...overrides,
  };
  let log = "";
  const code = await runAction({
    getenv: (name) => values[name],
    cwd: root,
    write: (chunk) => {
      log += chunk;
    },
    fetchImpl,
    ...options,
  });
  return {
    code,
    log,
    root,
    output: existsSync(outputPath) ? await readFile(outputPath, "utf8") : "",
    summary: existsSync(summaryPath) ? await readFile(summaryPath, "utf8") : "",
  };
}

const deployResponse = {
  deploymentId: "dep_1",
  status: "queued",
  serviceName: "api",
  serviceType: "application",
  environmentName: "production",
  environmentUrl: "https://app.test",
  deploymentUrl: "https://notploy.test/apps/app_1",
  revision: "rev_1",
  correlationId: "corr_1",
};

describe("runAction", () => {
  it("deploys, writes outputs and the summary, and masks the API key", async () => {
    const fetchImpl = vi.fn(async () => json(deployResponse, 201));
    const result = await harness({ INPUT_WAIT: "false" }, fetchImpl as unknown as typeof fetch);

    expect(result.code).toBe(0);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(
      (fetchImpl.mock.calls[0] as unknown as [Parameters<typeof fetch>[0], RequestInit])[1].headers,
    ).toMatchObject({
      "x-api-key": "secret",
    });
    expect(result.log).toContain("::add-mask::secret");
    expect(result.output).toContain("deployment-id=dep_1");
    expect(result.output).toContain("deployment-status=queued");
    expect(result.output).toContain("deployment-accepted=true");
    expect(result.output).toContain("deployment-mode=cicd");
    expect(result.output).toContain("deployment-idempotent=false");
    expect(result.output).toContain("deployment-service=api");
    expect(result.output).toContain("deployment-revision=rev_1");
    expect(result.summary).toContain("## Notploy deployment");
    expect(result.summary).toContain("https://app.test");
  });

  it("publishes a commit status when a github-token is provided", async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      if (urlOf(input).startsWith("https://api.github.com/")) {
        return json({ id: 1 }, 201);
      }
      return json(deployResponse, 201);
    });
    const result = await harness(
      { INPUT_WAIT: "false", "INPUT_GITHUB-TOKEN": "ghp_secret" },
      fetchImpl as unknown as typeof fetch,
    );

    expect(result.code).toBe(0);
    const statusCall = (fetchImpl.mock.calls as Array<Parameters<typeof fetch>>).find((call) =>
      urlOf(call[0]).includes("/statuses/"),
    );
    expect(statusCall).toBeDefined();
    expect(urlOf(statusCall?.[0] as Parameters<typeof fetch>[0])).toBe(
      "https://api.github.com/repos/owner/repo/statuses/abcdef1234567890",
    );
    expect(JSON.parse(String(statusCall?.[1]?.body))).toMatchObject({
      state: "pending",
      context: "notploy/api",
    });
  });

  it("creates a GitHub Deployment in deployments reporting mode", async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = urlOf(input);
      if (url.endsWith("/deployments")) {
        return json({ id: 9 }, 201);
      }
      if (url.endsWith("/statuses")) {
        return json({}, 201);
      }
      return json(deployResponse, 201);
    });
    const result = await harness(
      {
        INPUT_WAIT: "false",
        "INPUT_GITHUB-TOKEN": "ghp_secret",
        "INPUT_REPORTING-MODE": "deployments",
      },
      fetchImpl as unknown as typeof fetch,
    );

    expect(result.code).toBe(0);
    const calls = (fetchImpl.mock.calls as Array<Parameters<typeof fetch>>).map((call) =>
      urlOf(call[0]),
    );
    expect(calls.some((url) => url.includes("/deployments/9/statuses"))).toBe(true);
    expect(calls.some((url) => url.endsWith("/repos/owner/repo/statuses/abcdef1234567890"))).toBe(
      false,
    );
  });

  it("fails before any request on invalid configuration", async () => {
    const fetchImpl = vi.fn();
    const result = await harness({ "INPUT_API-KEY": "" }, fetchImpl as unknown as typeof fetch);
    expect(result.code).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.log).toContain("Invalid configuration");
    expect(result.output).toBe("");
  });

  it("reports an actionable hint on a rejected deployment", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ message: "unknown service", code: "BAD_REQUEST" }, 400),
    );
    const result = await harness({ INPUT_WAIT: "false" }, fetchImpl as unknown as typeof fetch);

    expect(result.code).toBe(1);
    expect(result.log).toContain("Notploy deployment failed");
    expect(result.log).toContain("HTTP 400");
    expect(result.log).toContain("Hint:");
    expect(result.output).toBe("");
  });

  it("falls back to the classic endpoints on an unavailable CI/CD surface", async () => {
    let listed = 0;
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = urlOf(input);
      if (url.endsWith("/api/cicd/deploy")) {
        return json({ message: "Not found" }, 404);
      }
      if (url.includes("/api/deployment.all")) {
        listed += 1;
        return json(
          listed === 1
            ? []
            : [
                {
                  deploymentId: "legacy_1",
                  title: "T",
                  description: "D",
                  status: "running",
                },
              ],
        );
      }
      if (url.endsWith("/api/application.deploy")) {
        return new Response(null, { status: 200 });
      }
      if (url.includes("/api/application.one")) {
        return json({ name: "App", domains: [{ host: "app.test", https: true }] });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await harness(
      {
        INPUT_WAIT: "false",
        "INPUT_APPLICATION-ID": "app_1",
        INPUT_SERVICE: "",
        INPUT_TITLE: "T",
        INPUT_DESCRIPTION: "D",
      },
      fetchImpl as unknown as typeof fetch,
    );

    expect(result.code).toBe(0);
    expect(result.log).toContain("Falling back to the classic endpoints");
    expect(result.output).toContain("deployment-id=legacy_1");
    expect(result.output).toContain("deployment-mode=legacy");
    expect(result.output).toContain("deployment-accepted=true");
    expect(result.output).toContain("deployment-url=https://app.test");
  });
});
