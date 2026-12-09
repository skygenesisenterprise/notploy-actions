import {
  APIError,
  type Application,
  type CicdLogsResult,
  type DeploymentView,
  type DeployRequest,
  type LegacyDeployment,
  type SourceMetadata,
} from "@notploy/client";
import { describe, expect, it, vi } from "vitest";
import {
  AmbiguousDeploymentError,
  type DeploymentEvent,
  DeploymentLifecycle,
  type DeploymentParams,
  type LifecycleClient,
  LifecycleError,
  type Logger,
  silentLogger,
} from "../src/index.js";

const source: SourceMetadata = {
  provider: "github",
  repository: "owner/repo",
  commitSha: "abcdef1234567890",
  ref: "refs/heads/main",
};

class FakeClient implements LifecycleClient {
  readonly deployCalls: DeployRequest[] = [];
  readonly statusCalls: string[] = [];
  readonly cancelCalls: string[] = [];
  readonly triggerCalls: Array<{ applicationId: string; title: string; description: string }> = [];
  readonly logsCalls: string[] = [];
  listQueue: LegacyDeployment[][] = [[]];
  application: Application = { name: "App", domains: [{ host: "app.test", https: true }] };

  cicdDeploy = vi.fn(
    async (_request: DeployRequest): Promise<DeploymentView> => ({
      deploymentId: "dep_1",
      status: "queued",
      serviceName: "api",
      serviceType: "application",
      projectName: "platform",
      environmentName: "production",
      revision: "rev_1",
      correlationId: "corr_1",
      externalId: "ext_1",
      deploymentUrl: "https://notploy.test/apps/app_1",
      environmentUrl: "https://app.test",
    }),
  );

  cicdStatus = vi.fn(
    async (_id: string): Promise<DeploymentView> => ({
      deploymentId: "dep_1",
      status: "running",
    }),
  );

  cicdLogs = vi.fn(
    async (_id: string, _tail: number): Promise<CicdLogsResult> => ({
      logs: "line one\nline two",
    }),
  );

  cicdCancel = vi.fn(async (_id: string): Promise<void> => undefined);

  triggerDeployment = vi.fn(
    async (applicationId: string, title: string, description: string): Promise<void> => {
      this.triggerCalls.push({ applicationId, title, description });
    },
  );

  listDeployments = vi.fn(async (_applicationId: string): Promise<LegacyDeployment[]> => {
    const next = this.listQueue.length > 1 ? this.listQueue.shift() : this.listQueue[0];
    return next ?? [];
  });

  getApplication = vi.fn(async (_id: string): Promise<Application> => this.application);

  readDeploymentLogs = vi.fn(async (_id: string, _tail: number): Promise<string> => "legacy log");

  logsUrl = (cicd: boolean, deploymentId: string): string =>
    cicd
      ? `https://notploy.test/api/cicd/deployments/${deploymentId}/logs`
      : `https://notploy.test/api/deployment.readLogs?deploymentId=${deploymentId}`;
}

function params(overrides: Partial<DeploymentParams> = {}): DeploymentParams {
  return {
    mode: "cicd",
    service: "api",
    serviceType: "application",
    title: "Deploy",
    description: "Run",
    source,
    wait: true,
    timeoutMs: 2_000,
    pollIntervalMs: 1,
    cancelOnTimeout: false,
    logTail: 50,
    ...overrides,
  };
}

function collector(): { logger: Logger; warnings: string[]; infos: string[] } {
  const warnings: string[] = [];
  const infos: string[] = [];
  return {
    warnings,
    infos,
    logger: {
      info: (message) => infos.push(message),
      warning: (message) => warnings.push(message),
      error: (message) => infos.push(message),
    },
  };
}

