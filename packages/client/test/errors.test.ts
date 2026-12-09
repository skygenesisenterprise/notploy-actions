import { describe, expect, it } from "vitest";
import { APIError, isCicdUnavailable } from "../src/index.js";

function apiError(statusCode: number, message: string): APIError {
  return new APIError({ operation: "cicd.deploy", statusCode, message });
}

describe("isCicdUnavailable", () => {
  it.each([
    [401, "Not a CI/CD token"],
    [403, "This token is not a CI/CD token"],
    [403, "The token is not allowed to deploy"],
    [403, "Notploy CI/CD API token required"],
    [404, "Not found"],
  ])("treats %i %j as an unavailable CI/CD surface", (status, message) => {
    expect(isCicdUnavailable(apiError(status, message))).toBe(true);
  });

  it.each([
    [401, "invalid api key"],
    [403, "forbidden"],
    [404, "Deployment not found"],
    [400, "bad request"],
    [409, "conflict"],
    [429, "rate limited"],
    [500, "internal error"],
  ])("does not fall back on %i %j", (status, message) => {
    expect(isCicdUnavailable(apiError(status, message))).toBe(false);
  });

  it("ignores non-API errors", () => {
    expect(isCicdUnavailable(new Error("Not found"))).toBe(false);
  });
});

describe("APIError.hint", () => {
  it("explains a missing CI/CD token", () => {
    expect(apiError(401, "Not a CI/CD token").hint()).toContain("api-mode: legacy");
  });

  it("names the input to check on 401", () => {
    expect(apiError(401, "invalid").hint()).toContain("api-key");
  });

  it("has no hint for an unclassified status", () => {
    expect(apiError(418, "teapot").hint()).toBe("");
  });
});
