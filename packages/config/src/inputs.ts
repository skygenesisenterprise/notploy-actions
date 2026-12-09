import { ConfigError } from "@notploy/client";

export type Getenv = (name: string) => string | undefined;

const PREFIX = "INPUT_";

/**
 * Read an action input. The runner upper-cases names and replaces spaces with
 * underscores; hyphen handling has varied, so both spellings are accepted.
 */
export function readInput(getenv: Getenv, name: string): string {
  const upper = name.toUpperCase();
  for (const key of new Set([`${PREFIX}${upper}`, `${PREFIX}${upper.replaceAll("-", "_")}`])) {
    const value = getenv(key);
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return "";
}

export function parseBoolean(raw: string, inputName: string, fallback: boolean): boolean {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return fallback;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new ConfigError(
    `input \`${inputName}\` must be a boolean such as \`true\` or \`false\`, got \`${raw.trim()}\``,
  );
}

export function parseBoundedInteger(
  raw: string,
  inputName: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = raw.trim();
  if (!value) {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    throw new ConfigError(
      `input \`${inputName}\` must be a number between ${min} and ${max}, got \`${value}\``,
    );
  }
  const parsed = Number.parseInt(value, 10);
  if (parsed < min || parsed > max) {
    throw new ConfigError(
      `input \`${inputName}\` must be a number between ${min} and ${max}, got \`${value}\``,
    );
  }
  return parsed;
}

export function maxLength(value: string, inputName: string, limit: number): string {
  if (value.length > limit) {
    throw new ConfigError(
      `input \`${inputName}\` must be at most ${limit} characters, got ${value.length}`,
    );
  }
  return value;
}
