# Contributing

## Setup

```bash
git clone https://github.com/tsaarni/botdepot.git
cd botdepot
pnpm install                            # npm: npm install
pnpm exec playwright install chromium   # npm: npx playwright install chromium
pnpm dev                                # npm: npm run dev
pnpm build && pnpm add -g link:.        # optional, `botdepot` on PATH; npm: npm run build && npm link
```

With npm, run the commands below as `npm run <script>`.

## Commands

```bash
pnpm dev           # Start local Vite dev server
pnpm build         # Build web SPA, dist/cli.js, dist/server.js, and dist/document-page/
pnpm format        # Format with Biome
pnpm verify        # Biome check + tsc --noEmit
pnpm test          # Run all tests (unit + browser)
pnpm test:unit     # Unit tests only (node --test)
pnpm test:browser  # Browser tests only (Playwright Chromium)
```

## Self-hosted development

Editing `src/server/` restarts `pnpm dev`, disconnecting any agents hosted on it. When using BotDepot to develop BotDepot itself, host your agents on a built `botdepot serve` instance and run `pnpm dev` separately on another port and state directory:

```bash
botdepot serve  # hosts your working agents on :5173
BOTDEPOT_LISTEN=127.0.0.1:5174 BOTDEPOT_CONFIG_DIR=/tmp/bd-dev/cfg BOTDEPOT_STATE_DIR=/tmp/bd-dev/state pnpm dev
```

## Releasing

Published to npm as `botdepot`. `npm pack` and `npm publish` build `dist/` through `prepack`. `npm version` needs a clean tree and creates the version commit and `v*` tag.

Test the package with the mock agent:

```bash
pnpm verify && pnpm test
T=$(mktemp -d) && npm pack --pack-destination "$T"
export BOTDEPOT_STATE_DIR="$T/state"     # keep test sessions out of ~/.local/state
npm install -g --prefix "$T/prefix" "$T"/botdepot-*.tgz
"$T/prefix/bin/botdepot" serve --listen 127.0.0.1:5499 --config-dir "$T/cfg" &
"$T/prefix/bin/botdepot" attach --config-dir "$T/cfg" -- node tests/mock-agent/mock-agent.ts
# Open the Session ready URL, send a prompt, expect "Echo (instant)". Then Ctrl-C, kill %1, rm -rf "$T".
npm publish --dry-run
```

Tag and publish an alpha (`npx botdepot@alpha serve`):

```bash
npm version prerelease                 # 0.1.0-alpha.0 -> 0.1.0-alpha.1
                                       # or after a release: npm version preminor --preid alpha
npm publish --tag alpha
npm dist-tag add "botdepot@$(node -p 'require("./package.json").version')" latest   # until 0.1.0
git push --follow-tags
```

Tag and publish a release (`npx botdepot@latest serve`):

```bash
npm version 0.1.0                      # first release; later: npm version minor (or patch)
npm publish
git push --follow-tags
```

Notes:

- Run `npm publish` in your own terminal: it asks for 2FA.
- npm may stage a version for review before it goes live (a `0.0.0-stage` placeholder appears first). Pending versions are under account settings > Staged Packages; the first version was released automatically within minutes.
- Check the result with `npm view botdepot dist-tags --prefer-online` (the local cache and the npmjs.com page lag behind) and install it: `npm install -g --prefix "$(mktemp -d)" botdepot@alpha`.
- Publish prereleases only with `--tag alpha`; without it `latest` moves. Until `0.1.0`, also move `latest` to the newest alpha so that `npx botdepot@latest` gets it. After `0.1.0`, skip the `npm dist-tag add` step.
- Never unpublish: version numbers cannot be reused, so mark a broken version with `npm deprecate` and publish the next one.

See [AGENTS.md](AGENTS.md) for code layout, StyleX, React, and writing conventions.
