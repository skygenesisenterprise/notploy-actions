import { describe, expect, it, vi } from "vitest";
import { APIError, HttpTransport, ProtocolError, TransportError } from "../src/index.js";

function transport(
  fetchImpl: typeof fetch,
  overrides: { retryDelay?: (attempt: number, retryAfterMs: number) => number } = {},
) {
  return new HttpTransport({
    baseUrl: "https://notploy.test/api",
    apiKey: "secret-key",
    userAgent: "notploy-action/test",
    fetchImpl,
    retryDelay: overrides.retryDelay ?? (() => 0),
  });
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("HttpTransport", () => {
  it("sends the API key and user agent", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
    await transport(fetchImpl as unknown as typeof fetch).request({
      method: "GET",
      operation: "ping",
      retry: true,
    });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://notploy.test/api/ping");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("secret-key");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("notploy-action/test");
    expect(init.redirect).toBe("manual");
  });

  it("returns undefined for an empty body", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await transport(fetchImpl as unknown as typeof fetch).request({
      method: "POST",
      operation: "action",
      retry: false,
    });
    expect(result).toBeUndefined();
  });

  it("retries a retryable request up to three attempts", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "boom" }, 503))
      .mockResolvedValueOnce(jsonResponse({ message: "boom" }, 500))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    const result = await transport(fetchImpl as unknown as typeof fetch).request<{ ok: boolean }>({
      method: "GET",
      operation: "status",
      retry: true,
    });
    expect(result).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("never retries a request without the retry flag", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: "conflict" }, 409));
    await expect(
      transport(fetchImpl as unknown as typeof fetch).request({
        method: "POST",
        operation: "deploy",
        retry: false,
      }),
    ).rejects.toBeInstanceOf(APIError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not retry client errors", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: "bad" }, 400));
    await expect(
      transport(fetchImpl as unknown as typeof fetch).request({
        method: "GET",
        operation: "status",
        retry: true,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("honours Retry-After on 429", async () => {
    const delays: number[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "slow down" }, 429, { "Retry-After": "7" }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    await transport(fetchImpl as unknown as typeof fetch, {
      retryDelay: (_attempt, retryAfterMs) => {
        delays.push(retryAfterMs);
        return 0;
      },
    }).request({ method: "GET", operation: "status", retry: true });

    expect(delays).toEqual([7000]);
  });

  it("builds an actionable API error and redacts the key", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ message: "key secret-key is not allowed to do this", code: "FORBIDDEN" }, 403),
    );
    const error = await transport(fetchImpl as unknown as typeof fetch)
      .request({ method: "GET", operation: "status", retry: false })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(APIError);
    const apiError = error as APIError;
    expect(apiError.statusCode).toBe(403);
    expect(apiError.apiCode).toBe("FORBIDDEN");
    expect(apiError.message).not.toContain("secret-key");
    expect(apiError.message).toContain("[redacted]");
    expect(apiError.hint()).toContain("scope");
  });

  it("treats an unexpected redirect as an error instead of following it", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 302, headers: { Location: "https://evil.test" } }),
    );
    const error = await transport(fetchImpl as unknown as typeof fetch)
      .request({ method: "GET", operation: "status", retry: false })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).message).toContain("unexpected redirect");
  });

  it("rejects a non-JSON success body", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>", { status: 200 }));
    await expect(
      transport(fetchImpl as unknown as typeof fetch).request({
        method: "GET",
        operation: "status",
        retry: false,
      }),
    ).rejects.toBeInstanceOf(ProtocolError);
  });

  it("reports an aborted request as a transport error", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(
      async (_url: URL, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const fail = () => reject(new DOMException("aborted", "AbortError"));
          if (init.signal?.aborted) {
            fail();
            return;
          }
          init.signal?.addEventListener("abort", fail);
        }),
    );
    await expect(
      transport(fetchImpl as unknown as typeof fetch).request({
        method: "GET",
        operation: "status",
        retry: false,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(TransportError);
  });
});