describe("DeploymentLifecycle (CI/CD)", () => {
  it("waits for the exact deployment and settles on success", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => ({ deploymentId: "dep_1", status: "running" }));
    let calls = 0;
    client.cicdStatus = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? { deploymentId: "dep_1", status: "running" }
        : { deploymentId: "dep_1", status: "done" };
    });

    const events: DeploymentEvent[] = [];
    const outcome = await new DeploymentLifecycle(client).run(
      params({ onEvent: (event) => void events.push(event) }),
    );

    expect(outcome.error).toBeUndefined();
    expect(outcome.result?.status).toBe("done");
    expect(outcome.result?.deploymentId).toBe("dep_1");
    expect(outcome.result?.mode).toBe("cicd");
    expect(outcome.result?.url).toBe("https://app.test");
    expect(outcome.result?.detailsUrl).toBe("https://notploy.test/apps/app_1");
    expect(outcome.result?.logsUrl).toContain("dep_1/logs");
    expect(outcome.result?.idempotent).toBe(false);
    expect(events.map((event) => event.status)).toEqual(["queued", "running", "done"]);
    expect(client.logsCalls).toHaveLength(0);
  });

  it("reports an idempotent replay", async () => {
    const client = new FakeClient();
    client.cicdDeploy = vi.fn(async () => ({
      deploymentId: "dep_1",
      status: "done",
      idempotent: true,
    }));
    client.cicdStatus = vi.fn(async () => ({ deploymentId: "dep_1", status: "done" }));
    const outcome = await new DeploymentLifecycle(client).run(params());
    expect(outcome.result?.idempotent).toBe(true);
    expect(outcome.result?.status).toBe("done");
  });

  it("fails with the deployment error and collects its log", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => ({
      deploymentId: "dep_1",
      status: "error",
      errorMessage: "build failed",
    }));
    const { logger, infos } = collector();

    const outcome = await new DeploymentLifecycle(client, logger).run(params());

    expect(outcome.error).toBeInstanceOf(LifecycleError);
    expect((outcome.error as LifecycleError).deployed).toBe(true);
    expect(outcome.result?.status).toBe("error");
    expect(outcome.result?.error).toBe("build failed");
    expect(outcome.result?.logExcerpt).toContain("line one");
    expect(client.cicdLogs).toHaveBeenCalledOnce();
    expect(infos.some((line) => line.includes("Last lines of deployment dep_1"))).toBe(true);
  });

  it("returns cancelled without failing the run", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => ({ deploymentId: "dep_1", status: "cancelled" }));
    const outcome = await new DeploymentLifecycle(client).run(params());
    expect(outcome.error).toBeUndefined();
    expect(outcome.result?.status).toBe("cancelled");
    expect(outcome.result?.logExcerpt).toContain("line two");
  });

  it("accepts without waiting when wait is false", async () => {
    const client = new FakeClient();
    const outcome = await new DeploymentLifecycle(client).run(params({ wait: false }));
    expect(client.cicdStatus).not.toHaveBeenCalled();
    expect(outcome.result?.accepted).toBe(true);
    expect(outcome.result?.status).toBe("queued");
  });

  it("timed out wait keeps the last observed state", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => ({ deploymentId: "dep_1", status: "running" }));
    const outcome = await new DeploymentLifecycle(client).run(
      params({ timeoutMs: 60, pollIntervalMs: 5 }),
    );
    expect(outcome.error).toMatchObject({ name: "TimeoutError" });
    expect(outcome.result?.status).toBe("running");
    expect(client.cicdCancel).not.toHaveBeenCalled();
  });

  it("cancels the deployment on timeout when asked", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => ({ deploymentId: "dep_1", status: "running" }));
    const outcome = await new DeploymentLifecycle(client).run(
      params({ timeoutMs: 60, pollIntervalMs: 5, cancelOnTimeout: true }),
    );
    expect(outcome.error).toMatchObject({ name: "TimeoutError" });
    expect(client.cicdCancel).toHaveBeenCalledWith("dep_1", expect.anything());
  });

  it("falls back only when the CI/CD surface is unavailable", async () => {
    const client = new FakeClient();
    client.cicdDeploy = vi.fn(async () => {
      throw new APIError({
        operation: "cicd.deploy",
        statusCode: 404,
        message: "Not found",
      });
    });
    client.listQueue = [
      [],
      [{ deploymentId: "legacy_1", title: "Deploy", description: "Run", status: "done" }],
    ];

    const outcome = await new DeploymentLifecycle(client).run(
      params({ mode: "auto", service: undefined, applicationId: "app_1" }),
    );

    expect(outcome.error).toBeUndefined();
    expect(outcome.result?.mode).toBe("legacy");
    expect(outcome.result?.deploymentId).toBe("legacy_1");
    expect(client.triggerCalls).toHaveLength(1);
  });

  it("does not fall back on a non-availability error", async () => {
    const client = new FakeClient();
    client.cicdDeploy = vi.fn(async () => {
      throw new APIError({ operation: "cicd.deploy", statusCode: 400, message: "invalid target" });
    });
    const outcome = await new DeploymentLifecycle(client).run(
      params({ mode: "auto", service: undefined, applicationId: "app_1" }),
    );
    expect(outcome.error).toBeDefined();
    expect(client.triggerCalls).toHaveLength(0);
  });

  it("never falls back once a deployment exists", async () => {
    const client = new FakeClient();
    client.cicdStatus = vi.fn(async () => {
      throw new APIError({ operation: "cicd.status", statusCode: 404, message: "Not found" });
    });
    const outcome = await new DeploymentLifecycle(client).run(
      params({ mode: "auto", pollIntervalMs: 1 }),
    );
    expect(outcome.error).toBeInstanceOf(LifecycleError);
    expect(outcome.result?.deploymentId).toBe("dep_1");
    expect(client.triggerCalls).toHaveLength(0);
  });

  it("refuses a compose target on the legacy surface", async () => {
    const client = new FakeClient();
    const outcome = await new DeploymentLifecycle(client).run(params({ mode: "legacy" }));
    expect(outcome.error).toBeInstanceOf(Error);
    expect((outcome.error as Error).message).toContain("application-id");
  });
});

