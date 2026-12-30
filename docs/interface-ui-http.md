# Web UI over HTTP

The app page, the login, and the `/api/*` routes the web UI calls besides `/ws/ui`.

- **Who:** the browser app.
- **Auth:** the login cookie, with the checks below, or the bearer token, without them: the checks guard the cookie, which a browser sends on its own. Without either: `401`.
- **Checks:** `Host`: a loopback listener answers only loopback names, against DNS rebinding. `Origin`, when sent, must be this server exactly. JSON routes need `X-Botdepot-UI: 1` and, when the browser sends it, `Sec-Fetch-Site` `same-origin` or `none`. Raw routes, which pages load as images, frames, and downloads, need `Sec-Fetch-Site: same-origin`; a browser that sends none is refused. A failed check: `403`.
- **Framing:** HTTP; JSON bodies unless noted. Types: `src/protocol/rest-api.ts`.

## Page and login

`src/server/http/browser-login.ts`. Scripts, styles, and other assets need the login too.

| Request | Answer |
|---|---|
| Page load with `?token=<auth.token>` | Sets the login cookie, `303` to the same URL without the token. |
| Page or asset with a wrong `?token=`, or without the cookie | `401` and a page asking for the login link. |
| Any page or asset under a refused `Host` | `403`. |
| Page load with the cookie | The app. |

The cookie, `botdepot-session-<port>`, holds an HMAC of `auth.token`: `HttpOnly`, `SameSite=Lax`, 400 days, `Secure` over HTTPS.

## Settings and launch

| Route | Kind | Meaning |
|---|---|---|
| `GET /api/settings` | JSON | The `config.yaml` settings the Settings page edits, the built-in agents, the agent instructions, whether a restart is pending. |
| `PUT /api/settings` | JSON | Write the settings to `config.yaml` and apply what applies without a restart. |
| `GET /api/dirs?path=<dir>` | JSON | Names of the subdirectories of a directory on the server's host, to complete the launch directory before a session exists. `path` is absolute or starts with `~/` (`400` otherwise); a directory that cannot be read lists nothing. Needs `launch.enabled` (`403` otherwise). In a session, `GET file` lists directories. |

## Search

| Route | Kind | Meaning |
|---|---|---|
| `GET /api/search?q=` | JSON | The timeline items that have all the words of `q`, in any order and case, as a `SearchResponse`. |

- **Searched:** prompts, replies, shell commands, and the paths of edited files, in the conversations of every session, also those from before `/clear`. Thoughts, tool output, and file contents are not.
- **Order:** the last active session first, in it the current conversation before the earlier ones, and in each the newest item first.
- **Limits:** `hits` has the newest 10 of a conversation. `total` counts all.
- **Cost:** there is no index. The server reads the log of an earlier conversation the first time a search needs it, and keeps its texts in memory. A closed request stops the search.

## Sessions

Under `/api/sessions/<id>/`. File paths resolve on the session's host, through `/ws/host` for attached sessions (`docs/interface-host-ws.md`).

Raw routes send the part of a file that a `Range` header asks for, so players can seek.

| Route | Kind | Meaning |
|---|---|---|
| `POST attachments` | JSON | Store a prompt attachment; the body is the file, `Content-Type` one the agent accepts. Answers its id. |
| `GET attachments/<file>` | raw | An attachment's bytes. |
| `GET file?path=&start=&end=&rev=&diff=` | JSON | A file or directory on the session's host, for the file viewer and the composer's path completion. See [File views](#file-views). |
| `GET file/raw?path=&rev=` | raw | A workspace file's bytes, for images, media, PDF and HTML previews; at commit `rev` when given. HTML runs its scripts sandboxed without same-origin, and loads only scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs. |
| `GET artifacts/<id>/data?rev=` | raw | A file artifact's stored copy. HTML opens sandboxed without same-origin, so its page cannot call BotDepot. It loads only what `file/raw` allows. |
| `GET artifacts/<id>/view?start=&end=` | JSON | A file artifact for the file viewer. |
| `GET conversations` | JSON | The earlier conversations `/clear` archived, newest first: title, first prompt, times, prompts, cost, whether it can be resumed, log size. |
| `GET conversations/<id>` | JSON | An earlier conversation's timeline, `{ items }`, to read. |
| `GET export?theme=&diagramFormat=&steps=` | raw | The session as `<slug>.md`, or `<slug>.zip` holding a `<slug>/` folder with the Markdown and its files named `<slug>_<name>`. |

### File views

`GET file` answers a `FileViewResponse`. A relative `path` starts at the session's directory. The `kind` field says what the path is:

- **File:** highlighted code, Markdown, a patch, HTML, media, or binary info.
- **File over a limit:** `binary` with a `reason`. The limit is 10 MB for HTML, images, PDF, and media, and 1 MB for text, excerpts, and diffs. Over 10 MB there is no `rawUrl`. HTML over 1 MB comes without `lines`. A diff with a side over 10 MB fails.
- **Directory:** `kind: "directory"` with `entries`, its files and subdirectories. The composer completes paths from them.

Two parameters show another version of a file:

- **`rev`:** the file as it is at that git commit, with `revision` set. `400` for an unsafe revision, `404` when it is not fetched.
- **`diff`:** the file's changes, with `diff` set: `A...B` from their merge base, `A..B`, or `A` to the file on disk. The whole newer side comes as code with each line's `change`, and removed lines are numbered 0 between them. `start` and `end` are the newer side's lines.

## Outbound

| Request | From | Meaning |
|---|---|---|
| `GET https://registry.npmjs.org/botdepot` | browser | The About dialog's update check. |
| Images in replies | browser | Load from any site. |
| Scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs | browser | HTML files in the file viewer load the libraries they name. |
