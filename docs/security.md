# Security model

Notploy Actions runs untrusted workflow input and talks to two sensitive
services: your Notploy instance and the GitHub API. This document describes what
the action trusts, what it masks, and where the boundaries are.

## Credentials

There are two distinct credentials:

| Input | Used for | Typical permission |
| --- | --- | --- |
| `api-key` | Authenticating to Notploy as `x-api-key` | Scoped Notploy CI/CD token |
| `github-token` | Publishing commit statuses and/or GitHub Deployments | `statuses: write` and/or `deployments: write` |

Rules:

- Never use a GitHub token as the Notploy `api-key`, or the reverse.
- The action never reads `GITHUB_TOKEN` implicitly. It only uses the explicit
  `github-token` input.
- Prefer scoped, revocable, expiring CI tokens per project, environment and
  service. Do not use administrator tokens for routine deployment.
- Keep credentials in the provider's secret store. Never commit them to a
  manifest, workflow or repository file.

## Masking and redaction

`WorkflowLogger.mask()` emits `::add-mask::` for both credentials before any
request is made. Every later log line is therefore redacted by the runner.

In addition:

- `HttpTransport` replaces the Notploy key with `[redacted]` in HTTP error
  bodies before constructing the error.
- The GitHub reporter replaces its token with `[redacted]` in transport and HTTP
  errors.
- `redact()` in `packages/core` also removes URL-encoded and, where long enough,
  base64 forms of a secret from log excerpts.
- Request headers are never logged.
- Outputs never contain credentials.

## Network

- `endpoint` must be `http` or `https`; embedded credentials are rejected.
- Redirects are never followed. A `3xx` from Notploy or GitHub is an explicit
  error, so the credential cannot be forwarded to another origin.
- Every request has a timeout (60 seconds for Notploy, 30 seconds for GitHub).
  Response bodies are capped at 8 MiB, error bodies at 8 KiB.
- HTTPS is expected for remote instances. Local HTTP is intended for
  development only; there is no insecure TLS mode.

A private Notploy Self instance is reachable only through connectivity the
runner already has. A GitHub-hosted runner cannot reach a private LAN endpoint;
use a trusted self-hosted runner or an explicitly configured private path.

## Input handling

- Inputs are data, never shell code. The action never evaluates a workflow input
  as a command.
- `ref` and `revision` are length- and format-checked; `revision` must be a hex
  commit sha.
- `service`, `project` and `environment` are length-checked and resolved through
  the manifest or server; an ambiguous or unknown alias fails closed.
- `config` must point to a regular file inside the checkout. The path is
  resolved and compared against the repository root; traversal is rejected. The
  manifest is capped at 256 KiB, parsed with duplicate-key detection, and
  rejects unknown keys.
- Paths declared inside the manifest are repository-relative and reject `..`,
  absolute paths and NUL bytes.

## Output and log injection

- Log excerpts are bounded (line and byte limits) before being printed or
  written to the summary.
- A log line that starts with `::` is prefixed so it cannot be interpreted as a
  GitHub workflow command.
- Markdown table cells are escaped, and fenced code blocks choose a fence longer
  than any run of backticks in the content.
- Step outputs use the runner's multiline delimiter format and never interpolate
  untrusted values into a delimiter line.

## Provider reporting

- Reporting is best effort: a failed status update logs a warning and never
  changes a successful deployment into a failed job.
- The action owns the GitHub Deployment records it creates; it does not select
  "the latest" record by guesswork.
- With `wait: false`, the action reports the accepted/queued state and never
  publishes success for a deployment it did not observe.
- Publishing requires explicit permissions: `statuses: write` for commit
  statuses, `deployments: write` for GitHub Deployments.

## Fork pull requests and untrusted code

Treat pull requests from forks, untrusted branches and arbitrary workflow code
as hostile:

- Do not expose production Notploy tokens to them.
- Do not rely on `pull_request_target` with a checkout of the fork to obtain
  trust.
- Use environment protection rules and separate credentials for preview
  deployments.
- On self-hosted runners, isolate jobs that run untrusted code.

The action does not try to infer approval from runner metadata. Environment
approval and Notploy authorization remain independent.

## Supply chain

- Runtime code is a committed `dist/index.cjs` built from this repository. The
  runner does not install dependencies at use time.
- `pnpm-lock.yaml` is committed and CI installs with `--frozen-lockfile`.
- `pnpm build:check` fails when the committed bundle does not match a fresh
  build.
- The only runtime dependency, `yaml`, is bundled; dev dependencies are pinned.
- CI validates `action.yml` with the offline `pnpm validate:action` gate and
  workflows with `actionlint`, and runs CodeQL and dependency review.
- Pin third-party actions by commit sha in production workflows.

## Reporting a vulnerability

Do not open a public issue. Follow the private reporting instructions in
[`SECURITY.md`](../SECURITY.md).
