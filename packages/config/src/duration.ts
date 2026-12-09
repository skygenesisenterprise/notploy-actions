import { ConfigError } from "@notploy/client";

const DURATION_PART = /(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/gi;
const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * Parse a human duration (`90s`, `30m`, `1h30m`, `1d`). Units are required so a
 * bare number cannot be mistaken for seconds or minutes.
 */
export function parseDurationMs(raw: string, inputName: string): number {
  const value = raw.trim();
  if (!value) {
    throw new ConfigError(`input \`${inputName}\` must be a duration such as \`30m\` or \`5s\``);
  }

  let total = 0;
  let index = 0;
  for (const match of value.matchAll(DURATION_PART)) {
    if (match.index !== index) {
      throw new ConfigError(
        `input \`${inputName}\` must be a duration such as \`30m\` or \`5s\`, got \`${raw}\``,
      );
    }
    const amount = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    total += amount * UNIT_MS[unit];
    index += match[0].length;
  }

  if (index !== value.length || total <= 0) {
    throw new ConfigError(
      `input \`${inputName}\` must be a positive duration such as \`30m\` or \`5s\`, got \`${raw}\``,
    );
  }
  return Math.round(total);
}

/** Render milliseconds as the duration labels used in logs and summaries. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "";
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${trim(seconds)}s`;
  }
  const minutes = seconds / 60;
  if (minutes < 60) {
    return `${trim(minutes)}m`;
  }
  const hours = minutes / 60;
  if (hours < 24) {
    return `${trim(hours)}h`;
  }
  return `${trim(hours / 24)}d`;
}

function trim(value: number): string {
  return Number(value.toFixed(2)).toString();
}
