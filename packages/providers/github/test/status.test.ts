import { describe, expect, it, vi } from "vitest";
import { createReporter, deploymentState, GitHubReporter } from "../src/index.js";

function reporter(fetchImpl: typeof fetch, token = "ghp_secret_token") {
  return new GitHubReporter({
    token,
    apiUrl: "https://api.github.com/",
    repository: "owner/repo",
    sha: "abcdef123456",
    fetchImpl,
  });
}

function json(body: unknown, status = 201) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GitHubReporter", () => {
  it("publishes a commit status with the token and API version", async () => {
    const fetchImpl = vi.fn(async () => json({ id: 1 }));
    await reporter(fetchImpl as unknown as typeof fetch).publishCommitStatus({
      state: "success",
      description: "Notploy: deployment succeeded",
      targetUrl: "https://notploy.test/apps/app_1",
      context: "notploy/api",
    });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/owner/repo/statuses/abcdef123456");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer ghp_secret_token");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(JSON.parse(String(init.body))).toEqual({
      state: "success",
      description: "Notploy: deployment succeeded",
      target_url: "https://notploy.test/apps/app_1",
      context: "notploy/api",
    });
  });

  it("truncates the description to GitHub's limit", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    await reporter(fetchImpl as unknown as typeof fetch).publishCommitStatus({
      state: "pending",
      description: "x".repeat(300),
      targetUrl: "",
      context: "notploy/api",
    });
    const body = JSON.parse(
      String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect([...body.description]).toHaveLength(140);
  });

  it("is a no-op without a usable repository or sha", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const empty = new GitHubReporter({
      token: "t",
      apiUrl: "https://api.github.com",
      repository: "",
      sha: "",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await empty.publishCommitStatus({
      state: "success",
      description: "x",
      targetUrl: "",
      context: "c",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("creates a GitHub deployment and returns its id", async () => {
    const fetchImpl = vi.fn(async () => json({ id: 9 }));
    const id = await reporter(fetchImpl as unknown as typeof fetch).createDeployment({
      ref: "abcdef123456",
      environment: "production",
      description: "deployment queued",
      targetUrl: "https://notploy.test/apps/app_1",
    });
    expect(id).toBe("9");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/owner/repo/deployments");
    expect(JSON.parse(String(init.body))).toMatchObject({
      ref: "abcdef123456",
      environment: "production",
      required_contexts: [],
    });
  });

  it("publishes a deployment status", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    await reporter(fetchImpl as unknown as typeof fetch).publishDeploymentStatus("9", {
      state: "success",
      description: "deployment succeeded",
      targetUrl: "https://notploy.test/apps/app_1",
      environmentUrl: "https://app.test",
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/owner/repo/deployments/9/statuses");
    expect(JSON.parse(String(init.body))).toMatchObject({
      state: "success",
      environment_url: "https://app.test",
      auto_inactive: true,
    });
  });

  it("redacts the token from an error body", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("bad token ghp_secret_token", { status: 403 }),
    );
    const error = await reporter(fetchImpl as unknown as typeof fetch)
      .publishCommitStatus({ state: "success", description: "x", targetUrl: "", context: "c" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain("ghp_secret_token");
    expect((error as Error).message).toContain("[redacted]");
  });
});

describe("createReporter", () => {
  it("returns undefined without a token", () => {
    expect(
      createReporter({
        getenv: () => undefined,
        token: "",
        repository: "owner/repo",
        sha: "abc",
      }),
    ).toBeUndefined();
  });

  it("uses GITHUB_API_URL for GitHub Enterprise", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    const enterprise = createReporter({
      getenv: (name) => (name === "GITHUB_API_URL" ? "https://ghe.test/api/v3/" : undefined),
      token: "t",
      repository: "owner/repo",
      sha: "abc",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await enterprise?.publishCommitStatus({
      state: "pending",
      description: "x",
      targetUrl: "",
      context: "c",
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(
      "https://ghe.test/api/v3/repos/owner/repo/statuses/abc",
    );
  });
});

describe("deploymentState", () => {
  it.each([
    ["queued", "queued"],
    ["triggered", "queued"],
    ["running", "in_progress"],
    ["done", "success"],
    ["error", "failure"],
    ["cancelled", "error"],
    ["unknown", "queued"],
  ])("maps %s to %s", (status, expected) => {
    expect(deploymentState(status)).toBe(expected);
  });
});
