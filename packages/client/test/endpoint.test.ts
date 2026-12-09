import { describe, expect, it } from "vitest";
import { ConfigError, normalizeEndpoint } from "../src/index.js";

describe("normalizeEndpoint", () => {
  it("appends the API base path", () => {
    expect(normalizeEndpoint("https://notploy.example.com")).toBe(
      "https://notploy.example.com/api",
    );
  });

  it("keeps an existing /api suffix and trims slashes", () => {
    expect(normalizeEndpoint("https://notploy.example.com/api/")).toBe(
      "https://notploy.example.com/api",
    );
  });

  it("keeps a deployment subpath", () => {
    expect(normalizeEndpoint("https://example.com/notploy")).toBe(
      "https://example.com/notploy/api",
    );
  });

  it("drops query strings and fragments", () => {
    expect(normalizeEndpoint("https://example.com/?x=1#frag")).toBe("https://example.com/api");
  });

  it("accepts http for local instances", () => {
    expect(normalizeEndpoint("http://localhost:3000")).toBe("http://localhost:3000/api");
  });

  it.each([
    ["", "must not be empty"],
    ["not a url", "not a valid URL"],
    ["ftp://example.com", "http or https"],
    ["https://user:pass@example.com", "credentials"],
  ])("rejects %j", (value, expected) => {
    expect(() => normalizeEndpoint(value)).toThrow(ConfigError);
    expect(() => normalizeEndpoint(value)).toThrow(new RegExp(expected, "i"));
  });
});
