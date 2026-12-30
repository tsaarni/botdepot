# AGENTS.md

## Docs to keep in sync

- `src/server/prompts/guides/<audience>-<topic>.mdx`: guides, named by who they are written for. `agent-*` tells agents how to write replies and documents; `user-*` is the user manual, which agents also read to answer questions, so it holds no instructions for agents: those go in `src/server/prompts/templates/answer-about-botdepot.md`, which agents get with each `user-*` guide. `src/server/prompts/templates/<name>.md`: prompts for `src/server/prompts/prompts.ts`.
- `docs/acp-capabilities-<agent>.md` and `docs/acp-methods.md`: ACP support by agent, verified per `docs/acp-probing.md` (`acp` of `lab/`).
- `docs/interface-<name>.md`: each network interface, and what submitted pages get (`interface-page.md`); update it with the protocol file, route, or source it names.
- `docs/format-<name>.md`: what a session stores; update it with the stored types.
- `docs/protocol-<name>.md`: messages and their rules, independent of the connection that carries them; update it with the types that define them.
- When a change alters what agents write or submit, update its guide and `src/server/prompts/templates/instructions.md`.
- When a change alters user-visible behavior (UI, completion, shortcuts, settings, slash commands, CLI, export), update the matching `user-*` guide and link each spot in `src/shared/ui-spots.ts` from `user-manual.mdx`. Skip minor visual or internal tweaks.
- Manual pages describe generic behavior and never name agents; what differs by agent goes in `user-agent-differences.mdx`. `user-settings.mdx` says what can be set and how; every risk and protection goes in `user-architecture.mdx`.
- Guides never name MCP tools or agent CLI commands; only `instructions.md` does. `user-*` guides may name commands users run (`botdepot attach`).

## Engineering

- No backwards compatibility: change internal APIs and message shapes freely and update every caller in the same change. One way to do each thing.
- Add a test only for behavior likely to break and costly to miss. Browser tests only for core end-to-end flows no unit test can cover: extend an existing flow, wait on fixed mock-agent reply text, keep the suite under 30 seconds.
- Done means `pnpm verify`, `pnpm test`, and `pnpm build` pass.
- Run browser tests only via `pnpm test:browser`; never start `tests/harness/test-server.ts` by hand. To test against `pnpm dev`, use `pnpm mock-agent <preset>`, then `pnpm mock-agent clean`.
- To find out how something looks or behaves, write a short script against `lab/`, and read `lab/SKILL.md` first. A script can combine all of it:

  | To | Use |
  |---|---|
  | See or measure a UI change, also in the middle of a turn | `lab.launch("mock")`, `lab.open`, `lab.look`, `lab.screenshot`. Show the user the picture, for a change one before and one after |
  | See all components, or draw a mockup of something new | `gallery`, `mockup` |
  | See whether agents understand a prompt, guide, or tool | `lab.launch("claude", { model: "haiku" })`. Costs money: only when the user asked |
  | See a change to the diagram compiler | `diagram`, and the free eval `layout` before and after a change to placement or routing |
  | Learn how an agent speaks ACP | `acp` |
  | See whether a change makes the web UI faster or slower | `speed`, on one of the user's long sessions |
  | Measure quality over many cases | `lab/evals/`. Those that call models cost money: only when the user asked |

  Build new development tools as functions there, never as a command or a script of their own.
- Only `src/server/agent/` knows ACP: its `acp-*.ts` files and the agent extensions. Other code uses the types in `agent/agent.ts` and gates on `AgentFeatures`, never on agent names or protocol versions.

## Code layout

Each directory targets one runtime. Keep imports, type-only ones included, within this table; share Node and browser code through a pure module.

| Directory / File | Runtime | May import |
|---|---|---|
| `protocol/`, `document/`, `figure/` | pure | nothing |
| `diagram-next/` (JSON diagrams) | pure | `figure` |
| `shared/paths.ts`, `shared/host-fs.ts` | node | `protocol` |
| other `shared/` files | pure | each other, `protocol`, `package.json` |
| `cli/` | node, built-ins only (bundled into a standalone Node 22+ `dist/cli.js`) | `protocol`, `shared/paths.ts`, `shared/host-fs.ts` |
| `server/` | node | `protocol`, `shared`, `document`, `figure`, `diagram-next` |
| `web/` | browser | `protocol`, the pure `shared/` files, `document`, `figure`, `diagram-next` |

- `src/server/` has these folders, the highest first. A folder uses only folders below it, and `.vibekill.yaml` says which:
  1. `http/`: the listener, login, request checks, API routes, sockets, settings, and the entry of the server bundle (`commands.ts`). It changes sessions only through `SessionHub` and `Session`.
  2. `sessions/`: `SessionHub`, `Session`, team chat, the tools agents call, and the session export. Nothing here sees an HTTP request.
  3. `conversation/`: the current conversation (`Conversation`, which live sessions and replay both change), the session log and its replay, earlier conversations, and prompt history.
  4. `documents/`: Markdown, highlighting, diagrams, pictures, file views, and the document check.
  5. `agent/`: the agent interface (`agent.ts`), the ACP code behind it, and the transports and commands that run agents.
  6. `prompts/`: the text agents read: `guides/`, `skills/`, and prompt `templates/`.
  7. `base/`: the configuration, stored files, and files on a session's host.
