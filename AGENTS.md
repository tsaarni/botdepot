# AGENTS.md

Rules for agents working on this project.

## Where things are written

| Question | Read |
|---|---|
| Why is it built this way and what is planned next? | [DESIGN.md](docs/DESIGN.md) |
| How do I build, typecheck, and run it? | [package.json](package.json) |
| What diagram, MDX, and user-manual guides do connected agents read? | `src/server/guides/<topic>.md` (loaded by [src/server/guides.ts](src/server/guides.ts)) |
| What prompts does BotDepot send to agents? | `src/server/prompts/<name>.md` (rendered by [src/server/prompts.ts](src/server/prompts.ts)) |
| What does each target agent support over ACP (sessions, commands, steering, extensions)? | `docs/acp-capabilities-<agent>.md` (agy, Kiro, Claude Code, Pi) |

Follow `docs/DESIGN.md` when changing the server, ACP adapter, CLI, or web app. When a change settles a design question, update `docs/DESIGN.md` in the same change. When a change affects what connected agents write or submit, update the guide in `src/server/guides/` and the agent instructions in `src/server/prompts/instructions.md` too. When a change adds or alters user-facing UI features, shortcuts, or settings that users are likely to ask about, update the matching `manual*.md` guide (and `src/shared/ui-spots.ts` if landmarks change)—skip minor visual or internal tweaks. Guides describe operations (submit a diagram, read a guide) without naming MCP tools or the `botdepot` commands agents run; only the instructions name them, for the configured `tools` channel. The `manual*.md` guides may name commands users run themselves, such as `botdepot attach`.

## Engineering

