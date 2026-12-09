import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatOutput, writeOutputs, writeSummary } from "../src/index.js";

describe("formatOutput", () => {
  it("writes a single-line value", () => {
    expect(formatOutput("name", "value")).toBe("name=value\n");
  });

  it("uses a delimiter for multi-line values", () => {
    const text = formatOutput("logs", "line one\nline two");
    const match = text.match(/^logs<<(.+)\n([\s\S]*)\n\1\n$/);
    expect(match?.[2]).toBe("line one\nline two");
  });
});

describe("writeOutputs", () => {
  it("writes sorted keys and is a no-op without GITHUB_OUTPUT", async () => {
    const root = await mkdtemp(join(tmpdir(), "notploy-outputs-"));
    const path = join(root, "outputs");
    await writeOutputs((name) => (name === "GITHUB_OUTPUT" ? path : undefined), {
      b: "2",
      a: "1",
    });
    expect(await readFile(path, "utf8")).toBe("a=1\nb=2\n");

    await expect(writeOutputs(() => undefined, { a: "1" })).resolves.toBeUndefined();
  });
});

describe("writeSummary", () => {
  it("appends markdown to the job summary", async () => {
    const root = await mkdtemp(join(tmpdir(), "notploy-summary-"));
    const path = join(root, "summary.md");
    const getenv = (name: string) => (name === "GITHUB_STEP_SUMMARY" ? path : undefined);
    await writeSummary(getenv, "## first\n");
    await writeSummary(getenv, "## second\n");
    expect(await readFile(path, "utf8")).toBe("## first\n## second\n");
  });

  it("does not create a file without the environment variable", async () => {
    await expect(writeSummary(() => undefined, "## x")).resolves.toBeUndefined();
  });
});