- One concept per file, named after it, lowercase with dashes. Small related functions share one module (`format.ts`, `keys.ts`) instead of a file each. No `utils`, catch-all files, or barrels.
- `src/web/` has six layers, and `document-page/` beside them. A layer uses only the layers below it, and `ui/` and `data/` never use each other:
  1. `app/`: the shell and entry point. Only `app/` imports features.
  2. `features/<name>/`: one big part of the UI each: `composer/`, `timeline/`, `dock/`, `sessions/`, `start/`, `settings/`, `viewer/` (the file drawer), `files/` (the list that opens files), `search/` (the search over conversations). A feature folder holds code that only it and `app/` use; features never import each other.
  3. `views/<subject>/`: what several features show, by subject: `code/` (code, diffs, and excerpts), `diagram/`, `markdown/` (Markdown rendering), `completion/`, `quoting/`, `session/` (agents and sessions). Views use no other views, except that `markdown/` uses `code/` and `diagram/`, and `completion/` uses `session/`.
  4. `ui/`: the UI kit: buttons, fields, menus, popovers, badges. It knows nothing about sessions, files, or agents, and imports only `base/`.
  5. `data/`: what the views show, without drawing it: `state/` (stores and saved preferences), `files/` (file links, fetching, and history), and modules for attachments, conversations, prompt references, agents, and shell commands.
  6. `base/`: building blocks without components: `editing/` (text field editing), `style/` (theme and shared looks), and modules for keys, formatting, scrolling, and small hooks.
- A new component goes to `ui/` if it knows nothing about BotDepot, to `views/<subject>/` if several features show it, and else to its feature.
- `src/web/document-page/` renders a document as static HTML in Node, from `views/`, `ui/`, `data/`, and `base/`. It builds to `dist/document-page/`, which `src/server/documents/page-renderer.ts` loads by path. What it renders must load without a browser: no browser globals at import, and a server snapshot in each `useSyncExternalStore`. `StaticPageContext` tells a component that React will not run on the page. The page shows everything without scripts; `behaviors/` holds the plain scripts, one per kind of element, that then make diagrams, charts, code cards, and the menu, contents, search, and theme of a site work. They set the attributes the app's components render, so one set of styles serves both.
- `.vibekill.yaml` lists which folders may import which, for `vibekill`. When you add a folder or allow a new import, update it and this section.

## Web UI

- StyleX: longhand properties only; shorthands with theme variables are dropped silently. Use `styled("name", ...)` from `src/web/base/style/styled.ts` for semantic classes (`stylex.props()` overwrites `className`). Use tokens from `theme.stylex.ts`, never literal colors or sizes; `borderControl` for control edges, `border` for dividers. No global CSS.
- When you add a component to `ui/` or `views/`, or change its props or states, update its story in `lab/gallery/stories/`.
- Reuse the components of `src/web/ui/`, such as `Breakout` and `AppIcon`, and `base/style/looks.ts` before adding styles. Pair status color with an icon or text.
- Name the options of components alike:
  - A control has `value` (`checked` when it is on or off) and `onChange(value)`. A choice also has `options`, each with `value` and `label`, and is generic over its values, so callers convert nothing.
  - A menu item has `onSelect`.
  - `label` is the name for screen readers when no visible element gives one. A row with a visible label passes its control the `FieldProps` of `ui/control-props.ts` instead.
- React: keep fast-changing state in leaf components, and per-artifact updates in `artifactStore`, so a redraw re-renders only its diagram.
- Server and session state live in module stores in `state/` (`session-store.ts`), read through hooks that select a slice. Components read them directly instead of taking them as props from `app/`.

## Security boundaries

- The auth token, generated TLS key, and `server.json` are written `0600`.
- Trust model: the login cookie or the bearer token gives the rights of the user agents run as, with no per-route limits. File paths may leave `session.cwd`; only `launch.enabled` gates launching agents and `/api/dirs`. Keep the settings-page and log warnings for plain HTTP on a non-loopback address.
- Every browser-facing route needs the bearer token, or the login cookie plus the `Host` and `Origin` checks (`docs/interface-ui-http.md`). Vite's `server.allowedHosts` follows the same `Host` rule.
- The CLI checks the pinned certificate fingerprint before sending the token over HTTPS, and warns for non-loopback hosts over plain HTTP.
- `botdepot serve` sends the app page a Content-Security-Policy (`appContentSecurityPolicy` in `src/server/http/serve.ts`); `pnpm dev` and the browser tests do not. A feature that loads from or connects to another site, or uses `blob:` or workers, needs a matching directive and a check with `botdepot serve`.

## Writing

- Simple, direct technical English in code comments, commits, guides, and docs. No filler, marketing tone, em dashes, or "not X, but Y" contrasts.
- Headings: short, in sentence case, the key word first, never a question. A noun phrase for a topic ("Stored data"), a verb for a task ("Rotate the token"). Name the subject itself ("Record fields"), without a teaser or a clause ("Fields that change", "X, step by step").
- Start each file with a short `/** */` on what it holds. Doc-comment exported types and non-trivial functions from the caller's view (side effects, failures, defaults, units, what empty means) unless the signature says it all. Inside functions, comment only the why, a quirk, an invariant, or a required order.
- Commits are a short title with no description. When a change is done, offer to commit and suggest the title.