describe("DeploymentLifecycle (legacy)", () => {
  it("correlates the deployment created by this run", async () => {
    const client = new FakeClient();
    const old: LegacyDeployment = {
      deploymentId: "old",
      title: "Deploy",
      description: "Run",
      status: "done",
    };
    client.listQueue = [
      [old],
      [old, { deploymentId: "new", title: "Deploy", description: "Run", status: "running" }],
      [old, { deploymentId: "new", title: "Deploy", description: "Run", status: "done" }],
    ];
    const outcome = await new DeploymentLifecycle(client).run(
      params({ mode: "legacy", service: undefined, applicationId: "app_1" }),
    );
    expect(outcome.error).toBeUndefined();
    expect(outcome.result?.deploymentId).toBe("new");
    expect(outcome.result?.status).toBe("done");
    expect(outcome.result?.applicationName).toBe("App");
    expect(outcome.result?.url).toBe("https://app.test");
  });

  it("warns and eventually times out on an ambiguous match", async () => {
    const client = new FakeClient();
    const ambiguous: LegacyDeployment[] = [
      { deploymentId: "a", title: "Deploy", description: "Run", status: "running" },
      { deploymentId: "b", title: "Deploy", description: "Run", status: "running" },
    ];
    client.listQueue = [[], ambiguous];
    const { logger, warnings } = collector();

    const outcome = await new DeploymentLifecycle(client, logger).run(
      params({
        mode: "legacy",
        service: undefined,
        applicationId: "app_1",
        timeoutMs: 50,
        pollIntervalMs: 5,
      }),
    );

    expect(outcome.error).toMatchObject({ name: "TimeoutError" });
    expect(warnings.some((line) => line.includes("share this title"))).toBe(true);
  });

  it("reports the deployment id without waiting when wait is false", async () => {
    const client = new FakeClient();
    client.listQueue = [
      [],
      [{ deploymentId: "new", title: "Deploy", description: "Run", status: "running" }],
    ];
    const outcome = await new DeploymentLifecycle(client).run(
      params({ mode: "legacy", service: undefined, applicationId: "app_1", wait: false }),
    );
    expect(outcome.result?.accepted).toBe(true);
    expect(outcome.result?.deploymentId).toBe("new");
    expect(outcome.result?.mode).toBe("legacy");
  });
});

describe("AmbiguousDeploymentError", () => {
  it("names the number of candidates", () => {
    expect(new AmbiguousDeploymentError(2).message).toContain("2 deployments");
  });
});

describe("silentLogger", () => {
  it("accepts every call", () => {
    expect(() => {
      silentLogger.info("a");
      silentLogger.warning("b");
      silentLogger.error("c");
    }).not.toThrow();
  });
});
