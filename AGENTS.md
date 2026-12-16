# AGENTS.md

Rules for agents working on this project.

## Guides, prompts, and docs

- `src/server/guides/<topic>.md`: diagram, MDX, and user-manual guides read by connected agents.
- `src/server/prompts/<name>.md`: prompts rendered by [src/server/prompts.ts](src/server/prompts.ts).
- `docs/acp-capabilities-<agent>.md`: ACP support matrix for agy, Kiro, Claude Code, Pi, and Copilot.
- `docs/acp-probing.md`: how to run an agent over ACP and observe it (`pnpm acp-probe`), to verify or extend those files.

When a change affects what connected agents write or submit, update the guide in `src/server/guides/` and `src/server/prompts/instructions.md`. Before finishing any change that adds, removes, or alters user-observable behavior worth knowing about (UI interactions, completion, shortcuts, settings, slash commands, CLI, or export), check and update every matching `manual*.md` guide, and link every spot in `src/shared/ui-spots.ts` from `manual.md` where its control is described; skip only minor visual or internal tweaks. Guides describe operations without naming MCP tools or agent CLI commands; only `instructions.md` names them for the configured `tools` channel. `manual*.md` may name commands users run themselves (e.g. `botdepot attach`).

## Engineering

- **No backwards compatibility.** Change any internal API, message shape, or component boundary when a better design appears; update every caller in the same change.
- **One way to do each thing.** Prefer a single clear path over options and aliases.
- **Weigh each test's cost before adding it.** Add a test only when it guards behavior likely to break again and costly to miss. Prefer fast unit tests on pure logic. Add a browser test only for a core end-to-end flow that no unit test can cover; extend an existing flow instead of starting a new session, wait on fixed mock-agent reply text rather than timers, and keep the browser suite well under 30 seconds.
- **Verify before work is done.** `pnpm verify`, `pnpm test`, and `pnpm build` must pass. Use `pnpm format` to auto-format.
- **Keep `src/cli/` zero-dependency.** `dist/cli.js` is bundled as a standalone Node 22+ executable using only Node built-ins. Never import `@agentclientprotocol/sdk`, `@modelcontextprotocol/sdk`, `ws`, or `src/server/` from `src/cli/`.
- **Isolate ACP protocol details** in `src/server/agent-adapter.ts` and `src/server/<agent>-extension.ts` (seams in `agent-extension.ts`). `Session`, `Server`, `store.ts`, and `src/web/` stay protocol-agnostic and gate capabilities on `AgentFeatures`, never agent names or ACP versions.
- **Keep vendored `yapparatus` modules easy to sync.** Avoid unnecessary edits to `src/diagram/`, `src/figure/`, `src/document/diagnostic.ts`, `src/server/{font-measure,lucide-icons,picture-file,theme-values}.ts`, `src/web/style/`, `src/web/controls/button.tsx`, `src/web/prose/{flow,blockquote}.tsx`, `src/web/components/{alternatives,figure-diagnostics,figure-legend,file-tree}.tsx`, and `src/web/diagram/` (except the adapted `diagram.tsx`).
- **Browser tests:** Run only through `pnpm test:browser` (isolated from `~/.config/botdepot` and `~/.local/state/botdepot`, safe beside `pnpm dev`); never start `scripts/test-server.ts` by hand. For manual browser testing against `pnpm dev`, use `pnpm mock-agent <preset>` and run `pnpm mock-agent clean` before finishing.

## Web UI & React

- **StyleX:**
  - Longhand properties only (`borderWidth`, `backgroundColor`, `paddingBlock`); shorthands with theme variables are dropped silently.
  - Keep semantic class names with `styled("name", ...styles)` from `src/web/style/styled.ts`; spreading `stylex.props()` after `className` erases it.
  - Use tokens from `src/web/style/theme.stylex.ts` (`theme`, `space` on 4px grid, `fontSize`, `fontWeight`, `lineHeight`, `radius`, `sizes`, `layer`, `duration`, `when`) instead of literal colors or sizes. Components own their styles. Use `borderControl` (3:1) for control edges, `border` for dividers, and uppercase `letterSpacing.caps` menu headings aligned with item text.
- **UI/UX (`yapparatus` design principles):**
  - One left edge in the centered `960px` frame (`sizes.frameWidth`): prose, thoughts, notices, and tool-step summary lines in the `600px` text column (`sizes.textWidth`, `fontSize.reading` 15px, `lineHeight.relaxed` 1.6); boxed visual/code/diff/table/tool-card blocks in `Breakout` growing right to `760px` (`sizes.stepWidth`) or `960px`; `PlanBar`/`Composer` spanning the frame.
  - User prompts are neutral `surfaceRaised` bubbles at most text-column wide, right-aligned to the frame edge. Time, Copy, and (on replies) Rewind sit in a hover-revealed `MessageMeta` row underneath.
  - Keep chrome quiet: slim top bar, foldable sessions drawer, quoted-only thoughts, one-color `TurnRail` scrubber, shared `Button` controls, icon-only `IconAction`s inside conversations, and disclosure toggles with color-only hover (no hover box). `Dock` (holding `PlanBar` and composer) opens on click, typing, or focus (never pointer proximity) and closes only on Minimize, Cmd/Ctrl+J, or tabbing out (always open on touch screens).
  - Always render a session's directory from `SessionInfo.displayCwd` (computed server-side with `tildePath`); never render `session.cwd` or rebuild `~` formatting in the browser (keep the absolute path in `title` only).
  - Use Lucide icons via `AppIcon` (`~icons/lucide/<name>`), 14px in controls and 16px in headers. Only MDX `<Icon>` resolves icon bodies server-side (`rehypeComponents` in `src/server/mdx.ts`) for `ProseIcon`. Pair status color with an icon or text.
  - Animate menus and submenus with `duration.fast` (`120ms`) `ease-out` GPU fades (`opacity` + `scale(0.97 -> 1)`) from their trigger origin; never slide a submenu vertically between anchors.
