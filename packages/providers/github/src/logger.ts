import type { Logger } from "@notploy/core";

/** Escape the message part of a GitHub workflow command. */
export function escapeCommandValue(value: string): string {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

/**
 * A logger that speaks GitHub workflow commands. The core lifecycle only sees
 * the small Logger contract, so it never depends on the runner's syntax.
 */
export class WorkflowLogger implements Logger {
  private readonly write: (line: string) => void;

  constructor(write: (line: string) => void) {
    this.write = write;
  }

  info(message: string): void {
    this.write(`${message}\n`);
  }

  warning(message: string): void {
    this.command("warning", message);
  }

  error(message: string): void {
    this.command("error", message);
  }

  notice(message: string): void {
    this.command("notice", message);
  }

  /** Register a secret so the runner redacts every later occurrence. */
  mask(secret: string): void {
    if (!secret || /[\r\n]/.test(secret)) {
      return;
    }
    this.write(`::add-mask::${escapeCommandValue(secret)}\n`);
  }

  group(title: string): () => void {
    this.write(`::group::${escapeCommandValue(title)}\n`);
    return () => this.write("::endgroup::\n");
  }

  private command(name: string, message: string): void {
    this.write(`::${name}::${escapeCommandValue(message)}\n`);
  }
}
