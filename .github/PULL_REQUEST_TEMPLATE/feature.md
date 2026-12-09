# Feature

<!-- Keep the title in Conventional Commits format: `feat: <subject>`. -->

## Summary

<!-- What this adds, in a few sentences. -->

## Related issue

<!-- Closes #123. Write "None" if this stands on its own. -->

## Use case

<!-- Who uses this, what they do, and what they cannot do today. -->

## Implementation notes

<!--
Key technical decisions and their trade-offs. Keep `packages/core` free of
provider assumptions and keep HTTP in `packages/client`.
-->

## Contract changes

<!--
action.yml is the public contract. Any new or changed input/output must be
mirrored in packages/config, the GitHub adapter, README.md and the e2e test.
-->

- [ ] No input/output change
- [ ] New input or output — mirrored in `action.yml`, code, README and the e2e test
- [ ] Backward compatible (new optional inputs/outputs only)
- [ ] Breaking change — described below

## Tests

<!-- What you added, and what it covers. -->

## Breaking changes and migration

<!-- What v2 consumers must change. Write "None" if there are none. -->

## Documentation

<!-- Link the docs pages you added or updated, or say "Not needed". -->

## Checklist

- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes
- [ ] `pnpm validate:action` passes
- [ ] `pnpm build` ran and `dist/index.cjs` is committed
- [ ] `pnpm test:e2e` passes
- [ ] No secrets, tokens, credentials, private hostnames or personal data in the diff
