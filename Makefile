# Developer commands for Notploy Actions (v2).
#
# `make check` mirrors what CI runs and is the gate before a pull request.

PNPM ?= pnpm

.PHONY: all install lint format typecheck test test-e2e build build-check \
	validate actionlint check clean legacy-test

all: check

install:
	$(PNPM) install --frozen-lockfile

lint:
	$(PNPM) lint

format:
	$(PNPM) format

typecheck:
	$(PNPM) typecheck

test:
	$(PNPM) test

test-e2e:
	$(PNPM) test:e2e

build:
	$(PNPM) build

# Fails when the committed bundle does not match a fresh build.
build-check:
	$(PNPM) build:check

# Validates action.yml offline: node24 runtime, input/output descriptions, and
# action.yml ↔ packages/config ↔ packages/providers/github parity.
# `@action-validator/cli@0.6.0` predates `node24` and rejects a valid action.
validate:
	$(PNPM) validate:action

actionlint:
	go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12 .github/workflows/*.yml examples/*.yml

check: lint typecheck test validate build-check test-e2e actionlint

# The archived v1 action is outside the workspace; build it from its own module.
legacy-test:
	cd legacy/go-v1 && go test ./... -count=1

clean:
	rm -rf dist node_modules
