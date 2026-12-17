# AGENTS.md

## Docs to keep in sync

- `src/server/guides/<topic>.md`: guides for connected agents (diagram, MDX, user manual). `src/server/prompts/<name>.md`: prompts rendered by `src/server/prompts.ts`. `docs/acp-capabilities-<agent>.md`: per-agent ACP support, and `docs/acp-methods.md`: standard ACP methods by agent, both verified as described in `docs/acp-probing.md` (`pnpm acp-probe`).
- `docs/interface-<name>.md`: each network interface (WebSocket and HTTP routes), its auth and checks, and its messages in one line each. Update it with the protocol file or server route it names.
- When a change alters what agents write or submit, update its guide and `src/server/prompts/instructions.md`.
- When a change alters user-visible behavior (UI, completion, shortcuts, settings, slash commands, CLI, export), update the matching `manual*.md` and link each spot in `src/shared/ui-spots.ts` from `manual.md`. Skip minor visual or internal tweaks.
- Manual pages describe generic behavior and never name agents; what differs by agent goes in `manual-agents.md`.
- Guides never name MCP tools or agent CLI commands; only `instructions.md` does. `manual*.md` may name commands users run (`botdepot attach`).

## Engineering

- No backwards compatibility: change internal APIs and message shapes freely and update every caller in the same change. One way to do each thing.
- Add a test only for behavior likely to break and costly to miss. Browser tests only for core end-to-end flows no unit test can cover: extend an existing flow, wait on fixed mock-agent reply text, keep the suite under 30 seconds.
- Done means `pnpm verify`, `pnpm test`, and `pnpm build` pass. `pnpm format` formats.
- Run browser tests only via `pnpm test:browser`; never start `scripts/test-server.ts` by hand. To test against `pnpm dev`, use `pnpm mock-agent <preset>`, then `pnpm mock-agent clean`.
- To see a diagram compiler change, put a draw function in a file and run `pnpm diagram <file> -o out.png`; it prints the diagnostics and saves the picture.
- Only `src/server/agent-adapter.ts` and `src/server/<agent>-extension.ts` know ACP; all other code gates on `AgentFeatures`, never on agent names or protocol versions.
- Leave vendored `yapparatus` code alone unless needed, so it stays easy to sync: `src/diagram/`, `src/figure/`, `src/document/diagnostic.ts`, `src/server/{font-measure,lucide-icons,picture-file,theme-values}.ts`, `src/web/style/`, `src/web/controls/button.tsx`, `src/web/prose/{flow,blockquote}.tsx`, `src/web/components/{alternatives,figure-diagnostics,figure-legend,file-tree}.tsx`, `src/web/diagram/` (except `diagram.tsx`). When you change vendored code, offer to make the same change in `yapparatus`.

## Code layout

Each directory targets one runtime. Keep imports, type-only ones included, within this table; share Node and browser code through a pure module.

| Directory / File | Runtime | May import |
|---|---|---|
| `protocol/`, `document/`, `figure/` | pure | nothing |
| `diagram/` | pure | `document`, `figure` |
| `shared/blocks.ts`, `shared/ui-spots.ts`, `shared/team-frame.ts`, `shared/cli-command.ts`, `shared/turns.ts` | pure | each other, `protocol`, `package.json` |
| `shared/paths.ts`, `shared/host-fs.ts` | node | `protocol` |
| `cli/` | node, built-ins only | `protocol`, `shared/paths.ts`, `shared/host-fs.ts` |
| `server/` | node | `protocol`, `shared`, `document`, `figure`, `diagram` |
| `web/` | browser | `protocol`, the pure `shared/` files, `document`, `figure`, `diagram` |

- `src/cli/` bundles into a standalone Node 22+ `dist/cli.js`.
- Name each file after the one thing it defines, lowercase with dashes (`tool-card.tsx` exports `ToolCard`). No bucket files, barrels, or path aliases; relative imports with `.ts`/`.tsx` extensions.

## Web UI

- StyleX: longhand properties only (shorthands with theme variables are dropped silently). Use `styled("name", ...)` from `src/web/style/styled.ts` for semantic classes (`stylex.props()` overwrites `className`). Use tokens from `theme.stylex.ts`, never literal colors or sizes; `borderControl` for control edges, `border` for dividers. No global CSS.
- Match the existing UI: reuse `src/web/controls/`, the shared looks in `controls/looks.ts`, `Breakout`, and `AppIcon` before adding styles, and follow how sibling components lay out, size, and animate. Keep chrome quiet, and pair status color with an icon or text.
- React: `useEffect` only to sync with external systems. Keep fast-changing state in leaf components, and per-artifact updates in `artifactStore`, so a redraw re-renders only its diagram.

## Security boundaries

- The auth token, generated TLS key, and `server.json` are written `0600`.
- Trust model: a browser logged in with the token link, or a client with the bearer token, has the rights of the user agents run as, with no per-route limits. Every browser-facing route needs the login cookie or the bearer token. File paths resolve from `session.cwd` and may leave it, and settings are open; only `launch.enabled` gates launching agents and `/api/dirs`. Keep the settings-page warning and the log warning when plain HTTP serves a non-loopback address.
- Over HTTPS the CLI checks the server's certificate fingerprint before sending the bearer token; over plain HTTP it warns for non-loopback hosts.
- `botdepot serve` sends the app page a Content-Security-Policy (`appContentSecurityPolicy` in `src/server/serve.ts`); `pnpm dev` and the browser tests do not. A feature that loads from or connects to another site, or uses `blob:` or workers, needs a matching directive and a check with `botdepot serve`.
- `/ws/ui` and browser-facing `/api/*` routes check `Host` and `Origin`: loopback listeners accept only loopback names (DNS rebinding); network listeners need a same-origin `Origin`. Vite's `server.allowedHosts` follows the same rule.

## Writing

- Simple, direct technical English in code comments, commits, guides, and docs. No filler, marketing tone, em dashes, or "not X, but Y" contrasts.
- Start each file with a short `/** */` on what it holds. Doc-comment exported types and non-trivial functions from the caller's view (side effects, failures, defaults, units, what empty means) unless the signature says it all. Inside functions, comment only the why, a quirk, an invariant, or a required order.
- Commits are a short title with no description. When a change is done, offer to commit and suggest the title.
