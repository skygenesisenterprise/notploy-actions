import { ConfigError } from "@notploy/client";
import { describe, expect, it } from "vitest";
import { parseManifest, resolveTarget } from "../src/index.js";

const manifestYaml = `
version: 2
environments:
  prod:
    providerEnvironment: production
services:
  web:
    type: application
    targets:
      prod: app_web
  stack:
    type: compose
    path: deploy/compose.yml
    targets:
      prod: svc_stack
      staging: svc_stack_staging
deployment:
  wait: true
`;

describe("parseManifest", () => {
  it("parses a valid manifest", () => {
    const manifest = parseManifest(manifestYaml, "notploy.yml");
    expect(manifest.version).toBe(2);
    expect(manifest.services.web?.targets.prod).toBe("app_web");
    expect(manifest.services.stack?.path).toBe("deploy/compose.yml");
    expect(manifest.deployment.wait).toBe(true);
  });

  it("rejects unknown keys", () => {
    expect(() => parseManifest("version: 2\nsecret: nope\n", "notploy.yml")).toThrow(/unknown key/);
  });

  it("rejects the wrong schema version", () => {
    expect(() => parseManifest("version: 1\n", "notploy.yml")).toThrow(/version: 2/);
  });

  it("rejects a traversal in a compose path", () => {
    expect(() =>
      parseManifest(
        "version: 2\nservices:\n  s:\n    type: compose\n    path: ../escape.yml\n    targets: {}\n",
        "notploy.yml",
      ),
    ).toThrow(/repository-relative/);
  });

  it("rejects duplicate keys", () => {
    expect(() => parseManifest("version: 2\nversion: 2\n", "notploy.yml")).toThrow(/YAML/);
  });
});

describe("resolveTarget", () => {
  const manifest = parseManifest(manifestYaml, "notploy.yml");

  it("resolves an alias and maps the environment", () => {
    const resolved = resolveTarget(manifest, {
      service: "web",
      serviceType: "",
      project: "",
      environment: "prod",
    });
    expect(resolved).toMatchObject({
      service: "app_web",
      serviceAlias: "web",
      serviceType: "application",
      environment: "prod",
      providerEnvironment: "production",
    });
  });

  it("requires a channel for a compose target", () => {
    expect(() =>
      resolveTarget(manifest, {
        service: "stack",
        serviceType: "",
        project: "",
        environment: "",
      }),
    ).toThrow(/set `environment`/);
  });

  it("selects the requested channel", () => {
    const resolved = resolveTarget(manifest, {
      service: "stack",
      serviceType: "compose",
      project: "",
      environment: "staging",
    });
    expect(resolved.service).toBe("svc_stack_staging");
  });

  it("rejects an unknown channel", () => {
    expect(() =>
      resolveTarget(manifest, {
        service: "stack",
        serviceType: "compose",
        project: "",
        environment: "nope",
      }),
    ).toThrow(/no target for environment/);
  });

  it("rejects a conflicting explicit type", () => {
    expect(() =>
      resolveTarget(manifest, {
        service: "web",
        serviceType: "compose",
        project: "",
        environment: "prod",
      }),
    ).toThrow(/conflicts/);
  });

  it("lets an explicit project override the manifest", () => {
    const resolved = resolveTarget(manifest, {
      service: "web",
      serviceType: "",
      project: "override",
      environment: "prod",
    });
    expect(resolved.project).toBe("override");
  });

  it("keeps a bare id when a type is explicit", () => {
    const resolved = resolveTarget(manifest, {
      service: "app_xyz",
      serviceType: "application",
      project: "",
      environment: "",
    });
    expect(resolved.service).toBe("app_xyz");
    expect(resolved.serviceAlias).toBeUndefined();
  });

  it("fails closed on an unknown alias without a type", () => {
    expect(() =>
      resolveTarget(manifest, {
        service: "unknown",
        serviceType: "",
        project: "",
        environment: "",
      }),
    ).toThrow(ConfigError);
  });
});
