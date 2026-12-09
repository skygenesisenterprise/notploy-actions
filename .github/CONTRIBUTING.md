# Contributing to Notploy Actions

Thank you for contributing to **Notploy Actions**, the official CI/CD
integration for [Notploy](https://github.com/skygenesisenterprise/notploy).
The repository is maintained by
[Sky Genesis Enterprise](https://skygenesisenterprise.com).

## Before you start

- Read [`AGENTS.md`](../AGENTS.md): it documents the layering rules and the
  input/output contract.
- Read [`docs/architecture.md`](../docs/architecture.md) before changing a
  package boundary.
- For a bug in a published action, say which version you used (`@v1` or `@v2`).

## Set up

The repository is a pnpm workspace and needs **Node.js 24** and **pnpm 12**
(pinned by `packageManager`).

```bash
git clone https://github.com/skygenesisenterprise/notploy-actions.git
cd notploy-actions
pnpm install --frozen-lockfile
```

The v1 Go action is archived in `legacy/go-v1/` and is outside the workspace.
Do not modify it unless the change is an explicitly requested v1 security fix.

## Make a change

1. Create a branch: `fix/<topic>`, `feat/<topic>`, `docs/<topic>`.
2. Keep `packages/core` provider-neutral and keep HTTP in `packages/client`.
3. Change `action.yml` only together with `packages/config` (inputs), the
   GitHub adapter (outputs), `README.md` and the end-to-end test.
4. Add a test for new behaviour.

## Run the gate

```bash
pnpm check        # lint, typecheck, unit tests, action.yml, bundle freshness, e2e
```

Individually:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm validate:action
pnpm build:check
pnpm test:e2e
```

If you changed anything under `packages/`, rebuild the committed bundle:

```bash
pnpm build
```

`pnpm build:check` fails when `dist/index.cjs` is stale.

## Submit a pull request

- Pick the matching template (bug fix, feature, improvement, documentation).
- Keep the title in Conventional Commits format (`fix: …`, `feat: …`,
  `docs: …`). There is no changeset or commitlint setup in this repository.
- Explain what changed, why, and how you verified it.
- Link the issue when there is one.

## Reporting issues

Use the [issue templates](./ISSUE_TEMPLATE). Include the action version, the
inputs you used (never the secret values), the step log and the relevant
outputs.

**Never report a security vulnerability in a public issue.** Follow the private
channel in [`SECURITY.md`](../SECURITY.md), and never paste tokens, `api-key`
values or customer data into an issue or pull request.
