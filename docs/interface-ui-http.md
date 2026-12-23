# Web UI over HTTP

The app page, the login, and the `/api/*` routes the web UI calls besides `/ws/ui`.

- **Who:** the browser app.
- **Auth:** the login cookie, with the checks below, or the bearer token, without them: the checks guard the cookie, which a browser sends on its own. Without either: `401`.
- **Checks:** `Host`: a loopback listener answers only loopback names, against DNS rebinding. `Origin`, when sent, must be this server exactly. JSON routes need `X-Botdepot-UI: 1` and, when the browser sends it, `Sec-Fetch-Site` `same-origin` or `none`. Raw routes, which pages load as images, frames, and downloads, need `Sec-Fetch-Site: same-origin`; a browser that sends none is refused. A failed check: `403`.
- **Framing:** HTTP; JSON bodies unless noted. Types: `src/protocol/rest-api.ts`.

## Page and login

`src/server/http/browser-login.ts`. Scripts, styles, and other assets need no login.

| Request | Answer |
|---|---|
| Page load with `?token=<auth.token>` | Sets the login cookie, `303` to the same URL without the token. |
| Page load with a wrong token, or without the cookie | `401` and a page asking for the login link. |
| Any page or asset under a refused `Host` | `403`. |
| Page load with the cookie | The app. |

The cookie, `botdepot-session-<port>`, holds an HMAC of `auth.token`: `HttpOnly`, `SameSite=Lax`, 400 days, `Secure` over HTTPS.

## Settings and launch

| Route | Kind | Meaning |
|---|---|---|
| `GET /api/settings` | JSON | The `config.yaml` settings the Settings page edits, the built-in agents, the agent instructions, whether a restart is pending. |
| `PUT /api/settings` | JSON | Write the settings to `config.yaml` and apply what applies without a restart. |
| `GET /api/dirs?path=<dir>` | JSON | Subdirectories of a server-host directory, for launch completion. Needs `launch.enabled`. |

## Animations

| Route | Kind | Meaning |
|---|---|---|
| `GET /api/animation-frame` | raw | The fixed page an animation runs in, from `src/server/http/animation-frame/`. It has the headers of an HTML preview, so it cannot call BotDepot. |

The app loads it in a frame with `sandbox="allow-scripts"` and talks to it by `postMessage`. The app sends the scene (script, icons, diagram, size, theme), the step to show, and the option picked. The frame sends the messages in `src/web/ui/diagram/animation-messages.ts`, which the app checks and shows only as text.

## Sessions

Under `/api/sessions/<id>/`. File paths resolve on the session's host, through `/ws/host` for attached sessions (`docs/interface-host-ws.md`).

| Route | Kind | Meaning |
|---|---|---|
| `POST attachments` | JSON | Store a prompt attachment; the body is the file, `Content-Type` one the agent accepts. Answers its id. |
| `GET attachments/<file>` | raw | An attachment's bytes. |
| `GET file?path=&start=&end=&rev=&diff=` | JSON | A workspace file for the file viewer: highlighted code, Markdown, patch, HTML, media, directory listing, or binary info. With `rev`, the file as it is at that git commit, with `revision` set (`400` for an unsafe revision, `404` when it is not fetched). With `diff` (`A...B` from their merge base, `A..B`, or `A` to the file on disk), the whole newer side as code with each line's `change`, and removed lines numbered 0 between them, with `diff` set; `start` and `end` are the newer side's lines. |
| `GET file/raw?path=&rev=` | raw | A workspace file's bytes, for images, media, PDF and HTML previews; at commit `rev` when given. HTML runs its scripts sandboxed without same-origin, and loads only scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs. |
| `POST diff` | JSON | Highlight a tool call's diff: `path`, `oldText`, `newText`. |
| `GET artifacts/<id>/data?rev=` | raw | A file artifact's stored copy. HTML opens sandboxed without same-origin, so its page cannot call BotDepot. |
| `GET artifacts/<id>/view?start=&end=` | JSON | A file artifact for the file viewer. |
| `GET conversations` | JSON | The earlier conversations `/clear` archived, newest first: title, first prompt, times, prompts, cost, whether it can be resumed, log size. |
| `GET conversations/<id>` | JSON | An earlier conversation's timeline, `{ items }`, to read. |
| `GET export?theme=&diagramFormat=&steps=` | raw | The session as `<slug>.md`, or `<slug>.zip` holding a `<slug>/` folder with the Markdown and its files named `<slug>_<name>`. |

## Outbound

| Request | From | Meaning |
|---|---|---|
| `GET https://registry.npmjs.org/botdepot` | browser | The About dialog's update check. |
| Images in replies | browser | Load from any site. |
| Scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs | browser | An animation loads GSAP from jsDelivr when it comes into view; animations and HTML previews load the libraries they name. |
