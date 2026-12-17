# /ws/host

The session's host file channel: the server reads and writes files on the machine where the agent runs, through its `botdepot attach`. Only attached sessions open it.

- **Who:** `botdepot attach` connects; the server sends the requests.
- **Auth:** bearer token, and `X-Botdepot-Session: <session id>` of an existing session (`401`, `400`, `404` on the upgrade).
- **Framing:** JSON request and response by `id`. An `fs.read` result comes as a binary message: a 4-byte header length, the JSON header, then the file bytes. Types: `src/protocol/ws-host.ts`.

| Method | Params | Result | Used by |
|---|---|---|---|
| `fs.stat` | `path` | resolved and display path, file or directory, size, mtime | file viewer |
| `fs.read` | `path`, `maxBytes` | the bytes, with resolved and display path, size, mtime | file viewer, raw files, excerpts in replies, export, file artifacts |
| `fs.readdir` | `path` | entries: name, path, directory or not, size | file viewer folders |
| `fs.write` | `path`, `data` (base64) | resolved and display path, size | saving a diagram picture into the workspace; creates parent directories and overwrites |

Paths are absolute or relative to the session's `cwd`, and may leave it. Reads and writes are capped at 10 MB. Errors carry a `code`: `ENOENT`, `EACCES`, `EPERM`, `EISDIR`, `FILE_TOO_LARGE`, `BAD_REQUEST`, `METHOD_NOT_FOUND` (an older `botdepot attach`). The server adds `HOST_DISCONNECTED`, `HOST_SEND_ERROR`, and `HOST_TIMEOUT`.
