const ELLIPSIS = "…";

/** Cut at a rune boundary so multi-byte characters are never split. */
export function truncate(value: string, limit: number): string {
  const runes = [...value];
  if (runes.length <= limit) {
    return value;
  }
  return `${runes.slice(0, Math.max(0, limit - 1)).join("")}${ELLIPSIS}`;
}

/**
 * Remove every known secret from text that may be printed. Literal values are
 * replaced first, then their URL-encoded and base64 forms (where long enough),
 * which covers the encoding variants a server error may echo.
 */
export function redact(text: string, secrets: Iterable<string>): string {
  let output = text;
  for (const secret of secrets) {
    const value = secret.trim();
    if (value.length < 4) {
      continue;
    }
    output = output.split(value).join("[redacted]");
    const encoded = encodeURIComponent(value);
    if (encoded !== value) {
      output = output.split(encoded).join("[redacted]");
    }
    if (value.length >= 8) {
      const base64 = Buffer.from(value, "utf8").toString("base64");
      if (base64.length >= 8) {
        output = output.split(base64).join("[redacted]");
      }
    }
  }
  return output;
}

/**
 * Bound a log excerpt for a summary: keep the last lines, cap the bytes, and
 * drop a possibly torn first line after truncation.
 */
export function boundedLogExcerpt(
  text: string,
  options: { maxLines: number; maxBytes: number },
): string {
  let excerpt = text.replace(/[\r\n]+$/, "");
  if (!excerpt) {
    return "";
  }

  const lines = excerpt.split("\n");
  if (lines.length > options.maxLines) {
    excerpt = lines.slice(-options.maxLines).join("\n");
  }

  if (Buffer.byteLength(excerpt, "utf8") > options.maxBytes) {
    let bytes = 0;
    const kept: string[] = [];
    for (const line of excerpt.split("\n").reverse()) {
      const size = Buffer.byteLength(line, "utf8") + 1;
      if (bytes + size > options.maxBytes) {
        break;
      }
      kept.unshift(line);
      bytes += size;
    }
    excerpt = kept.join("\n");
  }

  return excerpt;
}

/** Quote a log line so it cannot start with `::`, GitHub's command prefix. */
export function quoteLogLine(line: string): string {
  return `  ${line.replace(/\r$/, "").replace(/^::/, " \\::")}`;
}

/** Escape a value used inside one markdown table cell. */
export function escapeCell(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replace(/\r\n|\r|\n/g, " ")
    .trim();
}

/**
 * Pick a fence longer than any backtick run in the content so a log line cannot
 * close the code block early.
 */
export function markdownFence(content: string): string {
  let longest = 0;
  let current = 0;
  for (const character of content) {
    if (character === "`") {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return "`".repeat(Math.max(longest + 1, 3));
}

/** Escape `%`, CR and LF so values can be written to `GITHUB_OUTPUT` safely. */
export function escapeOutputValue(value: string): string {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}