- **React:**
  - Use `useEffect` only to synchronize with external systems (WebSockets, `popstate`, timers, imperative DOM scrolling via `useLayoutEffect`). Never use `useEffect` for derived state, resetting state on prop changes (use `key`), or reacting to user events (run side effects like `localStorage` writes in event handlers).
  - Keep pure view logic (e.g. `src/shared/turns.ts`) separate from React components for unit testing.
  - Isolate fast-changing local UI state (e.g. composer `draft`) in leaf components, memoize session action callbacks, and keep per-artifact updates in `artifactStore` (`useSyncExternalStore`) so redraws re-render only the matching diagram.

## Security boundaries

- Single listener (`--listen` > `BOTDEPOT_LISTEN` > `config.yaml` `listen.address` > `127.0.0.1:5173`), plain HTTP/WS by default (`listen.insecure: true`) or HTTPS/WSS (`listen.insecure: false`) with configured or auto-generated ECDSA P-384 cert (`0600`). The auth token (`auth.token` in `config.yaml`, generated on first start) and `server.json` are persisted `0600`.
- The web UI has no login: anyone who can reach it can prompt agents running as the server's user. Keep the settings page warning and log a warning when plain HTTP serves a non-loopback address.
- CLI HTTPS connections verify the server's SHA-256 certificate fingerprint before sending `Authorization: Bearer`. Over plain HTTP, the CLI warns when the host is non-loopback.
- Validate `Host` and `Origin` on `/ws/ui` and browser-facing `/api/*` routes: loopback listeners accept only loopback names (DNS-rebinding protection); network listeners accept any reached hostname with a same-origin `Origin`. Vite's `server.allowedHosts` follows the same rule.
- Workspace file routes resolve against `session.cwd` on the session's host (absolute, `~`, and `..` paths are allowed with the agent user's permissions) and require the same UI checks as `/api/*`.
- Every browser passing UI checks has equal rights. Agent launching and `/api/dirs` follow global `launch.enabled` (default `true`); `/api/settings` is open to every browser.

## Code layout

Each directory under `src/` targets one runtime: pure (no DOM, no Node), node, or browser. Keep imports (including type-only) within this table; share code between Node and browser via a pure module.

| Directory / File | Runtime | May import |
|---|---|---|
| `protocol/`, `document/`, `figure/` | pure | nothing |
| `diagram/` | pure | `document`, `figure` |
| `shared/blocks.ts`, `shared/ui-spots.ts`, `shared/team-frame.ts`, `shared/cli-command.ts`, `shared/turns.ts` | pure | each other, `protocol`, `package.json` |
| `shared/paths.ts` | node | `protocol` |
| `cli/` | node (zero-dep) | `protocol`, `shared/paths.ts` |
| `server/` | node | `protocol`, `shared`, `document`, `figure`, `diagram` |
| `web/` | browser | `protocol`, `shared/blocks.ts`, `shared/ui-spots.ts`, `shared/team-frame.ts`, `shared/cli-command.ts`, `shared/turns.ts`, `document`, `figure`, `diagram` |

File names and imports:
- Lowercase with dashes; dots only for tool suffixes (`.stylex.ts`, `.test.ts`, `.d.ts`).
- Name each file after the one thing it defines as a noun (`tool-card.tsx` exports `ToolCard`); no bucket files like `utils.ts`. Singular for one concept (`session.ts`), plural for a set (`guides.ts`, `turns.ts`).
- Relative imports with `.ts`/`.tsx` extensions; no path aliases, no barrel files.

## Writing

Write simple, direct technical English. No filler words, marketing tone, em dashes in prose, or dramatic contrasts such as "not X, but Y". This covers code comments, commit messages, guides, READMEs, and design docs.

## Code comments

Comment only when it tells the reader something the code does not.

- Start each file with a short `/** */` comment on what it holds.
- Give exported types, classes, and non-trivial functions a one- or two-sentence `/** */` comment from the caller's view: purpose, side effects, failure modes, defaults, units, and what empty/`undefined` means. Leave out how it works and redundant parameter lists.
- Skip doc comments on short exports when the name and signature say it all.
- Inside functions, comment only the why, a protocol or browser quirk, an invariant, or a required order (1–2 lines).

## Commits

Commit messages are a short title with no description. When a change is complete, offer to commit it and suggest the title.
