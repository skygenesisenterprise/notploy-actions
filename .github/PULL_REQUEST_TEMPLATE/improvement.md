# Improvement

<!-- Keep the title in Conventional Commits format (`perf:`, `refactor:`, `fix:`, `feat:`). -->

## Summary

<!-- What is better now, in a few sentences. -->

## Related issue

<!-- Closes #123. Write "None" if this stands on its own. -->

## Current state

<!-- How it behaves today, with a measurement or example if you have one. -->

## What changed and why

<!-- The approach and the reasoning. Call out the trade-offs you accepted. -->

## Expected impact

<!-- Who benefits, and how you would tell the change worked. -->

## Alternatives considered

<!-- What else you evaluated, and why you did not go with it. -->

## Tests

<!-- New or updated tests, and what they cover. -->

## Compatibility

<!-- Does this change documented behavior, an input, an output, or an API response shape? Write "No" if not. -->

## Documentation

<!-- Link the docs you updated, or say "Not needed". -->

## Checklist

- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes
- [ ] `pnpm validate:action` passes when `action.yml` changed
- [ ] `pnpm build` ran and `dist/index.cjs` is committed when packages/ changed
- [ ] No secrets, tokens, credentials, private hostnames or personal data in the diff
