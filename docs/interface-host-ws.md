# /ws/host

The session's host file channel: the server reads, writes, and deletes files on the machine where the agent runs, through its `botdepot attach`. Only attached sessions open it.

- **Who:** `botdepot attach` connects; the server sends the requests.
- **Auth:** bearer token, and `X-Botdepot-Session: <session id>` of an existing session (`401`, `400`, `404` on the upgrade).
- **Framing:** JSON request and response by `id`. An `fs.read` or `git.show` result comes as a binary message: a 4-byte header length, the JSON header, then the file bytes. Types: `src/protocol/ws-host.ts`.

| Method | Params | Result | Used by |
|---|---|---|---|
| `fs.stat` | `path` | resolved and display path, file or directory, size, mtime | file viewer |
| `fs.read` | `path`, `maxBytes` | the bytes, with resolved and display path, size, mtime | file viewer, raw files, excerpts in replies, export, file artifacts |
| `fs.readdir` | `path` | entries: name, path, directory or not, size | file viewer folders |
| `git.show` | `path`, `rev`, `maxBytes` | the bytes at commit `rev`, with resolved and display path, size, and `revision`: the revision asked for, full and short commit, branches pointing at it | file viewer, raw files, excerpts, and export for `?rev=` links |
| `git.revision` | `path`, `rev`, `mergeWith` | the commit `rev` names in the repository holding `path`, or the merge base of `rev` and `mergeWith`: the revision asked for, full and short commit, branches pointing at it, the repository's top directory, and the path in it | file viewer and excerpts for `?diff=` links, source links of exported sites |
| `fs.write` | `path`, `data` (base64) | resolved and display path, size | saving a diagram picture into the workspace, exports; creates parent directories and overwrites |
| `fs.remove` | `root`, `path` | resolved and display path | exporting documents into a folder with an earlier export; deletes one file, and the directories below `root` that are then empty |

Paths are absolute or relative to the session's `cwd`, and may leave it. Reads and writes are capped at 10 MB. For `fs.remove`, `path` is relative to `root`: the host refuses with `BAD_REQUEST` a path that is absolute or has `..`, one with a symbolic link below `root`, and anything but a regular file. Errors carry a `code`: `ENOENT`, `EACCES`, `EPERM`, `EISDIR`, `FILE_TOO_LARGE`, `BAD_REQUEST`, `METHOD_NOT_FOUND` (an older `botdepot attach`); for `git.show` and `git.revision` also `BAD_REVISION` (empty, starting with `-`, or holding whitespace, `:`, or `..`), `NOT_IN_REPO`, `REV_NOT_FOUND` (not fetched), `MERGE_BASE_NOT_FOUND` (no shared commit, such as in a shallow clone), `GIT_NOT_FOUND`, `GIT_ERROR`, and `GIT_TIMEOUT` (5 seconds).

`git.show` runs `git` without a shell in the repository that holds `path` (a submodule's own), which need not exist on disk. It reads the stored blob with `git cat-file`, so no filters, `textconv`, or external diff drivers run. The server adds `HOST_DISCONNECTED`, `HOST_SEND_ERROR`, and `HOST_TIMEOUT`.
