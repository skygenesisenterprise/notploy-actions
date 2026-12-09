# Agent Guidelines

Repository: **notploy-actions** — the official CI/CD integration for
[Notploy](https://github.com/skygenesisenterprise/notploy), starting with GitHub
Actions. v2 is a pnpm TypeScript workspace with a provider-neutral core and a
GitHub adapter, shipped as a prebuilt Node 24 JavaScript action.

The v1 Go implementation is archived, unmaintained and outside the workspace, in
[`legacy/go-v1/`](./legacy/go-v1). Do not change it unless a v1 security fix is
explicitly requested.

## Commands

```bash
pnpm install --frozen-lockfile  # install the workspace
pnpm check                      # the CI gate (see Makefile): lint, typecheck, test, action.yml, build freshness, e2e
pnpm lint                       # Biome
pnpm typecheck                  # tsc --noEmit
pnpm test                       # Vitest, deterministic, no network
pnpm validate:action            # offline action.yml contract validation
pnpm build                      # rebuild dist/index.cjs + dist/.sha256
pnpm build:check                # fail when the committed bundle is stale
pnpm test:e2e                   # run the committed bundle against a fake server
```

`make check` is the same gate. Individual tools need no install:

- `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12` — lint workflows.
  v1.7.7 and older do not know `node24` and reject `uses: ./`.
- `pnpm validate:action` — validates `action.yml`. **Do not** use
  `@action-validator/cli@0.6.0`: its schema predates `using: node24` and rejects
  a valid action.

## Code style

- TypeScript, strict mode, ES2023, ESM sources. `tsconfig.json` maps
  `@notploy/*` to the package entry points.
- Biome is law: two-space indent, double quotes, semicolons, trailing commas,
  100 columns.
- Explicit error handling and typed errors from `packages/client/src/errors.ts`;
  do not throw bare strings.
- Comments explain *why*, not *what*. Document exported API only.
- Prefer interfaces over concrete types at package boundaries when it makes a
  test simpler; do not introduce them speculatively.

## Layering rules

- `packages/client` owns endpoint normalization, HTTP, retries, redaction and
  the API shapes. It depends on Node built-ins only and is the **only** package
  that speaks HTTP to Notploy or constructs Notploy URLs.
- `packages/config` turns `INPUT_*` into one validated `Config`, parses
  durations, and resolves `notploy.yml` aliases. It never reads `GITHUB_*`.
- `packages/core` owns the provider-neutral context, logger, result model,
  security helpers and `DeploymentLifecycle`. It never imports an adapter and
  never reads `GITHUB_*`/`INPUT_*`.
- `packages/providers/github` is the only layer reading `GITHUB_*`/`INPUT_*`
  and publishing outputs, summaries, commit statuses and GitHub Deployments.
- The runner triggers; Notploy authorizes and executes. Never add a local queue,
  scheduler or second deployment engine.
- `legacy/go-v1/` is outside the pnpm workspace, the TypeScript build and the
  lint/typecheck/test scope.

## Input/output contract

- `action.yml` is the single source of truth for inputs and outputs. Any change
  there must be mirrored in `packages/config` (inputs), the GitHub adapter
  (outputs), `README.md` and the end-to-end test.
- `pnpm validate:action` enforces the parity mechanically: every input read by
  `packages/config/src/load.ts` must be declared, every declared input must be
  read, and the same goes for `deployment-*` outputs written by
  `packages/providers/github/src/main.ts`.
- Never rename or repurpose an existing input/output without major-version
  consideration: consumers pin `@v2`. `application-id` is a permanent deprecated
  alias for v1 compatibility.
- Do not log `api-key` or `github-token`; mask them first in
  `packages/providers/github/src/main.ts`, and keep the redaction tests passing.

## API reference

- Read [`docs/api-contract.md`](./docs/api-contract.md) before changing client
  behaviour: it documents the endpoints, payloads, retry policy and status
  semantics for both the CI/CD and classic surfaces.
- The fallback rule is strict and lives in
  `packages/client/src/errors.ts` (`isCicdUnavailable`) plus
  `packages/core/src/lifecycle.ts`. Fall back only on CI/CD-unavailable signals
  (specific 401/403 messages, a plain 404), only before a deployment exists, and
  never on 400/409/429/5xx, transport errors or named 404s.
- `deployment-accepted` is not success. Success is `deployment-status: done`;
  `triggered` with `wait: false` means the outcome is unknown.
- Provider reporting is best effort and must never turn a successful deployment
  into a failed job.

## Testing

```bash
pnpm test          # unit suite: packages/**/test/**, tests/**/*.test.ts
pnpm test:e2e      # builds nothing; runs dist/index.cjs against a fake server
```

- New behaviour needs a test: config validation, manifest resolution, fallback
  rules, correlation, settling, timeouts, logs, outputs, summaries, reporting.
- The end-to-end harness (`tests/e2e/run-action.mjs`) builds the real bundle and
  runs it against a fake Notploy server. Extend that server rather than adding
  one-off mocks.
- `pnpm test:e2e` expects a fresh `dist/index.cjs`; run `pnpm build` first when
  the sources changed.

## Documentation

Keep these in sync with behaviour:

- `README.md` — the public entry point, inputs, outputs, API/reporting modes.
- `docs/api-contract.md` — endpoints, payloads, fallbacks, status vocabulary.
- `docs/architecture.md`, `docs/security.md`, `docs/troubleshooting.md`.
- `docs/migration.md` — v1 → v2, including what does **not** change.
- `examples/` — ready-to-copy workflows, linted by `actionlint` in CI.

Any change to `action.yml` must be reflected in `README.md`, `docs/` and the
end-to-end test.

## Repository hygiene

- `dist/index.cjs` and `dist/.sha256` are committed: `pnpm build:check` must
  pass in CI. Never hand-edit them.
- `pnpm-lock.yaml` is committed; CI installs with `--frozen-lockfile`.
- The only runtime dependency is `yaml`, bundled into `dist`. Do not add runtime
  dependencies without discussion.
- No Node files at the repository root beyond the workspace tooling; do not add
  husky hooks, changesets or Storybook.
- Keep `.github/workflows/` passing `actionlint`; keep `action.yml` passing
  `pnpm validate:action`.
- Never paste credentials, tokens or customer data into an issue, test or
  commit.
