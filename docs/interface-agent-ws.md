# /ws/agent

The agent's ACP stream: `botdepot attach` starts the agent and relays its stdio to the server, which speaks ACP to it.

- **Who:** `botdepot attach` connects.
- **Auth:** bearer token. Missing or wrong: `401` on the upgrade.
- **Framing:** JSON text messages. Types: `src/protocol/ws-agent.ts`.

## Handshake

| Message | Direction | Meaning |
|---|---|---|
| `attach` | attach → server | New session: host id, hostname, OS, home dir, `cwd`, agent command and args, the CLI script path. `continue` reopens an ended session. |
| `attached` | server → attach | The session id and its web UI URL. |
| `ready` | attach → server | The agent is running and its pipes are wired; the server starts ACP. |
| `resume` | attach → server | Reconnect to a session after a dropped socket, with the last data frame received. |
| `resumed` | server → attach | The server's last data frame received; both sides replay what the other missed. |

Close codes: `1008` bad handshake, `4404` session not resumable, `4409` no session to continue.

## Stream

| Frame | Meaning |
|---|---|
| `data` | One ACP JSON-RPC line, with a sequence number. Kept until acknowledged (the newest 1024). |
| `ack` | The peer has every `data` frame up to `seq`. |

Both sides ping every 15 seconds and drop the socket when the peer stops answering; `botdepot attach` then resumes.
