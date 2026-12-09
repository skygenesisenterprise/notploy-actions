import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError } from "@notploy/client";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/index.js";

function env(values: Record<string, string>) {
  return (name: string) => values[name];
}

const base = {
  INPUT_ENDPOINT: "https://notploy.example.com",
  "INPUT_API-KEY": "token",
};

describe("loadConfig", () => {
  it("keeps the v1 application-id contract", async () => {
    const config = await loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "my-app" }));
    expect(config.applicationId).toBe("my-app");
    expect(config.serviceType).toBe("application");
    expect(config.apiMode).toBe("auto");
    expect(config.metadata).toBe(true);
    expect(config.wait).toBe(true);
    expect(config.timeoutMs).toBe(30 * 60_000);
    expect(config.pollIntervalMs).toBe(5_000);
    expect(config.logTail).toBe(100);
    expect(config.cancelOnTimeout).toBe(false);
    expect(config.reportingMode).toBe("auto");
  });

  it("accepts the underscored input spelling", async () => {
    const config = await loadConfig(
      env({
        INPUT_ENDPOINT: "https://notploy.example.com",
        INPUT_API_KEY: "token",
        INPUT_APPLICATION_ID: "my-app",
      }),
    );
    expect(config.apiKey).toBe("token");
    expect(config.applicationId).toBe("my-app");
  });

  it("resolves a service with an explicit type", async () => {
    const config = await loadConfig(
      env({ ...base, INPUT_SERVICE: "api", INPUT_SERVICE_TYPE: "compose" }),
    );
    expect(config.service).toBe("api");
    expect(config.serviceType).toBe("compose");
  });

  it("requires a type for a bare service id", async () => {
    await expect(loadConfig(env({ ...base, INPUT_SERVICE: "api" }))).rejects.toThrow(
      /service-type/,
    );
  });

  it("rejects service and application-id together", async () => {
    await expect(
      loadConfig(env({ ...base, INPUT_SERVICE: "api", "INPUT_APPLICATION-ID": "app" })),
    ).rejects.toThrow(/mutually exclusive/);
  });

  it("rejects a compose type for application-id", async () => {
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_SERVICE_TYPE: "compose" })),
    ).rejects.toThrow(/only target an Application/);
  });

  it("parses compound durations", async () => {
    const config = await loadConfig(
      env({
        ...base,
        "INPUT_APPLICATION-ID": "app",
        INPUT_TIMEOUT: "1h30m",
        "INPUT_POLL-INTERVAL": "2s",
      }),
    );
    expect(config.timeoutMs).toBe(90 * 60_000);
    expect(config.pollIntervalMs).toBe(2_000);
  });

  it("bounds the timeout and poll interval", async () => {
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_TIMEOUT: "25h" })),
    ).rejects.toThrow(/at most 24h/);
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_TIMEOUT: "0s" })),
    ).rejects.toThrow(/positive duration/);
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", "INPUT_POLL-INTERVAL": "500ms" })),
    ).rejects.toThrow(/at least 1s/);
  });

  it("forces legacy when metadata is disabled", async () => {
    const config = await loadConfig(
      env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_METADATA: "false" }),
    );
    expect(config.metadata).toBe(false);
    expect(config.apiMode).toBe("legacy");
  });

  it("rejects metadata: false with api-mode: cicd", async () => {
    await expect(
      loadConfig(
        env({
          ...base,
          "INPUT_APPLICATION-ID": "app",
          INPUT_METADATA: "false",
          "INPUT_API-MODE": "cicd",
        }),
      ),
    ).rejects.toThrow(/requires the CI run metadata/);
  });

  it("validates enums and booleans", async () => {
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", "INPUT_API-MODE": "grpc" })),
    ).rejects.toThrow(/api-mode/);
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_WAIT: "yes" })),
    ).rejects.toThrow(/boolean/);
    await expect(
      loadConfig(
        env({ ...base, "INPUT_APPLICATION-ID": "app", "INPUT_REPORTING-MODE": "carrier-pigeon" }),
      ),
    ).rejects.toThrow(/reporting-mode/);
  });

  it("validates the revision sha", async () => {
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_REVISION: "main" })),
    ).rejects.toThrow(/commit sha/);
    const config = await loadConfig(
      env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_REVISION: "abcdef123456" }),
    );
    expect(config.revision).toBe("abcdef123456");
  });

  it("bounds user-controlled metadata", async () => {
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", INPUT_TITLE: "x".repeat(201) })),
    ).rejects.toThrow(/title/);
    await expect(
      loadConfig(env({ ...base, "INPUT_APPLICATION-ID": "app", "INPUT_LOG-TAIL": "5001" })),
    ).rejects.toThrow(/log-tail/);
  });

  it("reports every missing required input at once", async () => {
    await expect(loadConfig(env({}))).rejects.toThrow(/endpoint/);
  });

  it("loads and applies a manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "notploy-config-"));
    await writeFile(
      join(root, "notploy.yml"),
      [
        "version: 2",
        "environments:",
        "  prod:",
        "    providerEnvironment: production",
        "services:",
        "  api:",
        "    type: application",
        "    project: platform",
        "    targets:",
        "      prod: app_123",
        "deployment:",
        "  wait: false",
        "  timeout: 10m",
      ].join("\n"),
    );

    const config = await loadConfig(
      env({
        ...base,
        INPUT_SERVICE: "api",
        INPUT_ENVIRONMENT: "prod",
        INPUT_CONFIG: "notploy.yml",
      }),
      { cwd: root },
    );

    expect(config.service).toBe("app_123");
    expect(config.serviceAlias).toBe("api");
    expect(config.serviceType).toBe("application");
    expect(config.project).toBe("platform");
    expect(config.providerEnvironment).toBe("production");
    expect(config.wait).toBe(false);
    expect(config.timeoutMs).toBe(10 * 60_000);
    expect(config.manifestPath).toBe("notploy.yml");
  });

  it("rejects a config outside the repository", async () => {
    await expect(
      loadConfig(
        env({
          ...base,
          INPUT_SERVICE: "api",
          INPUT_SERVICE_TYPE: "application",
          INPUT_CONFIG: "../x.yml",
        }),
      ),
    ).rejects.toThrow(ConfigError);
  });
});
