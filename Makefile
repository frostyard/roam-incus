.PHONY: setup check test verify ci

# Installs the locked packages. No package's install scripts run.
setup:
	npm ci --ignore-scripts

# Types, format, lint, and Pi Roam's own check of the plugin.
check:
	@! git ls-files -s | grep '^120000' || { echo "symlinks: Pi refuses to install a plugin that has one (docs/adr/0001)" >&2; exit 1; }
	npm run check

# The stand-in tests and the page tests. They need no Incus.
test:
	./scripts/test.sh

verify: check test

ci: verify
