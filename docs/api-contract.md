# Notploy API contract

This document is the contract `packages/client` implements. It covers the two
surfaces the action supports, the request and response shapes it relies on, the
status vocabulary, and the strict rule that decides when the action may fall
back from the CI/CD API to the classic endpoints.

Anything not documented here is not part of the action's contract. In
particular, the action never calls dashboard tRPC procedures or internal server
routes.

## Base URL and headers

`endpoint` is an instance origin such as `https://notploy.example.com`.
`normalizeEndpoint()` appends `/api` unless the path already ends with it, drops
query strings and fragments, rejects embedded credentials, and accepts only
`http` and `https`. Local development may use `http://localhost:3000`.

Every request sends:

| Header | Value |
| --- | --- |
| `x-api-key` | The `api-key` input. |
| `Accept` | `application/json`. |
| `User-Agent` | `notploy-action/<version>`. |
| `Content-Type` | `application/json` when a body is present. |

Redirects are never followed (`redirect: "manual"`): a 3xx is an explicit
error, so the API key is never forwarded to another origin.

## Retry policy

| Operation | Retried | Attempts |
| --- | --- | --- |
| `cicd.deploy` with an idempotency key | yes | 3 |
| `cicd.deploy` without an idempotency key | no | 1 |
| `cicd.status`, `cicd.logs` | yes | 3 |
| `cicd.cancel` | no | 1 |
| `application.deploy` | no | 1 |
| `deployment.all`, `application.one`, `deployment.readLogs` | yes | 3 |

A retry happens only for transient failures: `408`, `429`, `5xx`, or a transport
error. `Retry-After` is honoured up to 60 seconds; otherwise the delay is an
exponential backoff with jitter, capped at 5 seconds. `4xx` client errors are
never retried. The deployment trigger is retried only when it carries an
idempotency key, so an ambiguous response cannot create a second deployment.

## CI/CD surface

### `POST /api/cicd/deploy`

Queue a deployment, or replay the one recorded for the idempotency key.

```jsonc
{
  "project": "astron-bot",            // optional
  "environment": "production",        // optional
  "service": "guild-production",      // v2 target
  "serviceType": "compose",           // application | compose
  "application": "app_123",           // v1-compatible Application target
  "title": "GitHub Actions: Deploy #42 owner/repo@abcdef1",
  "description": "event push, ref refs/heads/main, by octocat, run 42",
  "source": {
    "provider": "github",
    "repository": "owner/repo",
    "commitSha": "abcdef1234567890",
    "ref": "refs/heads/main",
    "workflow": "Deploy",
    "runId": "42",
    "runUrl": "https://github.com/owner/repo/actions/runs/42",
    "runNumber": 7,
    "actor": "octocat",
    "environment": "production"
  },
  "idempotencyKey": "gha-42-2-guild-production-deploy"
}
```

`service`/`serviceType` and `application` are mutually exclusive in practice:
the lifecycle sends one or the other. The CI/CD API requires a repository and a
valid commit sha in `source`; those are validated locally before the request.

The response must contain a `deploymentId`. A successful response without one is
a `ProtocolError`, never an inferred success.

### `GET /api/cicd/deployments/{deploymentId}`

Return the current state of the exact deployment. The action never infers a
deployment from "the latest one".

### `GET /api/cicd/deployments/{deploymentId}/logs?tail=<n>`

Return the bounded log of the deployment. `tail` is clamped to `1..5000`.

### `POST /api/cicd/deployments/{deploymentId}/cancel`

Cancel the exact deployment. Never retried: a deployment that is already
cancelled answers `400`, which is not a success.

## Classic surface

The classic endpoints are the v1 compatibility path. They are
Application-only; Compose targets require the CI/CD API.

### `POST /api/application.deploy`

```jsonc
{
  "applicationId": "app_123",
  "title": "GitHub Actions: Deploy #42 owner/repo@abcdef1",
  "description": "event push, ref refs/heads/main, by octocat, run 42"
}
```

Never retried: the endpoint has no idempotency contract.

### `GET /api/deployment.all?applicationId=<id>`

Return the deployments of the application. The lifecycle lists the existing ids
before triggering, then correlates the new deployment by title and description.
If several new deployments match, the run is ambiguous: the action warns and
does not guess an id.

### `GET /api/application.one?applicationId=<id>`

Return the application, including its domains. The first enabled HTTPS domain is
used as the public URL, falling back to the first enabled HTTP domain.

### `GET /api/deployment.readLogs?deploymentId=<id>&tail=<n>`

Return the deployment log as a string or as `{ "logs": "…" }`. `tail` is clamped
to `1..10000`.

## Response model

`DeploymentView` is the shape returned by the CI/CD surface:

```ts
interface DeploymentView {
  deploymentId: string;
  status?: string;
  queued?: boolean;
  errorMessage?: string;

  serviceId?: string;
  serviceType?: "application" | "compose";
  serviceName?: string;
  applicationId?: string;
  applicationName?: string;
  projectId?: string;
  projectName?: string;
  environmentId?: string;
  environmentName?: string;

  deploymentUrl?: string;   // dashboard page of the target
  environmentUrl?: string;  // public application URL
  revision?: string;
  correlationId?: string;
  externalId?: string;

  idempotent?: boolean;
  message?: string;
}
```

`status` uses the Notploy vocabulary below. The synthetic `queued: true` flag,
when the reported status is missing or `running`, is folded into `queued`.

## Status vocabulary

| Notploy status | Meaning | Terminal |
| --- | --- | --- |
| `queued` | Accepted and waiting for the engine. | no |
| `running` | Deployment in progress. | no |
| `done` | Success. | yes |
| `error` | Failure. | yes |
| `cancelled` | Cancellation. | yes |
| `triggered` | Action-side status when `wait: false` and no state was observed. | no |
| `unknown` | A status the action does not understand. | no |

A missing status is treated as `running`; it is never treated as success.

## The fallback rule

`api-mode: auto` tries the CI/CD API first. It may fall back to the classic
endpoints **only** when the failure means "this instance or credential has no
CI/CD surface", and only **before** a deployment has been created.

`isCicdUnavailable()` returns true only for:

- `401` or `403` whose message mentions one of the CI/CD credential phrases
  (`not a ci/cd token`, `notploy cicd api token`, `notploy ci/cd api token`,
  `not allowed to`);
- `404` whose message is exactly `Not found` (modulo the `[CODE]` suffix). A
  named miss such as `Deployment not found` or `Project not found` is not a
  fallback signal.

It returns false for every other status, including `400`, `409`, `429`, `5xx`,
redirects, transport errors and timeouts. The lifecycle also refuses to fall
back once `outcome.result` exists, so a failure after the deployment was created
always reaches the user.
