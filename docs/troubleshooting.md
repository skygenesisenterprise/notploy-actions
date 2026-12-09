# Troubleshooting

Every configuration error names the input to fix, and every HTTP error carries a
hint where one is known. Start with the step log; the summary repeats the
useful parts on failure.

## Configuration

| Message | Cause | Fix |
| --- | --- | --- |
| `missing required input(s): api-key` | `api-key` is empty. | Pass the secret; do not inline it. |
| `missing required input(s): service (or application-id)` | Neither target input is set. | Set `service` (recommended) or `application-id`. |
| `inputs service and application-id are mutually exclusive` | Both targets were set. | Keep one. `application-id` is the deprecated v1 alias. |
| `input service-type is required when service is a stable target id` | No manifest declares the alias, and no type was given. | Add `service-type: application` or `compose`, or use a declared alias. |
| `service-type: compose conflicts with it` | The manifest says `application`. | Remove the explicit type or correct the manifest. |
| `service ... does not declare the service alias` | The alias is absent from the manifest. | Check the spelling and the `config` path. |
| `set environment to one of: ...` | A Compose target has channels and no selector. | Add `environment: prod` (or another listed channel). |
| `has no target for environment` | The channel is not declared for that service. | Use a declared channel or extend the manifest. |
| `must point to a file inside the repository` | `config` escapes the checkout. | Use a repository-relative path. |
| `points to a missing file` | The manifest does not exist at that path. | Check the path and that `actions/checkout` ran first. |
| `has unknown key(s)` | The manifest uses an unsupported key. | Use only `version`, `environments`, `services`, `deployment`. |
| `must declare version: 2` | Wrong schema version. | Set `version: 2`. |
| `must be at most 24h` / `at least 1s` / `at most 5m` | A duration is out of bounds. | Adjust `timeout` or `poll-interval`. |
| `must be a positive duration` | A duration is missing a unit or is zero. | Use `30m`, `90s`, `1h30m`, … |
| `input revision must be a commit sha` | The revision is a branch or tag. | Pass a 7–64 hex sha, or omit it to use `GITHUB_SHA`. |
| `input api-mode: cicd requires the CI run metadata` | `metadata: false` conflicts with `cicd`. | Keep `metadata: true` or use `legacy`. |

## Authentication and authorization

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `HTTP 401` | The key is invalid, expired or wrong for this instance. | Check `NOTPLOY_API_KEY`. |
| `HTTP 403 ... not a CI/CD token` | A classic API key was used on the CI/CD surface. | Create a CI/CD token, or set `api-mode: legacy`. |
| `HTTP 403 ... not allowed to` | The token lacks the target's scope. | Edit the token's actions in Notploy. |
| `HTTP 404 ... Not found` | Wrong endpoint, or the instance has no CI/CD route. | Check `endpoint`; `auto` falls back to the classic endpoints when this is a plain route miss. |
| `HTTP 404 ... Deployment not found` | The exact deployment is unknown to this instance. | Check the endpoint and that you did not mix two instances. |
| `HTTP 409` | A conflicting deployment may already be running. | Wait for it or adjust concurrency. |
| `HTTP 429` | Rate limited. | Retry later or increase `poll-interval`. |
| `HTTP 5xx` | Server-side error. | Retry; check the Notploy instance logs if it persists. |

## Fallback

`Falling back to the classic endpoints` appears at most once per run and only
when the CI/CD surface is genuinely unavailable. It never happens:

- after a deployment was created;
- on `400`, `409`, `429` or `5xx`;
- on a named `404` such as `Deployment not found`;
- on transport errors or timeouts.

If you see it unexpectedly, set `api-mode: cicd` to make the underlying error
fatal and reveal its hint. Compose targets cannot use the classic endpoints; the
fallback will fail with an explicit message instead of routing Compose through
an Application endpoint.

## Wait, timeout and cancellation

| Symptom | Meaning |
| --- | --- |
| `did not reach a final state within ...` | The wait expired. The deployment may still be running. |
| `keeps running in Notploy; set cancel-on-timeout: true` | The timeout did not cancel the deployment. |
| `gave up after 5 failed status lookups` | Repeated transport or server errors while polling. |
| `The classic API cannot cancel a deployment` | Cancellation is only available on the CI/CD surface. |
| `share this title and description` | The classic surface matched several new deployments; the action refuses to guess an id. |

A timeout is not proof that the deployment stopped. Check Notploy before
retrying, or enable `cancel-on-timeout`.

## Outputs and reporting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `deployment-accepted=true` but the job did not succeed | `wait: false` returns once accepted. | Check `deployment-status`, or keep `wait: true`. |
| `deployment-id` empty | The classic endpoints could not identify the deployment. | Use the CI/CD API for exact ids. |
| `deployment-idempotent` empty | The classic surface has no idempotency. | Expected. |
| Commit status missing | Reporting disabled or missing permission. | Set `reporting-mode` and grant `statuses: write`. |
| GitHub Deployment missing | Mode is not `deployments`/`both`, or missing permission. | Grant `deployments: write` and choose the mode. |
| `Could not publish the ...` warning | GitHub rejected the publication. | The deployment still succeeded; check permissions and `GITHUB_API_URL`. |

## Development and release

| Symptom | Fix |
| --- | --- |
| `dist/index.cjs is stale` | Run `pnpm build` and commit `dist/index.cjs`. |
| TypeScript errors after adding a package | Add it to `tsconfig.json` paths and the workspace. |
| `actionlint` complains about an example | The examples are linted; fix the workflow syntax. |
| `action.yml` validation fails | Run `pnpm validate:action`; it also checks input/output parity with the code. |

## Getting help

Ask on [Discord](https://discord.gg/GUkDugVh34) or open a
[GitHub issue](https://github.com/skygenesisenterprise/notploy-actions/issues).
Never include credentials, tokens or customer data. Report vulnerabilities
privately through [`SECURITY.md`](../SECURITY.md).
