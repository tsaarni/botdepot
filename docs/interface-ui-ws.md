# /ws/ui

The web UI's live connection: the session list, timelines, prompts, permissions, and launches.

- **Who:** the browser app. Scripts that drive the UI (`pnpm mock-agent`, `lab/`) connect the same way.
- **Auth:** the login cookie, with the browser checks of `docs/interface-ui-http.md` (`Host`, exact `Origin`, `Sec-Fetch-Site`; `403`), or the bearer token, without them. Without either: `401`.
- **Framing:** JSON text messages with a `type`. Types: `src/protocol/ws-ui.ts`.

## Server → browser

| Message | Meaning |
|---|---|
| `server.info` | Attach command values, launchable agents, UI settings, the user's team chat name. Sent on connect and when they change. |
| `session.list` | Every session's info. Sent on connect and when sessions are deleted, then with their ids in `deleted`. |
| `session.info` | One session's info changed: status, title, team members. |
| `session.data` | The subscribed session: the newest turns of its timeline, artifacts, live state. See [Timeline window](#timeline-window). |
| `session.not_found` | The subscribed session does not exist. |
| `session.patch` | Part of a session's live state changed: options, commands, usage, quota, queue, permission and input requests, plans, earlier conversations' count and size. |
| `timeline.replaced` | `/clear` or Resume switched to another conversation; holds the newest turns of the new timeline; plans and usage are dropped. |
| `timeline.earlier` | The answer to `timeline.load`: the turns before the item `before`. |
| `session.rewound` | A rewind dropped a prompt and everything after it. The prompt may be in a turn the browser has not loaded; the browser then subscribes again. |
| `session.launched`, `launch.failed` | The answer to this browser's launch or continue. |
| `timeline.add` | A new timeline item. It shows before the item `beforeId`, else last. |
| `timeline.update` | A timeline item changed. The browser ignores one it has not loaded. |
| `timeline.delta` | Text appended to a streaming reply or thought, with the item's kind. |
| `timeline.block` | The compiled block count of a reply or a notice's details, and a new or changed block as a data tree. While a reply streams, the server compiles it whole, the growing block too, at most every 50 ms. |
| `timeline.diffs` | The highlighted diffs of a tool call. The timeline first shows an edit without its lines; the server highlights them in the background, one tool call at a time. The texts an agent reported are never sent. |
| `artifact.upsert` | An artifact was added or revised. |

## Timeline window

A browser gets about the newest 250 items of a timeline, more when the turn they start in is longer, and loads earlier ones on demand (`src/server/conversation/timeline-window.ts`).

- `session.data`, `timeline.replaced`, and `timeline.earlier` hold `items`, whole turns, and `unloadedTurns`: the id, label, time, and mark of each turn before them.
- The server formats the replies in `items` before it sends them, and highlights their diffs after.
- An answer to `timeline.load` for an item that is gone is empty. One for an `until` that is not in the timeline has no `items`.

## Browser → server

| Message | Meaning |
|---|---|
| `session.subscribe` | Follow one session, or none. `until` lists turns and items that `session.data` must reach back to: what the browser had loaded, where the reader was, the prompt being edited. |
| `timeline.load` | Ask for the turns before the item `before`, back at least to the turn or item `until`. |
| `session.launch` | Start a configured agent on the server host in a directory. Needs `launch.enabled`. With `teamWith`, the new session joins the team of that session. |
| `session.continue` | Continue an ended session, or start a copy's first agent. |
| `session.terminate` | End the agent, keep the session. |
| `session.copy`, `session.rename` | Copy a session up to its newest reply; rename it. |
| `team.add`, `team.remove` | Put another session in one team with this one; take one out, or leave with the session's own id. |
| `sessions.delete`, `sessions.clear_ended` | Delete sessions and their files. |
| `prompt.send` | Send a prompt with attachments and references; `steer` sends it into the running turn. |
| `prompt.steer`, `prompt.dequeue`, `prompt.cancel` | Steer or drop a queued prompt; stop the turn. |
| `conversations.delete` | Delete earlier conversations (all without `conversationIds`), with the attachments and artifacts only they use. |
| `conversation.resume` | Switch the agent back to an earlier conversation; the current one is archived. Needs an agent that can reopen sessions. |
| `prompt.rewind`, `prompt.edit` | Drop a prompt and what follows; replace it with a new one. |
| `config.set`, `config.default` | Set a session option (model, mode); pin or unpin its default for the agent. |
| `quota.refresh` | Ask the agent for the account's usage limits. |
| `permission.respond`, `elicitation.respond` | Answer the agent's permission request or input form. |
