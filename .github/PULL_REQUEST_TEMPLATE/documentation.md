# Documentation

<!-- Keep the title in Conventional Commits format: `docs: <subject>`. -->

## Summary

<!-- What changed in the documentation, in a few sentences. -->

## Related issue

<!-- Closes #123. Write "None" if this stands on its own. -->

## What was wrong, and what it says now

<!--
For a fix: what the page claimed and what the action actually does.
For a new page: what it covers and who it is for.
-->

## Pages changed

<!-- File paths under README.md, docs/ or examples/. -->

## Source of truth

<!--
`action.yml` is the source of truth for inputs and outputs; `docs/api-contract.md`
is the source of truth for endpoints, fallback and status semantics. If the code
and the docs disagree, fix the code or the docs deliberately — do not document
an untested behaviour.
-->

- [ ] Documentation only
- [ ] Also fixed the code — link the PR or commit

## Validation

- [ ] Followed every command and link on the page
- [ ] Checked the input/output tables against `action.yml`
- [ ] Ran `pnpm validate:action` when the contract was described

## Checklist

- [ ] `pnpm lint` passes
- [ ] No secrets, tokens, credentials, private hostnames or personal data in the diff
