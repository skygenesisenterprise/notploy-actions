# Notploy Actions v1 (archived)

This directory contains the **v1 Go implementation** of Notploy Actions. It is
kept for reference and for the published `@v1` line. It is **not maintained**:
new features, fixes and documentation land on the TypeScript v2 implementation
at the repository root.

The v1 action is still usable:

```yaml
- uses: skygenesisenterprise/notploy-actions@v1
  with:
    endpoint: ${{ secrets.NOTPLOY_URL }}
    api-key: ${{ secrets.NOTPLOY_API_KEY }}
    application-id: ${{ secrets.NOTPLOY_APPLICATION_ID }}
```

Published `@v1` tags are never retargeted to v2. The protected `v1` branch
contains this tree at the repository root, as it was released.

## What v1 is

- A Go binary with **zero third-party dependencies**.
- Shipped as a **Docker container action** built from `Dockerfile`.
- Application-only: it deploys through the CI/CD API first and falls back to the
  classic `application.deploy` endpoints when the instance has no CI/CD surface.
- Publishes an optional commit status; there is no GitHub Deployments support.

## Build and test

Run from this directory, with a Go toolchain:

```bash
cd legacy/go-v1

go test ./... -count=1
go vet ./...

go build -trimpath -ldflags "-s -w" -o bin/notploy-action ./cmd/notploy-action
docker build --build-arg VERSION=dev -t notploy-action:dev .
```

The module path is still
`github.com/skygenesisenterprise/notploy-actions`, so the command and internal
imports build unchanged. This tree is deliberately outside the pnpm workspace,
the TypeScript build, Biome and Vitest.

## Why it is archived

v2 replaces the container with a committed Node 24 bundle (`dist/index.cjs`),
adds a provider-neutral core, Compose targets, a `notploy.yml` manifest, GitHub
Deployments and richer outputs. Keeping two implementations in the main tree
made every contract change a two-language change.

See [`docs/migration.md`](../../docs/migration.md) for the v1 → v2 mapping and
[`docs/api-contract.md`](../../docs/api-contract.md) for the API surface both
lines use.

## Policy

- Security fixes may be backported to v1 when they are practical and clearly
  scoped.
- Functional changes, new inputs and dependency updates are not accepted here.
- Open issues about v2 in the main repository, not against this directory.
