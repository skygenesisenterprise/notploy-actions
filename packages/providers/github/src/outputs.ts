import { randomBytes } from "node:crypto";
import { appendFile, open } from "node:fs/promises";
import type { Getenv } from "./context.js";

const OUTPUT_ENV = "GITHUB_OUTPUT";
const SUMMARY_ENV = "GITHUB_STEP_SUMMARY";

/**
 * Append every step output to `$GITHUB_OUTPUT`, in a stable (sorted) order so
 * two runs with the same inputs produce the same file. Multi-line values use
 * the delimiter form GitHub requires. A no-op outside GitHub Actions.
 */
export async function writeOutputs(getenv: Getenv, values: Record<string, string>): Promise<void> {
  const path = getenv(OUTPUT_ENV);
  const keys = Object.keys(values).sort();
  if (!path || keys.length === 0) {
    return;
  }

  const handle = await open(path, "a", 0o644);
  try {
    for (const key of keys) {
      await handle.write(formatOutput(key, values[key] ?? ""));
    }
  } finally {
    await handle.close();
  }
}

/** Append markdown to the job summary; a no-op outside GitHub Actions. */
export async function writeSummary(getenv: Getenv, markdown: string): Promise<void> {
  const path = getenv(SUMMARY_ENV);
  if (!path || !markdown.trim()) {
    return;
  }
  await appendFile(path, markdown, { encoding: "utf8", mode: 0o644 });
}

export function formatOutput(name: string, value: string): string {
  if (!/[\r\n]/.test(value)) {
    return `${name}=${value}\n`;
  }
  const delimiter = `ghadelimiter_${randomBytes(8).toString("hex")}`;
  return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
}
