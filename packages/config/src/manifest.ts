import { readFile, stat } from "node:fs/promises";
import { isAbsolute, posix, resolve, sep } from "node:path";
import { ConfigError, type ServiceType } from "@notploy/client";
import { parseDocument } from "yaml";

const MAX_MANIFEST_BYTES = 256 * 1024;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface EnvironmentDefinition {
  providerEnvironment?: string;
}

export interface ServiceDefinition {
  type: ServiceType;
  project?: string;
  path?: string;
  targets: Record<string, string>;
}

export interface DeploymentDefaults {
  wait?: boolean;
  timeout?: string;
}

export interface Manifest {
  version: 2;
  environments: Record<string, EnvironmentDefinition>;
  services: Record<string, ServiceDefinition>;
  deployment: DeploymentDefaults;
  /** Repository-relative path used in messages; never an absolute path. */
  path: string;
}

export interface ManifestTargetInput {
  service: string;
  serviceType: string;
  project: string;
  environment: string;
}

export interface ResolvedTarget {
  service?: string;
  serviceAlias?: string;
  serviceType?: ServiceType;
  project?: string;
  environment?: string;
  providerEnvironment?: string;
  composePath?: string;
  /** Defaults inherited from the manifest, overridden by explicit inputs. */
  wait?: boolean;
  timeout?: string;
}

/**
 * Load and validate a versioned action manifest. The file must stay inside the
 * checkout: it is repository configuration, not an arbitrary file reader.
 */
export async function loadManifest(cwd: string, configPath: string): Promise<Manifest> {
  const root = resolve(cwd);
  const absolute = resolve(root, configPath);
  if (absolute !== root && !absolute.startsWith(root + sep)) {
    throw new ConfigError("input `config` must point to a file inside the repository");
  }

  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(absolute);
  } catch {
    throw new ConfigError(
      `input \`config\` points to a missing file: ${displayPath(root, absolute)}`,
    );
  }
  if (!info.isFile()) {
    throw new ConfigError(`input \`config\` must point to a file: ${displayPath(root, absolute)}`);
  }
  if (info.size > MAX_MANIFEST_BYTES) {
    throw new ConfigError(
      `input \`config\` is larger than ${MAX_MANIFEST_BYTES} bytes: ${displayPath(root, absolute)}`,
    );
  }

  const text = await readFile(absolute, "utf8");
  return parseManifest(text, displayPath(root, absolute));
}

export function parseManifest(text: string, label: string): Manifest {
  const document = parseDocument(text, {
    uniqueKeys: true,
    schema: "core",
    prettyErrors: true,
  });
  if (document.errors.length > 0) {
    throw new ConfigError(
      `${label} is not valid YAML: ${document.errors[0]?.message ?? "parse error"}`,
    );
  }
  const value = document.toJS({ maxAliasCount: 100 }) as unknown;
  if (!isRecord(value)) {
    throw new ConfigError(`${label} must contain a YAML mapping`);
  }

  rejectUnknownKeys(value, ["version", "environments", "services", "deployment"], label);
  if (value.version !== 2) {
    throw new ConfigError(`${label} must declare \`version: 2\``);
  }

  const environments = parseEnvironments(value.environments, label);
  const services = parseServices(value.services, label);
  const deployment = parseDeployment(value.deployment, label);

  return { version: 2, environments, services, deployment, path: label };
}

/**
 * Resolve a user-facing alias through the manifest. Unknown aliases, missing
 * channels and conflicting service types fail closed instead of guessing.
 */
export function resolveTarget(
  manifest: Manifest | undefined,
  input: ManifestTargetInput,
): ResolvedTarget {
  const alias = input.service.trim();
  const environment = input.environment.trim();
  const explicitType = input.serviceType.trim().toLowerCase();
  const project = input.project.trim();

  if (explicitType && explicitType !== "application" && explicitType !== "compose") {
    throw new ConfigError(
      `input \`service-type\` must be \`application\` or \`compose\`, got \`${input.serviceType.trim()}\``,
    );
  }

  if (!manifest || !alias) {
    return {
      service: alias || undefined,
      serviceType: (explicitType || undefined) as ServiceType | undefined,
      project: project || undefined,
      environment: environment || undefined,
      providerEnvironment: environment || undefined,
    };
  }

  const definition = manifest.services[alias];
  if (!definition) {
    // A stable server id may be passed directly, but its type must be explicit:
    // guessing application vs compose is exactly the ambiguity to avoid.
    if (!explicitType) {
      throw new ConfigError(
        `${manifest.path} does not declare the service alias \`${alias}\`; set \`service-type\` to use it as a stable target id`,
      );
    }
    return {
      service: alias,
      serviceType: explicitType as ServiceType,
      project: project || undefined,
      environment: environment || undefined,
      providerEnvironment: environment || undefined,
    };
  }

  const type = (explicitType || definition.type) as ServiceType;
  if (explicitType && explicitType !== definition.type) {
    throw new ConfigError(
      `service \`${alias}\` is declared as \`${definition.type}\` in ${manifest.path}; \`service-type: ${explicitType}\` conflicts with it`,
    );
  }

  if (definition.type === "compose" && !environment) {
    throw new ConfigError(
      `service \`${alias}\` is a compose target with channels; set \`environment\` to one of: ${Object.keys(definition.targets).join(", ")}`,
    );
  }

  let target: string | undefined;
  if (environment) {
    target = definition.targets[environment];
    if (!target) {
      throw new ConfigError(
        `service \`${alias}\` has no target for environment \`${environment}\` in ${manifest.path}; known channels: ${Object.keys(definition.targets).join(", ") || "(none)"}`,
      );
    }
  } else {
    const channels = Object.keys(definition.targets);
    if (channels.length === 1) {
      target = definition.targets[channels[0] as string];
    } else if (channels.length > 1) {
      throw new ConfigError(
        `service \`${alias}\` has several channels; set \`environment\` to one of: ${channels.join(", ")}`,
      );
    }
  }

  const providerEnvironment =
    manifest.environments[environment]?.providerEnvironment ?? environment;
  const resolvedProject = project || definition.project;

  return {
    service: target ?? alias,
    serviceAlias: alias,
    serviceType: type,
    project: resolvedProject || undefined,
    environment: environment || undefined,
    providerEnvironment: providerEnvironment || undefined,
    composePath: definition.path,
    wait: manifest.deployment.wait,
    timeout: manifest.deployment.timeout,
  };
}

