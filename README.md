<div align="center">

<h1>Notploy Actions</h1>

<p><strong>The official CI/CD integration for Notploy, starting with GitHub Actions.</strong></p>

<p>Deploy Application and Docker Compose targets from your pipeline, follow the exact Notploy deployment, and report the outcome back to the run — outputs, job summary, logs, commit status and GitHub Deployments.</p>

<p>
  <a href="https://notploy.com">Website</a> ·
  <a href="https://docs.notploy.com">Documentation</a> ·
  <a href="https://templates.notploy.com">Templates</a> ·
  <a href="https://status.notploy.com">Status</a> ·
  <a href="https://discord.gg/GUkDugVh34">Discord</a> ·
  <a href="https://github.com/skygenesisenterprise/notploy-actions/issues">Issues</a>
</p>

<p>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-4c9aff"></a>
  <a href="https://nodejs.org"><img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white"></a>
  <a href="https://pnpm.io"><img alt="pnpm 12" src="https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white"></a>
  <a href="https://www.typescriptlang.org"><img alt="TypeScript 5.9" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white"></a>
  <a href="./action.yml"><img alt="GitHub Actions: node24" src="https://img.shields.io/badge/GitHub%20Actions-node24-2088FF?logo=githubactions&logoColor=white"></a>
  <a href="https://github.com/skygenesisenterprise/notploy-actions/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/skygenesisenterprise/notploy-actions/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://discord.gg/GUkDugVh34"><img alt="Discord" src="https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white"></a>
</p>

</div>

---

