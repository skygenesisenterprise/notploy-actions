import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/**
 * Validate the public action contract without a network call.
 *
 * `@action-validator/cli@0.6.0` (the last release, from 2024) predates
 * `using: node24`, so it rejects a valid action. This script enforces the
 * subset of the metadata schema that matters here, plus the contract this
 * repository cares about: action.yml, the inputs read by packages/config and
 * the outputs written by the GitHub adapter must stay in sync.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];
const fail = (message) => problems.push(message);
const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

const allowedTopLevel = new Set([
  "name",
  "description",
  "author",
  "branding",
  "inputs",
  "outputs",
  "runs",
]);
const allowedRunKeys = new Set(["using", "main", "pre", "pre-if", "post", "post-if"]);
const allowedColors = new Set([
  "white",
  "yellow",
  "blue",
  "green",
  "orange",
  "red",
  "purple",
  "gray-dark",
]);

const action = parse(readFileSync(resolve(root, "action.yml"), "utf8"));

if (!isNonEmptyString(action.name)) {
  fail("name must be a non-empty string");
} else if (action.name.length > 35) {
  fail(`name must be at most 35 characters, got ${action.name.length}`);
}
if (!isNonEmptyString(action.description)) {
  fail("description must be a non-empty string");
} else if (action.description.length >= 125) {
  fail(`description must be less than 125 characters, got ${action.description.length}`);
}
for (const key of Object.keys(action)) {
  if (!allowedTopLevel.has(key)) {
    fail(`unknown top-level key \`${key}\``);
  }
}

// Branding is optional, but a malformed one breaks the Marketplace entry.
if (action.branding !== undefined) {
  if (!isNonEmptyString(action.branding?.icon)) {
    fail("branding.icon must be a non-empty string");
  }
  if (!allowedColors.has(action.branding?.color)) {
    fail(`branding.color must be one of: ${[...allowedColors].join(", ")}`);
  }
}

function validateEntries(kind, entries) {
  if (entries === undefined) {
    return;
  }
  if (entries === null || typeof entries !== "object" || Array.isArray(entries)) {
    fail(`${kind} must be a mapping`);
    return;
  }
  if (Object.keys(entries).length === 0) {
    fail(`${kind} must declare at least one entry`);
  }
  for (const [name, entry] of Object.entries(entries)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      fail(`${kind} \`${name}\` must be lower-case kebab-case`);
    }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      fail(`${kind} \`${name}\` must be a mapping`);
      continue;
    }
    if (!isNonEmptyString(entry.description)) {
      fail(`${kind} \`${name}\` needs a description`);
    }
    for (const key of Object.keys(entry)) {
      const allowed =
        kind === "inputs"
          ? new Set(["description", "required", "default", "deprecationMessage"])
          : new Set(["description", "value"]);
      if (!allowed.has(key)) {
        fail(`${kind} \`${name}\` has unknown key \`${key}\``);
      }
    }
    if (entry.required !== undefined && typeof entry.required !== "boolean") {
      fail(`input \`${name}\` required must be a boolean`);
    }
    if (entry.default !== undefined && typeof entry.default !== "string") {
      fail(`input \`${name}\` default must be a string`);
    }
  }
}

validateEntries("inputs", action.inputs);
validateEntries("outputs", action.outputs);

// The runner is Node 24, and the committed bundle is the entire runtime.
const runs = action.runs ?? {};
for (const key of Object.keys(runs)) {
  if (!allowedRunKeys.has(key)) {
    fail(`runs has unknown key \`${key}\` for a JavaScript action`);
  }
}
if (runs.using !== "node24") {
  fail(`runs.using must be \`node24\`, got \`${runs.using}\``);
}
if (runs.main !== "dist/index.cjs") {
  fail(`runs.main must be \`dist/index.cjs\`, got \`${runs.main}\``);
} else if (!existsSync(resolve(root, runs.main))) {
  fail("runs.main points to a missing file; run `pnpm build`");
}

// Inputs read by packages/config must be declared, and vice versa, otherwise a
// documented input is silently ignored or a declared one does nothing.
const loadSource = readFileSync(resolve(root, "packages/config/src/load.ts"), "utf8");
const readInputs = new Set(
  [...loadSource.matchAll(/readInput\(getenv,\s*"([a-z0-9-]+)"\)/g)].map((match) => match[1]),
);
const declaredInputs = new Set(Object.keys(action.inputs ?? {}));
for (const name of readInputs) {
  if (!declaredInputs.has(name)) {
    fail(`packages/config reads \`${name}\`, but action.yml does not declare it`);
  }
}
for (const name of declaredInputs) {
  if (!readInputs.has(name)) {
    fail(`action.yml declares \`${name}\`, but packages/config never reads it`);
  }
}

// Outputs written by the adapter must be declared, and vice versa.
const mainSource = readFileSync(resolve(root, "packages/providers/github/src/main.ts"), "utf8");
const writtenOutputs = new Set(
  [...mainSource.matchAll(/"([a-z0-9-]+)":/g)]
    .map((match) => match[1])
    .filter((name) => name.startsWith("deployment-")),
);
const declaredOutputs = new Set(Object.keys(action.outputs ?? {}));
for (const name of writtenOutputs) {
  if (!declaredOutputs.has(name)) {
    fail(`the GitHub adapter writes \`${name}\`, but action.yml does not declare it`);
  }
}
for (const name of declaredOutputs) {
  if (!writtenOutputs.has(name)) {
    fail(`action.yml declares \`${name}\`, but the GitHub adapter never writes it`);
  }
}

if (problems.length > 0) {
  console.error("action.yml is invalid:");
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

console.log(
  `action.yml is valid: ${declaredInputs.size} inputs, ${declaredOutputs.size} outputs, node24.`,
);
