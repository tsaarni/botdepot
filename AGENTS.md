# AGENTS.md

## Docs to keep in sync

- `src/server/guides/<topic>.md`: guides for connected agents. `src/server/prompts/<name>.md`: prompts for `src/server/prompts.ts`.
- `docs/acp-capabilities-<agent>.md` and `docs/acp-methods.md`: ACP support by agent, verified per `docs/acp-probing.md` (`pnpm acp-probe`).
- `docs/interface-<name>.md`: each network interface; update it with the protocol file or route it names.
- When a change alters what agents write or submit, update its guide and `src/server/prompts/instructions.md`.
- When a change alters user-visible behavior (UI, completion, shortcuts, settings, slash commands, CLI, export), update the matching `manual*.md` and link each spot in `src/shared/ui-spots.ts` from `manual.md`. Skip minor visual or internal tweaks.
- Manual pages describe generic behavior and never name agents; what differs by agent goes in `manual-agents.md`.
- Guides never name MCP tools or agent CLI commands; only `instructions.md` does. `manual*.md` may name commands users run (`botdepot attach`).

## Engineering

- No backwards compatibility: change internal APIs and message shapes freely and update every caller in the same change. One way to do each thing.
- Add a test only for behavior likely to break and costly to miss. Browser tests only for core end-to-end flows no unit test can cover: extend an existing flow, wait on fixed mock-agent reply text, keep the suite under 30 seconds.
- Done means `pnpm verify`, `pnpm test`, and `pnpm build` pass.
- Run browser tests only via `pnpm test:browser`; never start `scripts/test-server.ts` by hand. To test against `pnpm dev`, use `pnpm mock-agent <preset>`, then `pnpm mock-agent clean`.
- To see a diagram compiler change, put a JSON diagram in a file and run `pnpm diagram <file> -o out.png`; it prints the diagnostics and saves the picture.
- Only `src/server/agent-adapter.ts` and `src/server/<agent>-extension.ts` know ACP; all other code gates on `AgentFeatures`, never on agent names or protocol versions.
- Leave vendored `yapparatus` code alone unless needed, so it stays easy to sync: `src/diagram/`, `src/figure/`, `src/document/diagnostic.ts`, `src/server/{font-measure,lucide-icons,picture-file,theme-values}.ts`, `src/web/style/`, `src/web/controls/button.tsx`, `src/web/prose/{flow,blockquote}.tsx`, `src/web/components/{alternatives,figure-diagnostics,figure-legend,file-tree}.tsx`, `src/web/diagram/` (except `diagram.tsx`). When you change vendored code, offer to make the same change in `yapparatus`.

## Code layout

Each directory targets one runtime. Keep imports, type-only ones included, within this table; share Node and browser code through a pure module.

| Directory / File | Runtime | May import |
|---|---|---|
| `protocol/`, `document/`, `figure/` | pure | nothing |
| `diagram/` | pure | `document`, `figure` |
| `diagram-next/` (JSON diagrams) | pure | `figure` |
| `shared/paths.ts`, `shared/host-fs.ts` | node | `protocol` |
| other `shared/` files | pure | each other, `protocol`, `package.json` |
| `cli/` | node, built-ins only (bundled into a standalone Node 22+ `dist/cli.js`) | `protocol`, `shared/paths.ts`, `shared/host-fs.ts` |
| `server/` | node | `protocol`, `shared`, `document`, `figure`, `diagram`, `diagram-next` |
| `web/` | browser | `protocol`, the pure `shared/` files, `document`, `figure`, `diagram`, `diagram-next` |

- One concept per file, named after it, lowercase with dashes. Small related functions share one module (`format.ts`, `keys.ts`) instead of a file each. No `utils`, catch-all files, or barrels.
- `src/web/` is split by feature: `composer/`, `timeline/`, `dock/`, `sessions/`, `start/`, `settings/`. A feature folder holds code that only it and `app/` use; features never import each other. Only `app/`, the shell, imports features. Shared code goes in `state/` (stores and saved preferences), `files/` (file links and the file viewer), `editing/` (text field editing), `components/` (UI), `controls/` (UI kit and its hooks), `prose/` (Markdown rendering), `completion/`, or a cross-app module at the `src/web/` root. Folders are one level deep.

## Web UI

- StyleX: longhand properties only; shorthands with theme variables are dropped silently. Use `styled("name", ...)` from `src/web/style/styled.ts` for semantic classes (`stylex.props()` overwrites `className`). Use tokens from `theme.stylex.ts`, never literal colors or sizes; `borderControl` for control edges, `border` for dividers. No global CSS.
- Reuse `src/web/controls/`, `controls/looks.ts`, `Breakout`, and `AppIcon` before adding styles. Pair status color with an icon or text.
- React: keep fast-changing state in leaf components, and per-artifact updates in `artifactStore`, so a redraw re-renders only its diagram.
- Server and session state live in module stores in `state/` (`session-store.ts`), read through hooks that select a slice. Components read them directly instead of taking them as props from `app/`.

## Security boundaries

- The auth token, generated TLS key, and `server.json` are written `0600`.
- Trust model: the login cookie or the bearer token gives the rights of the user agents run as, with no per-route limits. File paths may leave `session.cwd`; only `launch.enabled` gates launching agents and `/api/dirs`. Keep the settings-page and log warnings for plain HTTP on a non-loopback address.
- Every browser-facing route needs the bearer token, or the login cookie plus the `Host` and `Origin` checks (`docs/interface-ui-http.md`). Vite's `server.allowedHosts` follows the same `Host` rule.
- The CLI checks the pinned certificate fingerprint before sending the token over HTTPS, and warns for non-loopback hosts over plain HTTP.
- `botdepot serve` sends the app page a Content-Security-Policy (`appContentSecurityPolicy` in `src/server/serve.ts`); `pnpm dev` and the browser tests do not. A feature that loads from or connects to another site, or uses `blob:` or workers, needs a matching directive and a check with `botdepot serve`.

## Writing

- Simple, direct technical English in code comments, commits, guides, and docs. No filler, marketing tone, em dashes, or "not X, but Y" contrasts.
- Start each file with a short `/** */` on what it holds. Doc-comment exported types and non-trivial functions from the caller's view (side effects, failures, defaults, units, what empty means) unless the signature says it all. Inside functions, comment only the why, a quirk, an invariant, or a required order.
- Commits are a short title with no description. When a change is done, offer to commit and suggest the title.
