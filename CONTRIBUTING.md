# Contributing

## Setup

```bash
pnpm install
pnpm build
pnpm add -g link:.                 # Link `botdepot` CLI into pnpm's global bin dir (`pnpm bin -g`)
pnpm exec playwright install chromium
```

## Commands

```bash
pnpm dev           # Start local Vite dev server
pnpm build         # Build web SPA, dist/cli.js, and dist/server.js
pnpm format        # Format with Biome
pnpm verify        # Biome check + tsc --noEmit
pnpm test          # Run all tests (unit + browser)
pnpm test:unit     # Unit tests only (node --test)
pnpm test:browser  # Browser tests only (Playwright Chromium)
```

## Releasing

Published to npm as `botdepot`. `npm pack` and `npm publish` build `dist/` through `prepack`. `npm version` needs a clean tree and creates the version commit and `v*` tag.

Test the package with the mock agent:

```bash
pnpm verify && pnpm test
T=$(mktemp -d) && npm pack --pack-destination "$T"
npm install -g --prefix "$T/prefix" "$T"/botdepot-*.tgz
"$T/prefix/bin/botdepot" serve --listen 127.0.0.1:5499 --config-dir "$T/cfg" &
"$T/prefix/bin/botdepot" attach --config-dir "$T/cfg" -- node tests/mock-agent/mock-agent.ts
# Open the Session ready URL, send a prompt, expect "Echo (instant)". Then Ctrl-C, kill %1, rm -rf "$T".
npm publish --dry-run
```

Tag and publish an alpha (`npm install -g botdepot@alpha`):

```bash
# Pick one:
npm version 0.1.0-alpha.0              # first alpha
npm version prerelease                 # next alphas: 0.1.0-alpha.0 -> 0.1.0-alpha.1
npm version preminor --preid alpha     # alphas of the next version: 0.1.0 -> 0.2.0-alpha.0
npm publish --tag alpha
git push --follow-tags
npm view botdepot dist-tags            # alpha moved, latest did not
```

Tag and publish a release (`npm install -g botdepot`):

```bash
npm version 0.1.0                      # first release; later: npm version minor (or patch)
npm publish
git push --follow-tags
```

Publish prereleases only with `--tag alpha`; without it `latest` moves. Never unpublish: version numbers cannot be reused, so mark a broken version with `npm deprecate` and publish the next one.

See [AGENTS.md](AGENTS.md) for code layout, StyleX, React, and writing conventions.