function parseEnvironments(value: unknown, label: string): Record<string, EnvironmentDefinition> {
  if (value === undefined || value === null) {
    return {};
  }
  const record = expectRecord(value, `${label}: \`environments\``);
  const environments: Record<string, EnvironmentDefinition> = {};
  for (const [name, raw] of Object.entries(record)) {
    expectName(name, `${label}: environment name`);
    const entry = expectRecord(raw, `${label}: environments.${name}`);
    rejectUnknownKeys(entry, ["providerEnvironment"], `${label}: environments.${name}`);
    const providerEnvironment =
      entry.providerEnvironment === undefined
        ? undefined
        : expectNonEmptyString(
            entry.providerEnvironment,
            `${label}: environments.${name}.providerEnvironment`,
          );
    environments[name] = { providerEnvironment };
  }
  return environments;
}

function parseServices(value: unknown, label: string): Record<string, ServiceDefinition> {
  if (value === undefined || value === null) {
    return {};
  }
  const record = expectRecord(value, `${label}: \`services\``);
  const services: Record<string, ServiceDefinition> = {};
  for (const [name, raw] of Object.entries(record)) {
    expectName(name, `${label}: service name`);
    const entry = expectRecord(raw, `${label}: services.${name}`);
    rejectUnknownKeys(entry, ["type", "project", "path", "targets"], `${label}: services.${name}`);

    const type = expectString(entry.type, `${label}: services.${name}.type`);
    if (type !== "application" && type !== "compose") {
      throw new ConfigError(
        `${label}: services.${name}.type must be \`application\` or \`compose\`, got \`${type}\``,
      );
    }

    const project =
      entry.project === undefined
        ? undefined
        : expectNonEmptyString(entry.project, `${label}: services.${name}.project`);
    const composePath =
      entry.path === undefined
        ? undefined
        : expectSafePath(entry.path, `${label}: services.${name}.path`);

    const targetsRecord = expectRecord(entry.targets, `${label}: services.${name}.targets`);
    const targets: Record<string, string> = {};
    for (const [channel, target] of Object.entries(targetsRecord)) {
      expectName(channel, `${label}: services.${name}.targets key`);
      targets[channel] = expectNonEmptyString(
        target,
        `${label}: services.${name}.targets.${channel}`,
      );
    }

    services[name] = { type, project, path: composePath, targets };
  }
  return services;
}

function parseDeployment(value: unknown, label: string): DeploymentDefaults {
  if (value === undefined || value === null) {
    return {};
  }
  const record = expectRecord(value, `${label}: \`deployment\``);
  rejectUnknownKeys(record, ["wait", "timeout"], `${label}: deployment`);

  const wait =
    record.wait === undefined
      ? undefined
      : (() => {
          if (typeof record.wait !== "boolean") {
            throw new ConfigError(`${label}: deployment.wait must be a boolean`);
          }
          return record.wait;
        })();

  const timeout =
    record.timeout === undefined
      ? undefined
      : expectNonEmptyString(record.timeout, `${label}: deployment.timeout`);

  return { wait, timeout };
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ConfigError(`${label} must be a YAML mapping`);
  }
  return value;
}

function expectString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function expectNonEmptyString(value: unknown, label: string): string {
  return expectString(value, label);
}

function expectSafePath(value: unknown, label: string): string {
  const raw = expectString(value, label);
  if (raw.includes("\0")) {
    throw new ConfigError(`${label} must not contain a NUL byte`);
  }
  const normalized = posix.normalize(raw.replaceAll("\\", "/"));
  if (isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../")) {
    throw new ConfigError(`${label} must be a repository-relative path without \`..\``);
  }
  if (normalized.length > 500) {
    throw new ConfigError(`${label} must be at most 500 characters`);
  }
  return normalized;
}

function expectName(value: string, label: string): void {
  if (value.length > 100 || !NAME.test(value)) {
    throw new ConfigError(
      `${label} must match [A-Za-z0-9][A-Za-z0-9._-]* and be at most 100 characters`,
    );
  }
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new ConfigError(`${label} has unknown key(s): ${unknown.join(", ")}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function displayPath(root: string, absolute: string): string {
  return absolute === root ? "." : absolute.slice(root.length + 1);
}
