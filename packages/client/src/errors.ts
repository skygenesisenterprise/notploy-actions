/** Error model shared by every Notploy client surface. */

export type ErrorCode =
  | "config"
  | "transport"
  | "timeout"
  | "http"
  | "protocol"
  | "lifecycle"
  | "provider";

export class NotployError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NotployError";
    this.code = code;
  }
}

/** Invalid, missing or contradictory configuration. */
export class ConfigError extends NotployError {
  constructor(message: string) {
    super("config", message);
    this.name = "ConfigError";
  }
}

/** The request never produced an HTTP response (DNS, TLS, reset, abort). */
export class TransportError extends NotployError {
  readonly operation: string;

  constructor(operation: string, message: string, options?: { cause?: unknown }) {
    super("transport", message, options);
    this.name = "TransportError";
    this.operation = operation;
  }
}

/** The caller's wait expired. It does not mean the deployment stopped. */
export class TimeoutError extends NotployError {
  constructor(message: string) {
    super("timeout", message);
    this.name = "TimeoutError";
  }
}

/** A response that could not be understood as the contract requires. */
export class ProtocolError extends NotployError {
  readonly operation: string;

  constructor(operation: string, message: string) {
    super("protocol", message);
    this.name = "ProtocolError";
    this.operation = operation;
  }
}

export interface ApiErrorBody {
  message?: unknown;
  code?: unknown;
  issues?: Array<{ message?: unknown }>;
}

/** A non-2xx response. It never carries request headers or the API key. */
export class APIError extends NotployError {
  readonly operation: string;
  readonly statusCode: number;
  readonly apiCode: string;
  readonly retryAfterMs: number;

  constructor(options: {
    operation: string;
    statusCode: number;
    message: string;
    apiCode?: string;
    retryAfterMs?: number;
  }) {
    const detail = options.message.trim() || `HTTP ${options.statusCode}`;
    const suffix = options.apiCode ? ` [${options.apiCode}]` : "";
    super(
      "http",
      `${options.operation} failed with HTTP ${options.statusCode}: ${detail}${suffix}`,
    );
    this.name = "APIError";
    this.operation = options.operation;
    this.statusCode = options.statusCode;
    this.apiCode = options.apiCode ?? "";
    this.retryAfterMs = options.retryAfterMs ?? 0;
  }

  get unauthorized(): boolean {
    return this.statusCode === 401 || this.statusCode === 403;
  }

  get notFound(): boolean {
    return this.statusCode === 404;
  }

  get rateLimited(): boolean {
    return this.statusCode === 429;
  }

  get retryable(): boolean {
    return this.rateLimited || this.statusCode >= 500 || this.statusCode === 408;
  }

  mentions(...phrases: string[]): boolean {
    const message = this.message.toLowerCase();
    return phrases.some((phrase) => message.includes(phrase.toLowerCase()));
  }

  /** Human remediation for the most common failures. */
  hint(): string {
    switch (true) {
      case this.mentions("not a ci/cd token"):
        return "This API key is not a Notploy CI/CD token. Create one from the project's CI/CD page in Notploy, or set `api-mode: legacy` to use the classic endpoints.";
      case this.mentions("not allowed to"):
        return "The CI/CD token exists but its scope does not grant this action; edit the token's actions on the project's CI/CD page in Notploy.";
      case this.mentions("notploy cicd api token", "notploy ci/cd api token"):
        return "The CI/CD API needs its own credential: create a CI/CD token from the project's CI/CD page in Notploy and pass it as `api-key`.";
      case this.statusCode === 400:
        return "Notploy rejected the request; check `service`/`application-id`, `service-type`, `project` and `environment`.";
      case this.statusCode === 401:
        return "Notploy rejected the API key; check the `api-key` input (NOTPLOY_API_KEY).";
      case this.statusCode === 403:
        return "The API key is valid but not allowed to deploy this target; check its project, environment and service scope.";
      case this.statusCode === 404:
        return "Not found; check the `endpoint` input and the target, and that the instance exposes this endpoint.";
      case this.statusCode === 409:
        return "Notploy reported a conflict; the target may already be deploying.";
      case this.statusCode === 429:
        return "Notploy is rate limiting this API key; retry later or increase `poll-interval`.";
      case this.statusCode >= 500:
        return "Notploy returned a server error; retry, and check the instance logs if it persists.";
      default:
        return "";
    }
  }
}

/**
 * Whether a failed CI/CD call means "this instance or credential has no CI/CD
 * API", the only case where the action may retry the same intent on the legacy
 * surface. Any other failure must reach the user.
 */
export function isCicdUnavailable(error: unknown): boolean {
  if (!(error instanceof APIError)) {
    return false;
  }
  if (error.statusCode === 401 || error.statusCode === 403) {
    return error.mentions(
      "notploy cicd api token",
      "notploy ci/cd api token",
      "not a ci/cd token",
      "not allowed to",
    );
  }
  if (error.statusCode === 404) {
    // An instance without the router answers "Not found"; a known route names
    // the missing object ("Deployment not found", "Project not found").
    const message = error.message.replace(/^.*?failed with HTTP \d+:\s*/i, "").trim();
    const plain = message.replace(/\s*\[[^\]]*\]$/, "").trim();
    return /^not found$/i.test(plain);
  }
  return false;
}
