import { APIError, ProtocolError, TransportError } from "./errors.js";

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_USER_AGENT = "notploy-action";
export const MAX_ERROR_BODY_BYTES = 8 * 1024;
export const MAX_RESPONSE_BODY_BYTES = 8 * 1024 * 1024;
const ERROR_SNIPPET_LENGTH = 200;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_BACKOFF_MS = 5_000;
const BASE_BACKOFF_MS = 500;
const TRANSIENT_ATTEMPTS = 3;

export interface HttpTransportOptions {
  baseUrl: string;
  apiKey: string;
  userAgent?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Injectable for deterministic tests; defaults to a jittered exponential delay. */
  retryDelay?: (attempt: number, retryAfterMs: number) => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface RequestOptions {
  method: "GET" | "POST";
  operation: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Retry only idempotent requests: GETs and deploys carrying a key. */
  retry: boolean;
  signal?: AbortSignal;
}

interface ErrorBody {
  message?: unknown;
  code?: unknown;
  issues?: Array<{ message?: unknown }>;
}

export class HttpTransport {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly retryDelay: (attempt: number, retryAfterMs: number) => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(options: HttpTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.userAgent = (options.userAgent ?? DEFAULT_USER_AGENT).trim() || DEFAULT_USER_AGENT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.retryDelay = options.retryDelay ?? jitteredBackoff;
    this.sleep = options.sleep ?? sleepWithSignal;
  }

  /** Redact the credential from any text that may reach a log. */
  redact(text: string): string {
    if (!this.apiKey) {
      return text;
    }
    return text.split(this.apiKey).join("[redacted]");
  }

  async request<T>(options: RequestOptions): Promise<T | undefined> {
    const attempts = options.retry ? TRANSIENT_ATTEMPTS : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (attempt > 1) {
        const retryAfterMs = lastError instanceof APIError ? lastError.retryAfterMs : 0;
        await this.sleep(this.retryDelay(attempt, retryAfterMs), options.signal);
      }

      try {
        return await this.attempt<T>(options);
      } catch (error) {
        lastError = error;
        if (attempt === attempts || !isTransient(error)) {
          throw error;
        }
      }
    }

    throw lastError;
  }

  private async attempt<T>(options: RequestOptions): Promise<T | undefined> {
    const url = new URL(`${this.baseUrl}/${options.operation}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, value);
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.userAgent,
      "x-api-key": this.apiKey,
    };

    let payload: string | undefined;
    if (options.body !== undefined) {
      payload = JSON.stringify(options.body);
      headers["Content-Type"] = "application/json";
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        body: payload,
        signal,
        // Never forward the API key to another origin through a redirect.
        redirect: "manual",
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new TransportError(options.operation, `${options.operation} was aborted`, {
          cause: error,
        });
      }
      if (timeoutSignal.aborted) {
        throw new TransportError(
          options.operation,
          `${options.operation} timed out after ${this.timeoutMs}ms`,
          { cause: error },
        );
      }
      throw new TransportError(
        options.operation,
        `${options.operation} request to ${url.host} failed: ${safeMessage(error)}`,
        { cause: error },
      );
    }

    if (response.status < 200 || response.status > 299) {
      throw await this.apiError(options.operation, response);
    }

    const text = await this.readLimited(response, MAX_RESPONSE_BODY_BYTES);
    if (text.trim() === "") {
      return undefined;
    }
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new ProtocolError(
        options.operation,
        `${options.operation} returned a response that is not JSON: ${safeMessage(error)}`,
      );
    }
  }

  private async apiError(operation: string, response: Response): Promise<APIError> {
    if (response.status >= 300 && response.status < 400) {
      return new APIError({
        operation,
        statusCode: response.status,
        message: "unexpected redirect; the endpoint must answer directly",
      });
    }

    const text = await this.readLimited(response, MAX_ERROR_BODY_BYTES);
    let parsed: ErrorBody | undefined;
    try {
      parsed = JSON.parse(text) as ErrorBody;
    } catch {
      parsed = undefined;
    }

    const issueMessage = parsed?.issues?.find(
      (issue) => typeof issue?.message === "string",
    )?.message;
    const message =
      firstString(parsed?.message) ??
      firstString(issueMessage) ??
      snippet(text) ??
      response.statusText ??
      "";

    return new APIError({
      operation,
      statusCode: response.status,
      message: this.redact(message),
      apiCode: firstString(parsed?.code) ?? "",
      retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
    });
  }

  private async readLimited(response: Response, limit: number): Promise<string> {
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
}

export function jitteredBackoff(attempt: number, retryAfterMs: number): number {
  if (retryAfterMs > 0) {
    return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  }
  const exponential = BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 2);
  const jittered = exponential / 2 + Math.random() * (exponential / 2);
  return Math.min(Math.round(jittered), MAX_BACKOFF_MS);
}

function isTransient(error: unknown): boolean {
  if (error instanceof APIError) {
    return error.retryable;
  }
  return error instanceof TransportError;
}

function parseRetryAfter(header: string | null): number {
  if (!header) {
    return 0;
  }
  const seconds = Number.parseInt(header.trim(), 10);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.min(seconds, 60) * 1000;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(signal?.reason ?? new Error("aborted"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function firstString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function snippet(text: string): string | undefined {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) {
    return undefined;
  }
  return flat.length > ERROR_SNIPPET_LENGTH ? `${flat.slice(0, ERROR_SNIPPET_LENGTH)}…` : flat;
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
