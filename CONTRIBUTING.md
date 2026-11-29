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

See [AGENTS.md](AGENTS.md) for code layout, StyleX, React, and writing conventions.
