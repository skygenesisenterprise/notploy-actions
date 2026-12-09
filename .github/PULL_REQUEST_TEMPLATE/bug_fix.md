# Bug fix

<!-- Keep the title in Conventional Commits format: `fix: <subject>`. -->

## Summary

<!-- What was broken, and what this changes. A few sentences. -->

## Related issue

<!-- Closes #123. Write "None" if this stands on its own. -->

## Root cause

<!-- Why did this happen? A wrong assumption, a missing check, a regression. -->

## Changes

<!-- The approach, and any decision a reviewer would want to know about. -->

## How this was verified

<!--
`pnpm test` runs the Vitest suite (packages/**/test and tests/). `pnpm test:e2e`
runs the committed bundle against a fake Notploy server; rebuild with
`pnpm build` first if you touched packages/.
-->

- [ ] Added or updated a test that fails without this change
- [ ] Verified manually — steps: <!-- ... -->
- [ ] No new test — the fix is in wiring, formatting, or configuration

## Compatibility

<!-- Does this change an input, output, default or API behaviour? Write "No" if it does not. -->

## Documentation

<!-- Link the docs you updated, or say "Not needed". -->

## Checklist

- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes
- [ ] `pnpm validate:action` passes when `action.yml` changed
- [ ] `pnpm build` ran and `dist/index.cjs` is committed when packages/ changed
- [ ] No secrets, tokens, credentials, private hostnames or personal data in the diff
- [ ] Confirmed the issue is not a security vulnerability (those go to the private advisory)
