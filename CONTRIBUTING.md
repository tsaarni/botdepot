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

The package is published to npm as `botdepot`. `npm pack` and `npm publish` run the `prepack` script, which builds `dist/`.

### Test the package before publishing

Build the tarball that `npm publish` would upload and install it into a throwaway prefix:

```bash
pnpm verify && pnpm test
T=$(mktemp -d)
npm pack --pack-destination "$T"
npm install -g --prefix "$T/prefix" "$T"/botdepot-*.tgz
```

Start the installed server on a spare port with its own config dir:

```bash
"$T/prefix/bin/botdepot" serve --listen 127.0.0.1:5499 --config-dir "$T/cfg"
```

In a second terminal, from the repository root, set `T` to the same directory and attach the mock agent:

```bash
mkdir -p "$T/work" && cd "$T/work"
"$T/prefix/bin/botdepot" attach --config-dir "$T/cfg" -- node "$OLDPWD/tests/mock-agent/mock-agent.ts"
```

Open the printed `Session ready` URL, send a prompt, and check that the mock agent replies with `Echo (instant)`. Stop both processes and remove `$T`.

Check the file list without uploading:

```bash
npm publish --dry-run
```

### Publish

Commit all changes first; `npm version` requires a clean working tree and creates the commit and git tag.

Release (for the first release, `0.1.0`, skip `npm version`):

```bash
npm version minor          # or patch
npm publish
git push --follow-tags
```

Alpha, installed only with `npm install -g botdepot@alpha`:

```bash
npm version preminor --preid alpha    # 0.1.0 -> 0.2.0-alpha.0; later alphas: npm version prerelease
npm publish --tag alpha
git push --follow-tags
```

Publishing a prerelease without `--tag` would move `latest`. A published version cannot be reused; replace a broken one with the next version and mark it with `npm deprecate botdepot@<version> "<reason>"`.

See [AGENTS.md](AGENTS.md) for code layout, StyleX, React, and writing conventions.