Notploy Actions is the official CI/CD interoperability layer for
[Notploy](https://github.com/skygenesisenterprise/notploy). It keeps one
canonical repository and one familiar entry point:

```yaml
uses: skygenesisenterprise/notploy-actions@v2
```

The repository is a pnpm TypeScript workspace built around a provider-neutral
deployment core and a first-class GitHub adapter. Application and Compose
targets share the same lifecycle: resolve the target, submit one idempotent
deployment, observe the exact deployment the server returned, settle on a
terminal state, then publish the result where the pipeline can see it.

It ships as a prebuilt JavaScript action executed by the runner's Node 24
runtime. There is no install, no build step and no Docker requirement at use
time; the committed `dist/index.cjs` bundle is the whole runtime.

**Perfect for:** teams that already run Notploy and want continuous deployment
from GitHub, platform teams deploying several services from one repository, and
anyone who wants a failed deployment to fail the workflow — with the logs to
prove why.

## ✨ Highlights

- **One core, one contract.** The deployment lifecycle lives in
  `packages/core` and talks to Notploy through `packages/client`; the GitHub
  adapter only reads runner inputs and publishes results. Adding another CI
  provider does not reimplement deployment logic.
- **GitHub first, provider ready.** The root action is a complete GitHub
  integration — normalized context, outputs, summary, commit statuses and
  GitHub Deployments — while the core stays free of `GITHUB_*` assumptions.
- **Application and Compose targets.** Deploy an Application by id or alias, or
  a Compose service through an explicitly selected channel. Ambiguous or
  unauthorized targets fail closed instead of guessing.
- **Exactly one deployment per attempt.** The CI/CD API receives a stable
  idempotency key derived from the run, attempt, target and operation: a
  retried request replays the original deployment instead of queueing a second
  one.
- **Shared repository environments.** One `prod`, `canary` or `dev` GitHub
  environment can route to independent Notploy targets across projects, using a
  versioned `notploy.yml` manifest and per-target credentials.
- **Works with every instance.** `api-mode: auto` prefers the modern CI/CD API
  and falls back to the classic Application endpoints only when the instance or
  the credential predates them — never on a real deployment error.
- **The outcome, where you look.** Step outputs, a structured job summary, the
  bounded and redacted tail of a failed deployment, a commit status on the
  checked-out revision, and an optional native GitHub Deployment record.
- **Bounded and auditable.** Credentials are masked immediately, diagnostics
  are redacted, responses and log excerpts are size-limited, and the bundle is
  reproducible from a clean checkout.

## 📦 What's inside

| Part | What it does | Where |
| --- | --- | --- |
| **Shared client** | Versioned REST client, endpoint normalization, error model, retries, backoff, redaction | [`packages/client`](packages/client) |
| **Configuration** | Typed inputs, duration parsing, `notploy.yml` schema, alias and channel resolution | [`packages/config`](packages/config) |
| **Deployment core** | Provider-neutral context, lifecycle, result model, security helpers | [`packages/core`](packages/core) |
| **GitHub adapter** | Run context, workflow logger, outputs, summary, commit statuses, GitHub Deployments | [`packages/providers/github`](packages/providers/github) |
| **Action entry point** | Root `action.yml`, Node 24 runtime, committed CJS bundle | [`action.yml`](action.yml), [`dist/index.cjs`](dist/index.cjs) |
| **End-to-end harness** | Fake Notploy server exercising the real bundle | [`tests/e2e`](tests/e2e) |
| **Archived v1** | The previous Go implementation, kept buildable and unmaintained | [`legacy/go-v1`](legacy/go-v1) |

## 🧱 Architecture

```mermaid
flowchart TD
  GHA["GitHub Actions workflow"] --> ADAPTER["packages/providers/github"]
  ADAPTER --> CONFIG["packages/config"]
  ADAPTER --> CORE["packages/core"]
  ADAPTER --> CLIENT["packages/client"]
  CORE --> CLIENT
  CLIENT --> API["Notploy public CI/CD API"]
  API --> ENGINE["Notploy authorization, queue and deployment engine"]
  ENGINE --> TARGET["Application or Compose target"]
  ADAPTER --> GH["Commit statuses and GitHub Deployments"]
  MANIFEST["notploy.yml"] --> CONFIG
```

| Layer | Location | Owns | Depends on |
| --- | --- | --- | --- |
| **Entry point** | `action.yml`, `dist/index.cjs` | Runtime contract, inputs, outputs, bundle | GitHub adapter |
| **Provider adapter** | `packages/providers/github` | Runner context, inputs → config, outputs, summary, status publication | Core, config, client |
| **Deployment core** | `packages/core` | Lifecycle, fallback rule, settling, diagnostics | Client |
| **Configuration** | `packages/config` | Input validation, durations, manifest resolution | Client |
| **Contract client** | `packages/client` | HTTP transport, retries, errors, API shapes | Nothing but Node built-ins |
| **Compatibility line** | `legacy/go-v1` | The frozen v1 Go action | Its own standard-library module |

### Dependency rules

1. `packages/core` never imports a provider implementation and never reads
   `GITHUB_*` or `INPUT_*`.
2. Everything that touches `GITHUB_*`/`INPUT_*` lives in
   `packages/providers/github`.
3. `packages/client` is the only layer that speaks HTTP to Notploy; adapters do
   not duplicate endpoint logic.
4. The manifest maps aliases and channels but can never grant access or
   override server-side policy.
5. The runner triggers deployments; Notploy authorizes and executes them. There
   is no second orchestration engine here.
6. `legacy/go-v1/` is deliberately outside the pnpm workspace and the build.

## 🧰 Technology

| Area | Stack |
| --- | --- |
| Language | TypeScript 5.9, strict mode, ES2023 |
| Runtime | Node.js 24 (`using: node24`) |
| Workspace | pnpm 12, one root lockfile |
| Bundling | esbuild, CommonJS output at `dist/index.cjs` |
| Quality | Biome, Vitest, `tsc --noEmit`, a build freshness gate, an end-to-end harness |
| Runtime dependency | `yaml` only, bundled into `dist` |
| CI | GitHub Actions, `actionlint`, an offline `action.yml` contract gate, CodeQL, dependency review |

## ⚡ Quick start

### Prerequisites

Using the action needs nothing beyond a supported GitHub runner: the bundle runs
on the built-in Node 24 runtime. Working on the repository needs **Node.js 24**
and **pnpm 12** (the `packageManager` field pins the exact pnpm version).

### Add the action

Store the instance URL, a scoped Notploy CI/CD token and the target service as
repository or environment secrets, then call the action:

```yaml
name: Deploy

on:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6

      - name: Deploy to Notploy
        uses: skygenesisenterprise/notploy-actions@v2
        with:
          endpoint: ${{ secrets.NOTPLOY_URL }}
          api-key: ${{ secrets.NOTPLOY_API_KEY }}
          service: ${{ secrets.NOTPLOY_SERVICE }}
```

`service` is an alias declared in a `notploy.yml` manifest, an alias authorized
by the Notploy panel, or a stable target id. When it is a bare id rather than a
declared alias, also set `service-type: application` or `service-type: compose`.
`wait` defaults to `true`, so the step fails when the deployment fails.

The v1 input remains accepted as a deprecated alias:

```yaml
with:
  application-id: ${{ secrets.NOTPLOY_APPLICATION_ID }}
```

`service` and `application-id` are mutually exclusive, and `application-id` can
only target an Application.

### Deploy several targets from one repository

```yaml
name: Deploy selected services

on:
  workflow_dispatch:
    inputs:
      environment:
        type: choice
        required: true
        options: [dev, canary, prod]

permissions:
  contents: read
  deployments: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: ${{ inputs.environment }}
    strategy:
      fail-fast: false
      matrix:
        include:
          - service: guild
            project: astron-bot
            token: NOTPLOY_GUILD_TOKEN
          - service: protect
            project: astron-security
            token: NOTPLOY_PROTECT_TOKEN
    concurrency:
      group: notploy-${{ matrix.project }}-${{ matrix.service }}-${{ inputs.environment }}
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v6

      - name: Deploy ${{ matrix.service }}
        uses: skygenesisenterprise/notploy-actions@v2
        with:
          endpoint: ${{ vars.NOTPLOY_ENDPOINT }}
          api-key: ${{ secrets[matrix.token] }}
          project: ${{ matrix.project }}
          service: ${{ matrix.service }}
          service-type: compose
          environment: ${{ inputs.environment }}
          wait: true
          github-token: ${{ github.token }}
          reporting-mode: deployments
```

Each target keeps its own Notploy identity, deployment history, logs and
idempotency. A checkout is only required when the workflow needs local files.

## ⚙️ Configuration

### API modes

| `api-mode` | Behaviour |
| --- | --- |
| `auto` (default) | Prefer the CI/CD API. Fall back to the classic endpoints **only** when the instance or credential has no CI/CD surface (401/403 CI/CD-token messages, or a plain 404 route miss), and always **before** a deployment exists. |
| `cicd` | Require the CI/CD API. No fallback: an older instance fails with an actionable hint instead of silently degrading. |
| `legacy` | Only the classic endpoints (`application.deploy` + `deployment.all`). Also forced by `metadata: false`. |

Fallback never happens on validation errors (400), conflicts (409), rate limits
(429), server errors (5xx), ambiguous transport failures, or after a deployment
was created. `metadata: false` forces `legacy` because the CI/CD API requires the
run context; `api-mode: cicd` with `metadata: false` is rejected.

### Target resolution

Precedence is: **explicit inputs > manifest > documented defaults**. Server-side
authorization always wins over anything declared in the repository.

- `service` + `service-type` — a stable target id with an explicit type.
- `service` + a `notploy.yml` alias — the manifest supplies the type, project
  and channel target.
- `application-id` — the v1-compatible Application target.

A compose target with channels requires `environment`; several channels without
a selector is an error, never an implicit choice.

### `notploy.yml` manifest

Pass the file with `config: notploy.yml`. The versioned schema is validated
strictly: unknown keys, duplicate keys, traversal in paths and conflicting types
are rejected.

```yaml
version: 2

environments:
  prod:
    providerEnvironment: production
  canary:
    providerEnvironment: canary

services:
  guild:
    type: compose
    project: astron-bot
    path: ./bot/guild/docker-compose.yml
    targets:
      prod: guild-production
      canary: guild-canary

  manager:
    type: application
    project: astron-platform
    targets:
      prod: app_manager

deployment:
  wait: true
  timeout: 30m
```

`providerEnvironment` maps the shared GitHub environment to the runner's
environment name; the target ids stay Notploy-side references. The manifest
cannot create environments, grant permissions or alter protection rules.

### Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `endpoint` | yes | — | Base URL of the Notploy instance, e.g. `https://notploy.example.com`. Do **not** append `/api`. |
| `api-key` | yes | — | Scoped Notploy credential, sent as `x-api-key`. Always a secret. |
| `service` | one of | — | Manifest alias, panel-authorized alias or stable target id. Mutually exclusive with `application-id`. |
| `service-type` | no | — | `application` or `compose`. Required for a stable id that no manifest declares; rejected when it conflicts with the manifest. |
| `project` | no | manifest | Project id or name scoping the CI/CD request. Ignored by the classic endpoints. |
| `environment` | no | manifest | Channel or native environment selector, e.g. `production`, `staging`. Selects a compose channel. |
| `application-id` | one of | — | Deprecated v1 alias for an Application target. Mutually exclusive with `service`. |
| `ref` | no | `GITHUB_REF` | Ref recorded with the deployment (max 300 chars). |
| `revision` | no | `GITHUB_SHA` | Immutable commit revision, 7–64 hex chars. |
| `config` | no | — | Repository-relative path to a versioned `notploy.yml` manifest. |
| `title` | no | workflow + run + commit | Deployment title (max 200 chars). |
| `description` | no | event, ref, actor, run | Deployment description (max 2000 chars). |
| `metadata` | no | `true` | Send the CI run context to Notploy. `false` forces `api-mode: legacy`. |
| `api-mode` | no | `auto` | `auto` (CI/CD first, strict fallback), `cicd` (no fallback) or `legacy` (classic endpoints only). |
| `idempotency-key` | no | `gha-<run>-<attempt>-<target>-deploy` | Makes one attempt equal one deployment of one target. No effect on the classic endpoints. |
| `wait` | no | `true` | Wait for a final state. `false` returns once accepted with status `triggered`. |
| `timeout` | no | `30m` | Maximum wait, e.g. `90s`, `30m`, `1h`, `1h30m`. Maximum `24h`. |
| `poll-interval` | no | `5s` | Delay between status lookups. Minimum `1s`, maximum `5m`. |
| `cancel-on-timeout` | no | `false` | Cancel the deployment in Notploy when the wait gives up or the job is cancelled. |
| `log-tail` | no | `100` | Log lines read from a failed or cancelled deployment. `0` disables it; maximum `5000`. |
| `github-token` | no | — | Token used to publish commit statuses and/or GitHub Deployments. Never the `api-key`. |
| `github-status-context` | no | `notploy/<service>` | Commit status context (max 100 chars); set it when several jobs deploy different targets. |
| `reporting-mode` | no | `auto` | `auto`, `commit-status`, `deployments`, `both` or `none`. |

Duration inputs accept `ms`, `s`, `m`, `h` and `d`, including compound values
such as `1h30m`. Units are required.

### Outputs

| Output | Description |
| --- | --- |
| `deployment-id` | Notploy deployment identifier. Empty when the classic endpoints could not identify it, or when it was only triggered. |
| `deployment-status` | `queued`, `running`, `done`, `error`, `cancelled`, or `triggered` when `wait: false`. |
| `deployment-url` | Public URL of the deployed application, when one is served. |
| `deployment-details-url` | Link to the target's page in the Notploy dashboard. |
| `deployment-logs-url` | Authenticated API endpoint returning this deployment's log. |
| `deployment-environment` | Environment name reported by Notploy, or the configured input. |
| `deployment-idempotent` | `true` when the CI/CD API replayed an existing deployment, `false` when it created one, empty on the classic endpoints. |
| `deployment-accepted` | `true` when Notploy accepted the deployment. Never treat it as success on its own. |
| `deployment-mode` | API surface that answered: `cicd` or `legacy`. |
| `deployment-service` | Service or application name reported by Notploy, or the configured alias. |
| `deployment-service-id` | Stable service id reported by the CI/CD API, when known. |
| `deployment-service-type` | `application` or `compose`, when reported. |
| `deployment-project` | Project name reported by Notploy, or the configured project. |
| `deployment-project-id` | Stable project id, when known. |
| `deployment-environment-id` | Stable environment id, when known. |
| `deployment-revision` | Immutable revision Notploy actually deployed, when reported. |
| `deployment-correlation-id` | Correlation id reported by Notploy, when known. |
| `deployment-external-id` | External deployment id reported by Notploy, when known. |

Outputs are written even when the step fails, so later steps can still link to
the deployment that failed.

### Reporting modes

| `reporting-mode` | Behaviour |
| --- | --- |
| `auto` (default) | Publish a commit status when `github-token` is usable; otherwise publish nothing. |
| `commit-status` | Publish a commit status on the checked-out revision. Needs `statuses: write`. |
| `deployments` | Create a GitHub Deployment and publish its statuses. Needs `deployments: write`. |
| `both` | Publish both a commit status and a GitHub Deployment. |
| `none` | Disable provider reporting. |

Reporting is best effort: a failed status update logs a warning and never turns
a successful deployment into a failed job. The action owns the records it
creates and publishes `queued`, `in_progress` and terminal states from the
observed Notploy status. With `wait: false`, it reports the accepted state and
never invents a success.

### Behaviour on failure

| Situation | Step result |
| --- | --- |
| Deployment reaches `done` | success |
| Deployment reaches `error` | **failure**, with the id, status, error message and the last `log-tail` lines |
| Deployment reaches `cancelled` | success with a warning (a cancellation is not a CI failure) |
| `timeout` reached while unfinished | **failure**, after reporting the last observed status |
| Job cancelled (SIGINT/SIGTERM) | cancelled; the deployment is also cancelled when `cancel-on-timeout: true` |
| Invalid input, unknown target, forbidden or missing route (400/403/404) | **failure**, with an actionable hint about what to check |
| Missing CI/CD surface in `auto` mode | one logged fallback to the classic endpoints, before any deployment |
| Temporary network, 429 or 5xx | retried with backoff and `Retry-After`, then the step fails |

### Status vocabulary

| Status | Meaning |
| --- | --- |
| `queued` | Accepted and waiting for the deployment engine. |
| `running` | The deployment is in progress. |
| `done` | Terminal success. |
| `error` | Terminal failure; the log tail is collected when possible. |
| `cancelled` | Terminal cancellation. |
| `triggered` | The request was accepted with `wait: false`; the final state is unknown. |

## 📚 Examples

Ready-to-copy workflows live in [`examples/`](examples) and are linted by
`actionlint` in CI:

| File | Shows |
| --- | --- |
| [`examples/basic.yml`](examples/basic.yml) | Deploy an Application on push to `main`. |
| [`examples/compose.yml`](examples/compose.yml) | Deploy a Compose service through a manifest channel. |
| [`examples/matrix-monorepo.yml`](examples/matrix-monorepo.yml) | Several independent targets sharing one GitHub environment. |
| [`examples/manual-dispatch.yml`](examples/manual-dispatch.yml) | `workflow_dispatch` with a choice of environments. |
| [`examples/docker-build.yml`](examples/docker-build.yml) | Build and push an image, then deploy the exact revision. |
| [`examples/no-wait.yml`](examples/no-wait.yml) | Fire and forget, with `deployment-accepted` handled explicitly. |
| [`examples/github-deployments.yml`](examples/github-deployments.yml) | Publish a native GitHub Deployment record. |
| [`examples/v1-compatibility.yml`](examples/v1-compatibility.yml) | Use the deprecated `application-id` input during migration. |

## 🛠️ Development

```bash
git clone https://github.com/skygenesisenterprise/notploy-actions.git
cd notploy-actions
pnpm install --frozen-lockfile
```

| Command | What it runs |
| --- | --- |
| `pnpm check` | The full gate: lint, typecheck, unit tests, `action.yml`, bundle freshness, end-to-end |
| `pnpm lint` / `pnpm lint:fix` | Biome checks / safe fixes |
| `pnpm typecheck` | `tsc -p tsconfig.json --noEmit` |
| `pnpm test` | Vitest unit suite, deterministic, no network |
| `pnpm validate:action` | Offline `action.yml` validation and input/output parity check |
| `pnpm test:e2e` | Runs the real `dist/index.cjs` against a fake Notploy server |
| `pnpm build` | Rebuild `dist/index.cjs` and `dist/.sha256` with esbuild |
| `pnpm build:check` | Fail when the committed bundle is stale |

### Running the bundle outside a runner

Inputs map one-to-one onto environment variables (`endpoint` →
`INPUT_ENDPOINT`; hyphens and underscores are both accepted:
`INPUT_API-KEY` / `INPUT_API_KEY`):

```bash
INPUT_ENDPOINT=https://notploy.example.com \
INPUT_API-KEY=npct_xxx \
INPUT_SERVICE=my-app \
INPUT_SERVICE-TYPE=application \
node dist/index.cjs
```

`GITHUB_OUTPUT`, `GITHUB_STEP_SUMMARY` and the `GITHUB_*` context are optional
outside a runner; without them the action still deploys and simply skips the
files.

### Tests

The unit suite covers endpoint normalization, retries and `Retry-After`, error
classification and hints, redaction, configuration and manifest validation,
the strict CI/CD → legacy fallback, correlation, settling, timeouts, logs,
outputs, summaries and status publication. The end-to-end harness builds
nothing: it runs the committed bundle against a fake server and asserts the
observable contract — exit code, outputs, summary, masked credentials and the
requests the server received.

```bash
pnpm test
pnpm test:e2e
```

### Repository map

```text
notploy-actions/
├── action.yml                    # Single source of truth for inputs and outputs
├── dist/index.cjs                # Committed, reproducible Node 24 bundle
├── packages/
│   ├── client/                   # HTTP transport, API shapes, errors, retries
│   ├── config/                   # Inputs, durations, notploy.yml resolution
│   ├── core/                     # Provider-neutral lifecycle and security
│   └── providers/github/         # Context, outputs, summary, status publication
├── tests/e2e/                    # Fake Notploy server against the real bundle
├── examples/                     # Linted, ready-to-copy workflows
├── docs/                         # API contract, architecture, migration, security
├── scripts/build.mjs             # esbuild bundle and freshness gate
├── scripts/validate-action.mjs   # offline action.yml contract and parity gate
└── legacy/go-v1/                 # Archived v1 action, unmaintained
```

## 🚀 Release

Releases are tag driven. A `v2.x.y` tag must point at a commit whose
`dist/index.cjs` is fresh (`pnpm build:check`), whose `action.yml` passes the
offline contract gate (`pnpm validate:action`) and whose workflows pass
`actionlint`. The floating `v2` tag moves only after those gates pass.

**The v1 line is preserved.** The Go implementation lives in
[`legacy/go-v1/`](legacy/go-v1) and the protected `v1` branch still builds it.
Published `@v1` tags are never retargeted to the TypeScript implementation.

## 📚 Documentation and support

| Resource | Link |
| --- | --- |
| Product documentation | [docs.notploy.com](https://docs.notploy.com) |
| Website | [notploy.com](https://notploy.com) |
| Hosted platform | [app.notploy.com](https://app.notploy.com) |
| API contract used by the action | [`docs/api-contract.md`](docs/api-contract.md) |
| Architecture | [`docs/architecture.md`](docs/architecture.md) |
| Migration from v1 | [`docs/migration.md`](docs/migration.md) |
| Security model | [`docs/security.md`](docs/security.md) |
| Troubleshooting | [`docs/troubleshooting.md`](docs/troubleshooting.md) |
| Notploy platform | [github.com/skygenesisenterprise/notploy](https://github.com/skygenesisenterprise/notploy) |
| Community | [Discord](https://discord.gg/GUkDugVh34) |
| Bugs and requests | [GitHub Issues](https://github.com/skygenesisenterprise/notploy-actions/issues) |
| Commercial support | [Sky Genesis Enterprise](https://skygenesisenterprise.com) |

### Common questions

| Question | Answer |
| --- | --- |
| Is the action free? | Yes. It is open source under the MIT License, like the Notploy platform. |
| Which Notploy API does it use? | The CI/CD API by default. The classic Application endpoints remain available through `api-mode: legacy` and the strict automatic fallback. |
| Do I need Docker or Go? | No. The action is a prebuilt Node 24 JavaScript bundle; the runner needs neither Docker nor Go. |
| Does it use `GITHUB_TOKEN`? | Only when you pass it as `github-token`. It is never read implicitly, and it is used only for provider reporting. |
| Can I still use `application-id`? | Yes, as a deprecated alias for Application targets. New workflows should use `service` + `service-type`. |
| Can I keep using `@v1`? | Yes. The v1 line is preserved in `legacy/go-v1` and on the `v1` branch; `@v1` references are never retargeted. |
| How do I get help? | Ask on [Discord](https://discord.gg/GUkDugVh34), open a [GitHub issue](https://github.com/skygenesisenterprise/notploy-actions/issues), or read [`docs/troubleshooting.md`](docs/troubleshooting.md). Never report a vulnerability publicly. |

### Common checks

| Symptom | First place to look |
| --- | --- |
| `Invalid configuration: missing required input(s)` | Set `endpoint`, `api-key` and one of `service` / `application-id`. |
| `service-type is required` | Pass a manifest alias, or add `service-type: application` / `compose`. |
| `does not declare the service alias` | The `config` manifest does not contain that alias; check `service` or the file path. |
| `no target for environment` | The selected channel is not declared for this service in the manifest. |
| `HTTP 401/403` | The `api-key` is not a CI/CD token or lacks the target's scope. |
| Fallback happened unexpectedly | Check `docs/api-contract.md`; only CI/CD-unavailable signals fall back, and only before a deployment exists. |
| Commit status missing | `reporting-mode` is `none`, or the job lacks `statuses: write`. |
| GitHub Deployment missing | The mode is not `deployments`/`both`, or the job lacks `deployments: write`. |
| `dist/index.cjs is stale` | Run `pnpm build` and commit the regenerated bundle. |

## 🤝 Contributing

Contributions are welcome. Read the [Code of Conduct](CODE_OF_CONDUCT.md) and the
[contribution guide](.github/CONTRIBUTING.md), keep pull request titles in
Conventional Commits format, and run the full gate before opening a pull
request.

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm validate:action
pnpm build:check
pnpm test:e2e
```

Any change to `action.yml` must be mirrored in `packages/config`, `README.md`
and the end-to-end test. Never paste credentials, tokens or customer data into
an issue or pull request.

## 🔒 Security

Do not report vulnerabilities in public issues. Follow the private reporting
instructions in [`SECURITY.md`](SECURITY.md).

The action masks `api-key` and `github-token` immediately, never writes them to
outputs, and redacts them from errors, logs and request diagnostics. It never
forwards the Notploy credential through a redirect and treats workflow inputs
as untrusted data. See [`docs/security.md`](docs/security.md) for the full
model.

## 📄 License

The repository is licensed under the [MIT License](LICENSE).

---

<div align="center">

Maintained by [Sky Genesis Enterprise](https://skygenesisenterprise.com).

</div>
