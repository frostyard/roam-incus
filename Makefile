.PHONY: setup check test verify ci

# Installs the locked packages. No package's install scripts run.
setup:
	npm ci --ignore-scripts

# Types, format, lint, and Pi Roam's own check of the plugin.
check:
	npm run check

# The stand-in tests and the page tests. They need no Incus.
test:
	./scripts/test.sh

verify: check test

ci: verify
