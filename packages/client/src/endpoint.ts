import { ConfigError } from "./errors.js";

const API_PATH = "/api";

/**
 * Turn an instance origin into the API base URL: `https://host` becomes
 * `https://host/api`. Rejects non-http(s) schemes, embedded credentials, and
 * silently drops query strings and fragments.
 */
export function normalizeEndpoint(endpoint: string): string {
  const raw = endpoint.trim();
  if (!raw) {
    throw new ConfigError("input `endpoint` must not be empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError("input `endpoint` is not a valid URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ConfigError("input `endpoint` must use http or https");
  }
  if (!parsed.hostname) {
    throw new ConfigError("input `endpoint` is missing a host");
  }
  if (parsed.username || parsed.password) {
    throw new ConfigError("input `endpoint` must not contain credentials");
  }

  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (!pathname.endsWith(API_PATH)) {
    pathname += API_PATH;
  }
  parsed.pathname = pathname;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}