- **No backwards compatibility.** Change any internal API, message shape, or component boundary when a better design appears; update every caller and `docs/DESIGN.md` in the same change.
- **One way to do each thing.** Prefer a single clear path over options and aliases.
- **Weigh each test's cost before adding it.** Every test runs after every task, so its time is paid again and again. Add a test only when it guards behavior likely to break again and costly to miss. Corner cases and one-off fixes do not earn one by default. Prefer a fast unit test on pure logic. Add a browser test only for a core end-to-end flow that no unit test can cover. Extend an existing flow instead of starting a new session, and never wait on slow streaming or a fixed time. Keep the whole browser suite well under 30 seconds.
- **Verify before work is done.** `pnpm verify` (`biome check . && tsc --noEmit`), `pnpm test` (`pnpm test:unit && pnpm test:browser`), and `pnpm build` must pass. Use `pnpm format` to auto-format with Biome.
- **Keep `src/cli/` zero-dependency.** `dist/cli.js` is bundled as a standalone Node 22+ executable (`vite.cli.config.ts`) using only Node built-ins (`fetch`, `WebSocket`, `node:child_process`, `node:fs`, `node:readline`). Never import `@agentclientprotocol/sdk`, `@modelcontextprotocol/sdk`, `ws`, or `src/server/` modules from `src/cli/`.
- **Isolate ACP protocol details in `src/server/agent-adapter.ts` and agent extensions (`src/server/<agent>-extension.ts`, seams in `agent-extension.ts`).** `Session` (`src/server/session.ts`), `Server` (`src/server/server.ts`), `store.ts`, and `src/web/` remain protocol-agnostic and gate capabilities on `AgentFeatures` rather than agent names or ACP version numbers.
- **Keep vendored `yapparatus` modules easy to sync.** `src/diagram/`, `src/figure/`, `src/document/diagnostic.ts`, `src/server/{author-function,font-measure,lucide-icons}.ts`, `src/web/style/`, `src/web/controls/button.tsx`, `src/web/prose/{flow,blockquote}.tsx`, `src/web/components/{alternatives,figure-diagnostics,figure-legend,file-tree}.tsx`, and `src/web/diagram/` (except the adapted `diagram.tsx`) originate from [yapparatus](https://github.com/tsaarni/yapparatus). Avoid unnecessary edits to vendored files.
- **StyleX rules:**
  - Longhand properties only (`borderWidth`, `backgroundColor`, `paddingBlock`). Shorthands with theme variables are dropped silently.
  - Keep semantic class names with `styled("name", ...styles)` from `src/web/style/styled.ts`; spreading `stylex.props()` after `className` erases it.
  - Use tokens from `src/web/style/theme.stylex.ts` (`theme`, `space`, `fontSize`, `fontWeight`, `lineHeight`, `radius`, `sizes`) rather than literal colors. Components own their own styles.
- **UI/UX rules (follow `yapparatus` design principles):**
  - Keep one left edge in the centered `960px` frame (`sizes.frameWidth`): agent prose, thoughts, notices, and tool-step summary lines in the `600px` text column (`sizes.textWidth`, `fontSize.reading` 15px, `lineHeight.relaxed` 1.6); boxed visual/code/diff/table/tool-card blocks wrapped in `Breakout` so they grow only to the right, ending on the `760px` line (`sizes.stepWidth`) or the `960px` frame edge when content needs it; `PlanBar`/`Composer` spanning the frame. User prompts are neutral `surfaceRaised` bubbles, at most the text column wide, right-aligned to the frame's edge in line with the composer; position, not color, marks the speaker. A prompt's or reply's time and Copy, and a reply's Rewind, sit in a `MessageMeta` row under it that shows on hover.
  - Use theme tokens for all sizes, spaces (4px grid), `layer.*`, `duration.*`, and `when.*`; `borderControl` (3:1) for control edges, `border` for dividers, and quiet uppercase `letterSpacing.caps` menu headings aligned with item text.
  - Keep chrome quiet: slim single-line top bar, foldable sessions drawer, `PlanBar` and composer in a `Dock` that lies over the timeline behind a one-line hint and opens on a click, typing, or focus, never on pointer proximity, and closes only on its Minimize button, Cmd/Ctrl+J, or tabbing out, never on a click elsewhere (always open on touch screens), quoted-only thoughts, a quiet one-color `TurnRail` scrubber in the timeline's right padding, and shared `Button` controls. Actions inside the conversation (message copy and rewind, code and excerpt copy) are icon-only `IconAction`s, and disclosure toggles have no hover box: on hover only the color changes.
  - Show a session's directory as `SessionInfo.displayCwd`, which `Session.info()` computes once with `tildePath` (`src/shared/host-fs.ts`) so paths under the host's home directory read `~/…`. Never render `session.cwd` or rebuild the `~` rule in the browser; keep the absolute path only in a `title` tooltip.
  - Use Lucide icons through `AppIcon` (`~icons/lucide/<name>` via `unplugin-icons`), 14px in controls and 16px in headers. The one exception is the MDX `<Icon>` in agent prose: its name is known only at runtime, so the server resolves the Lucide body (`rehypeComponents` in `src/server/mdx.ts`) and `ProseIcon` renders it. Never show status by color alone: pair it with an icon or text.
  - Animate menus and submenus with `duration.fast` (`120ms`) `ease-out` GPU fades (`opacity` + subtle `scale(0.97 -> 1)`) from their trigger origin; never slide a submenu vertically between anchors.
- **React best practices (enforced by `biome.json` and review):**
  - Biome enforces `domains.react`, `useExhaustiveDependencies`, `useHookAtTopLevel`, `noNestedComponentDefinitions`, `noChildrenProp`, and `noArrayIndexKey`.
  - **Use `useEffect` only to synchronize with external systems** (WebSockets, browser `popstate`, timers, imperative DOM scrolling via `useLayoutEffect`). Never use `useEffect` for derived state, resetting state on prop changes (use `key`), or reacting to user events (run side effects like `localStorage` writes directly in event handlers).
  - Keep pure view logic (such as `src/web/turns.ts`) separate from React components so it stays easy to unit test.
  - Isolate fast-changing local UI state (such as composer `draft`) inside leaf components, memoize session action callbacks, and keep per-artifact updates in `artifactStore` (`useSyncExternalStore`) so redraws only re-render the matching diagram.
- **Browser tests** run in Playwright Chromium against an isolated local Vite server (`scripts/test-server.ts`). `playwright.config.ts` picks a free port for each run, and the server keeps its config, state, and Vite cache in `.cache/test-run/<port>/{config,state,vite}`, its own dir per run, removed on exit, with dirs of dead runs removed at start. A leftover server never blocks or corrupts a new run, and Vite runs inside the test server process, so killing it leaves no orphan. Tests never touch `~/.config/botdepot` or `~/.local/state/botdepot` and run beside `pnpm dev`. Run them only through `pnpm test:browser`; never start `scripts/test-server.ts` by hand. Browser tests use the mock agent (`tests/mock-agent/mock-agent.ts`): wait for its fixed reply text, never for a fixed time. To try a change in a real browser, put the running `pnpm dev` into a known state with `pnpm mock-agent <preset>` (`pnpm mock-agent` lists them), and run `pnpm mock-agent clean` before finishing.
- **Security boundaries:**
  - Serve one listener: `--listen <host[:port]>` > `BOTDEPOT_LISTEN` > `config.yaml` `listen.address` > `127.0.0.1:5173`. It is plain HTTP/WS by default (`listen.insecure: true`); `listen.insecure: false` serves HTTPS/WSS with `listen.tls.{cert,key}` or an auto-generated persisted ECDSA P-256 cert (`tls/{cert,key}.pem`, `0600`). The token is `auth.token` or persisted in `auth.json` (`0600`); `server.json` (`0600`) holds the URL, token, and certificate fingerprint.
  - The web UI has no login: anyone who can open it can prompt agents, which run commands as the server's user. Keep the settings page's warning about this, and log a warning when plain HTTP serves a non-loopback address.
  - CLI connections over HTTPS (`--connect https://... --auth <token>.<fp>`, or `server.json` with a fingerprint) verify the server's SHA-256 certificate fingerprint before sending `Authorization: Bearer` headers. Over plain HTTP (`--connect http://... --auth <token>`) the CLI warns when the host is not loopback.
  - Validate `Host` and `Origin` on `/ws/ui` and browser-facing `/api/*` routes: a loopback listener accepts only loopback names (DNS-rebinding protection); a network listener accepts any name it is reached by, through any interface, with a same-origin `Origin`. Vite's `server.allowedHosts` follows the same rule in `pnpm dev`.
  - Resolve workspace file paths against `session.cwd` on the session's host. Absolute, `~`, and `..` paths may reach outside it, with the permissions of the user who runs the agent there; gate the routes with the same UI checks (`Host`, `Origin`, auth) as the rest of `/api/*`.
  - Every browser that passes the UI checks gets the same rights; there is no per-address access. Launching agents and listing server directories (`/api/dirs`) follow the global `launch.enabled` (default `true`); the settings page (`/api/settings`) is open to every browser.

## Code layout

Each directory under `src/` targets one runtime: pure (no DOM, no Node), node, or browser. Keep imports within what the table allows, including type-only imports. Code shared between Node and the browser belongs in a pure module.

| Directory / File | Runtime | May import |
|---|---|---|
| `protocol/` | pure | nothing |
| `document/`, `figure/` | pure | nothing |
| `diagram/` | pure | `document`, `figure` |
| `shared/blocks.ts`, `shared/ui-spots.ts` | pure | nothing |
| `shared/paths.ts` | node | `protocol` |
| `cli/` | node (zero-dep) | `protocol`, `shared/paths.ts` |
| `server/` | node | `protocol`, `shared`, `document`, `figure`, `diagram` |
| `web/` | browser | `protocol`, `shared/blocks.ts`, `shared/ui-spots.ts`, `document`, `figure`, `diagram` |

Unit tests mirror the tree in `tests/unit/<directory>/`; browser tests live in `tests/browser/`.

File names and imports:

- Lowercase, with dashes between words. Dots only for suffixes a tool requires: `.stylex.ts`, `.test.ts`, `.d.ts`.
- Name each file after the one thing it defines, as a noun: `tool-card.tsx` exports `ToolCard`. No bucket files such as `utils.ts`.
- Singular for one concept (`session.ts`), plural for a set of like things (`guides.ts`, `turns.ts`).
- Relative imports with `.ts`/`.tsx` extensions, no path aliases, no barrel files.

## Writing

- **Write simple, direct technical English.** No filler words, marketing tone, or dramatic contrasts. This covers code comments, commit messages, guides, and design docs.
- **Comments are short doc comments on files and declarations.** Each file starts with a `/** */` comment on what it holds, and key top-level functions, classes, and exported types have concise doc comments. Prefer clear naming over comments inside functions.
