import { truncate } from "@notploy/core";
import type { Getenv } from "./context.js";

const DEFAULT_API_URL = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 30_000;
const BODY_LIMIT = 8 * 1024;
const MAX_DESCRIPTION = 140;
const API_VERSION = "2022-11-28";

export type CommitState = "pending" | "success" | "failure" | "error";
export type DeploymentState =
  | "queued"
  | "in_progress"
  | "success"
  | "failure"
  | "error"
  | "inactive";

/** The slice of the GitHub REST API the action publishes to. */
export class GitHubReporter {
  private readonly token: string;
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly repository: string;
  private readonly sha: string;

  constructor(options: {
    token: string;
    apiUrl: string;
    repository: string;
    sha: string;
    fetchImpl?: typeof fetch;
  }) {
    this.token = options.token;
    this.apiUrl = (options.apiUrl || DEFAULT_API_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.repository = options.repository;
    this.sha = options.sha;
  }

  /** Repositories `owner/name`; empty when the runner context is incomplete. */
  get usable(): boolean {
    return Boolean(this.token && this.repository && this.sha);
  }

  async publishCommitStatus(status: {
    state: CommitState;
    description: string;
    targetUrl: string;
    context: string;
  }): Promise<void> {
    if (!this.usable || !status.context) {
      return;
    }
    await this.request(`/repos/${escapeRepository(this.repository)}/statuses/${this.sha}`, {
      state: status.state,
      description: truncate(status.description, MAX_DESCRIPTION),
      target_url: truncate(status.targetUrl, 2048),
      context: status.context,
    });
  }

  /** Create a GitHub Deployment record and return its id. */
  async createDeployment(options: {
    ref: string;
    environment: string;
    description: string;
    targetUrl: string;
  }): Promise<string> {
    if (!this.usable) {
      return "";
    }
    const response = await this.request<{ id?: number }>(
      `/repos/${escapeRepository(this.repository)}/deployments`,
      {
        ref: options.ref || this.sha,
        environment: options.environment,
        description: truncate(options.description, MAX_DESCRIPTION),
        auto_merge: null,
        required_contexts: [],
        ...(options.targetUrl ? { payload: { target_url: options.targetUrl } } : {}),
      },
    );
    return response?.id ? String(response.id) : "";
  }

  async publishDeploymentStatus(
    deploymentId: string,
    status: {
      state: DeploymentState;
      description: string;
      targetUrl: string;
      environmentUrl?: string;
    },
  ): Promise<void> {
    if (!this.usable || !deploymentId) {
      return;
    }
    await this.request(
      `/repos/${escapeRepository(this.repository)}/deployments/${deploymentId}/statuses`,
      {
        state: status.state,
        description: truncate(status.description, MAX_DESCRIPTION),
        ...(status.targetUrl ? { target_url: truncate(status.targetUrl, 2048) } : {}),
        ...(status.environmentUrl
          ? { environment_url: truncate(status.environmentUrl, 2048) }
          : {}),
        auto_inactive: true,
      },
    );
  }

  private async request<T = unknown>(path: string, body: unknown): Promise<T | undefined> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiUrl}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": API_VERSION,
          "User-Agent": "notploy-action",
        },
        body: JSON.stringify(body),
        signal: timeout,
        redirect: "manual",
      });
    } catch (error) {
      throw new Error(`publish to GitHub failed: ${redact(message(error), this.token)}`);
    }

    if (response.status < 200 || response.status > 299) {
      const text = await readLimited(response, BODY_LIMIT);
      throw new Error(
        `GitHub answered HTTP ${response.status}: ${redact(collapse(text), this.token)}`,
      );
    }
    const text = await readLimited(response, BODY_LIMIT);
    if (!text.trim()) {
      return undefined;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined;
    }
  }
}

/** Map a Notploy status to the GitHub deployment state vocabulary. */
export function deploymentState(status: string): DeploymentState {
  switch (status) {
    case "queued":
    case "triggered":
      return "queued";
    case "running":
      return "in_progress";
    case "done":
      return "success";
    case "error":
      return "failure";
    case "cancelled":
      return "error";
    default:
      return "queued";
  }
}

/** Build the reporter from the runner environment; empty token means none. */
export function createReporter(options: {
  getenv: Getenv;
  token: string;
  repository: string;
  sha: string;
  fetchImpl?: typeof fetch;
}): GitHubReporter | undefined {
  const token = options.token.trim();
  if (!token) {
    return undefined;
  }
  return new GitHubReporter({
    token,
    apiUrl: options.getenv("GITHUB_API_URL") || DEFAULT_API_URL,
    repository: options.repository,
    sha: options.sha,
    fetchImpl: options.fetchImpl,
  });
}

async function readLimited(response: Response, limit: number): Promise<string> {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (!value) {
      continue;
    }
    const remaining = limit - total;
    if (remaining <= 0) {
      await reader.cancel();
      break;
    }
    chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
    total += Math.min(value.byteLength, remaining);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

function escapeRepository(repository: string): string {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function redact(text: string, token: string): string {
  return token ? text.split(token).join("[redacted]") : text;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
