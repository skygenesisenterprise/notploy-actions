# Migrating from v1

v1 is the Go container action (`@v1`). v2 is the TypeScript workspace and
prebuilt Node 24 bundle (`@v2`). v1 remains available: the source is archived in
[`legacy/go-v1/`](../legacy/go-v1), the protected `v1` branch still builds it, and
published `@v1` tags are never retargeted.

Most workflows can move to `@v2` by changing the version and replacing
`application-id` with `service` (or by keeping `application-id`, which v2 still
accepts as a deprecated alias).

## At a glance

| Topic | v1 | v2 |
| --- | --- | --- |
| Runtime | Go binary in a Docker image | Node 24 JavaScript bundle |
| Entry point | `Dockerfile` | `dist/index.cjs` via `action.yml` |
| Target | `application-id` (required) | `service` + `service-type`, or `application-id` (deprecated) |
| Compose | not supported | `service-type: compose` + `environment` channel |
| Configuration | inputs only | inputs plus a versioned `notploy.yml` manifest |
| Idempotency key | `gha-<run id>-<run attempt>` | `gha-<run id>-<run attempt>-<target>-deploy` |
| Reporting | commit status (optional) | commit status and/or GitHub Deployments, explicit `reporting-mode` |
| Outputs | 7 | 18, including target ids, mode, acceptance and correlation ids |
| API fallback | CI/CD → legacy, before deployment | same rule, stricter implementation, documented |

## 1. Update the reference

```diff
- uses: skygenesisenterprise/notploy-actions@v1
+ uses: skygenesisenterprise/notploy-actions@v2
```

For production, pin an immutable commit sha and let a review process move it.
The floating `v2` tag is published only after the release gates pass.

## 2. Choose the target input

If you deploy an Application, the smallest change is to keep the v1 input:

```yaml
with:
  endpoint: ${{ secrets.NOTPLOY_URL }}
  api-key: ${{ secrets.NOTPLOY_API_KEY }}
  application-id: ${{ secrets.NOTPLOY_APPLICATION_ID }}
```

`application-id` is a deprecated alias for an Application target. It accepts an
id, an `appName`, or the name shown in the dashboard, exactly like v1. It is
mutually exclusive with `service`, and it cannot target Compose.

The recommended form names the target explicitly:

```yaml
with:
  endpoint: ${{ secrets.NOTPLOY_URL }}
  api-key: ${{ secrets.NOTPLOY_API_KEY }}
  service: ${{ secrets.NOTPLOY_SERVICE }}
  service-type: application
```

`service-type` is required when `service` is a stable id that no manifest
declares; it is rejected when it conflicts with the manifest.

## 3. Optional: adopt `notploy.yml`

A manifest lets one repository map several services and channels to Notploy
targets without duplicating ids in every workflow:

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

Then:

```yaml
with:
  config: notploy.yml
  service: guild
  environment: prod
```

The manifest is validated strictly: unknown keys, duplicate keys, conflicting
types, unsafe paths and ambiguous channels are errors. It cannot create remote
environments or override server-side authorization.

## 4. Review outputs

v1 outputs remain, with the same names:

`deployment-id`, `deployment-status`, `deployment-url`,
`deployment-details-url`, `deployment-logs-url`, `deployment-environment`,
`deployment-idempotent`.

v2 adds:

`deployment-accepted`, `deployment-mode`, `deployment-service`,
`deployment-service-id`, `deployment-service-type`, `deployment-project`,
`deployment-project-id`, `deployment-environment-id`, `deployment-revision`,
`deployment-correlation-id`, `deployment-external-id`.

If a later step tested `deployment-idempotent == 'true'`, it should also handle
the empty value the classic endpoints return. If a later step treated any
`deployment-id` as success, check `deployment-status` instead:
`deployment-accepted: true` only means Notploy accepted the request.

## 5. Review reporting

v1 published an optional commit status when `github-token` was set. v2 keeps
that default under `reporting-mode: auto`, and adds:

| Mode | Permissions |
| --- | --- |
| `auto` (default) | `statuses: write` when `github-token` is set |
| `commit-status` | `statuses: write` |
| `deployments` | `deployments: write` |
| `both` | `statuses: write` and `deployments: write` |
| `none` | none |

Reporting is best effort and never turns a successful deployment into a failed
job.

## 6. Behaviour differences to know

- **Idempotency key.** It now includes the target and operation. Two targets
  deployed by the same run get distinct keys; a retry of the same attempt still
  replays the original deployment.
- **Fallback is stricter and documented.** A named 404 such as
  `Deployment not found` no longer triggers a fallback; only a plain
  `Not found` does. See [`api-contract.md`](./api-contract.md#the-fallback-rule).
- **`wait: false`.** The status is `triggered` and `deployment-accepted` is
  `true`; this is not a success signal.
- **Durations.** The parser accepts `ms`, `s`, `m`, `h` and `d`, including
  compound values such as `1h30m`. Units are required.
- **Bounds.** `timeout` ≤ 24h, `poll-interval` between 1s and 5m, `log-tail`
  between 0 and 5000, `title` ≤ 200, `description` ≤ 2000.

## 7. Keep v1 if you cannot move yet

Nothing forces the migration. If you depend on the container runtime or on a
behaviour that v2 does not provide, stay on `@v1`:

```yaml
uses: skygenesisenterprise/notploy-actions@v1
```

The archived source is in `legacy/go-v1/`; the v1 line is not deleted and its
published tags are not modified. File new v1 fixes against that line only if
they are security relevant; new features land on v2.

## Rollback

Revert the `uses:` line to the previous `@v1` (or previous pinned sha) and, if
you moved secrets, restore the previous names. Because v1 and v2 use the same
envelope (`endpoint`, `api-key`, `application-id`), rolling back is a workflow
change, not a data migration.
