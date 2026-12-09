import { describe, expect, it } from "vitest";
import {
  commitUrl,
  defaultIdempotencyKey,
  deploymentDescription,
  deploymentTitle,
  loadGitHubContext,
  revisionLabel,
  runUrl,
  shortSha,
  toCiRunContext,
} from "../src/index.js";

const env = (values: Record<string, string>) => (name: string) => values[name];

const raw = {
  GITHUB_REPOSITORY: "owner/repo",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REF_NAME: "main",
  GITHUB_SHA: "abcdef1234567890",
  GITHUB_ACTOR: "octocat",
  GITHUB_EVENT_NAME: "push",
  GITHUB_RUN_ID: "42",
  GITHUB_RUN_NUMBER: "7",
  GITHUB_RUN_ATTEMPT: "2",
  GITHUB_SERVER_URL: "https://github.com/",
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_WORKFLOW: "Deploy",
};

describe("loadGitHubContext", () => {
  it("reads and trims the runner context", () => {
    const context = loadGitHubContext(env(raw));
    expect(context.repository).toBe("owner/repo");
    expect(context.serverUrl).toBe("https://github.com/");
    expect(shortSha(context)).toBe("abcdef1");
  });

  it("defaults missing values to empty strings", () => {
    const context = loadGitHubContext(env({}));
    expect(context.repository).toBe("");
    expect(context.sha).toBe("");
    expect(toCiRunContext(context).runNumber).toBe(0);
  });
});

describe("links", () => {
  it("builds commit and run URLs without a double slash", () => {
    const context = loadGitHubContext(env(raw));
    expect(commitUrl(context)).toBe("https://github.com/owner/repo/commit/abcdef1234567890");
    expect(runUrl(context)).toBe("https://github.com/owner/repo/actions/runs/42");
  });

  it("returns empty links when a part is missing", () => {
    const context = loadGitHubContext(env({ GITHUB_REPOSITORY: "owner/repo" }));
    expect(commitUrl(context)).toBe("");
    expect(runUrl(context)).toBe("");
  });
});

describe("idempotency key", () => {
  it("keys one attempt and one target", () => {
    const context = loadGitHubContext(env(raw));
    expect(defaultIdempotencyKey(context, { target: "my_api", operation: "deploy" })).toBe(
      "gha-42-2-my_api-deploy",
    );
  });

  it("defaults the attempt and sanitizes the target", () => {
    const context = loadGitHubContext(
      env({ GITHUB_RUN_ID: "9", GITHUB_RUN_ATTEMPT: "", GITHUB_SHA: "abc" }),
    );
    expect(defaultIdempotencyKey(context, { target: "API Service" })).toBe(
      "gha-9-1-api-service-deploy",
    );
  });

  it("is empty outside GitHub Actions", () => {
    const context = loadGitHubContext(env({}));
    expect(defaultIdempotencyKey(context)).toBe("");
  });
});

describe("metadata labels", () => {
  it("derives a bounded title", () => {
    const context = loadGitHubContext(env(raw));
    expect(deploymentTitle(context)).toBe("GitHub Actions: Deploy #7 owner/repo@abcdef1");
  });

  it("falls back to a generic title", () => {
    expect(deploymentTitle(loadGitHubContext(env({})))).toBe("GitHub Actions deployment");
  });

  it("derives a description from public metadata", () => {
    const context = loadGitHubContext(env(raw));
    expect(deploymentDescription(context)).toBe(
      "event push, ref refs/heads/main, by octocat, run 42",
    );
  });

  it("renders a revision label", () => {
    const context = loadGitHubContext(env(raw));
    expect(revisionLabel(context)).toBe("owner/repo@abcdef1");
  });
});

describe("toCiRunContext", () => {
  it("maps the run to the neutral context", () => {
    const context = toCiRunContext(loadGitHubContext(env(raw)));
    expect(context).toMatchObject({
      provider: "github",
      repository: "owner/repo",
      commitSha: "abcdef1234567890",
      ref: "refs/heads/main",
      runId: "42",
      runAttempt: "2",
      runNumber: 7,
      actor: "octocat",
      eventName: "push",
    });
  });
});
