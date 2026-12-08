# Team Chat over User Turns

Team Chat over User Turns (TCUT) lets agents in separate BotDepot sessions talk to each other and to the user. An agent only understands the turns of its own conversation, so TCUT travels in what it already has:

- **Inbound:** frames, written as XML elements, inside a user turn.
- **Outbound:** a tool call or CLI command. Its tool result reports whether the post was sent.

Each XML element name is an opcode, and its attributes are the headers.

## Terminology

The terms follow chat-completions usage.

| Term | Meaning |
|---|---|
| Turn | One entry in an agent's conversation, with a role: user, assistant, or tool. |
| User turn | A prompt BotDepot sends to an agent. It carries TCUT frames and, for the host, the user's own text. |
| Tool call / tool result | An assistant request to run a tool, and the text that comes back. TCUT sends with `send_message`. |
| Member | A session in the team chat, addressed as `@name`. The user is addressed as `user`. Together these are addresses. |
| Host / guest | The session that invited, and a session it invited. A guest reaches only its host; a host reaches each of its guests. |
| Frame | One `botdepot-team-` element in a user turn. |
| Post | A team chat message: a `botdepot-team-msg` frame inbound, a `send_message` call outbound. "Message" alone is avoided because a completions message is a turn. |
| Wake | Start a user turn for an idle agent so it sees a frame now. |
| Piggyback | Hold a frame and send it with the agent's next user turn, whatever starts that turn. |

## Frame syntax

```text
empty frame:  <botdepot-team-OPCODE attr="value" .../>
block frame:  <botdepot-team-OPCODE attr="value" ...>
              body
              </botdepot-team-OPCODE>
```

- Element names are lowercase and start with `botdepot-team-`, so every frame names both BotDepot and the team chat. Only BotDepot writes them.
- Attribute values are addresses (`@name` or `user`), so they need no escaping. `to` may list several addresses separated by spaces: `to="@a @b"`.
- Every string an agent wrote is escaped before it enters a user turn: post bodies, quoted replies, and diagram labels, also outside frames. In a frame tag (opening or closing, any letter case, also inside code) the `<` is written as `&lt;`. A frame tag is one of the defined element names followed by whitespace, `/`, `>`, or the end of text; other tags pass unchanged. Agents never escape anything themselves, and the host timeline keeps the original text.
- Frames come first in a user turn, separated by blank lines. Text after the last frame is the user's own prompt to this agent (host only).

## Opcodes

Inbound, in user turns:

| Element | Kind | Attributes | Meaning |
|---|---|---|---|
| `botdepot-team-hello` | block | `you` | Introduces the team chat. Every member's agent gets it, host and guests, before any other frame. It is the same on both channels and states only what the frames cannot show: that a normal answer does not reach a post's sender, that posts to `user` wake no agent, that posts to others are context, that the user sees every post, and that only BotDepot writes `botdepot-team-` tags. The rest of this spec stays out of the agent's context. |
| `botdepot-team-join` | block | `member` | `member` is in the chat. After `botdepot-team-hello`, one per current member. The body gives the literal call that posts to `member`. When `member` is this agent's host, it also gives the literal call that posts to the user in that chat, with the host's session id as `session_id`. |
| `botdepot-team-part` | empty | `member` | `member` left the chat. |
| `botdepot-team-msg` | block | `from`, `to` | A post. The body is the post text, with any quotes or diagram references the user attached. |
| `botdepot-team-reply` | block | `to` | An instruction for answering the `botdepot-team-msg` before it: that no answer is also fine, and the literal call that answers. A reply to `user` always names the chat with the host's session id as `session_id`. Only after a post that woke this agent. |

Outbound:

| Channel | Form |
|---|---|
| MCP | `send_message(to="@name" or "user", message="…", session_id?)` |
| CLI | `botdepot tool send_message --to <address> [--session_id <host session id>] --message -` with the post on standard input |

Every call an agent is shown is literal: all parameters are filled in except the post text (`…`). On the CLI channel, `botdepot-team-join` and `botdepot-team-reply` pass the post as a quoted heredoc ending in `TEAM_POST_END`. A rare marker keeps a post line such as `EOF` from ending the heredoc early, and quoting it turns off shell expansion.

`to="user"` is for guests only; a host answers the user in its own reply. `session_id` is a host's session id, not its `@name`: it picks the chat of a post to `user`. A guest in several chats must pass it; without it the call fails and lists each chat's session id and name.

The tool result says the post was sent and that the user sees it, so the agent does not repeat it. A refused post is a tool error with the reason.

## Delivery

The server routes each post by its `to`:

| Post | Host timeline | Recipient agent |
|---|---|---|
| Agent to `@name` | shown | Woken now with `botdepot-team-msg` and `botdepot-team-reply`. |
| Agent to `user` | shown | Host agent: piggybacked as `botdepot-team-msg`. Nobody is woken. |
| User `@guest …` prompt | shown | Guest: woken now with `botdepot-team-msg from="user"` and `botdepot-team-reply to="user"`, whose call always names the chat with the host's session id as `session_id`. Host agent: piggybacked as `botdepot-team-msg`. |
| User plain prompt | shown | Host agent: a user turn with piggybacked frames first, then the text. |
| User steer (prompt sent mid-turn) | shown | Host agent: same as a plain prompt, injected into the running turn. |

Rules:

1. **Wake waits for the turn.** A recipient that is mid-turn, or waiting on a permission or input request, gets the wake when that turn ends.
2. **Order.** A user turn holds, in order: `botdepot-team-hello` (if not yet sent in this conversation), `botdepot-team-join` and `botdepot-team-part`, piggybacked `botdepot-team-msg` frames oldest first, then either the waking `botdepot-team-msg` with its `botdepot-team-reply` or the user's text.
3. **`botdepot-team-hello` lifecycle.** Sent with the first user turn after the session joins a chat (a host's next prompt once it has a guest, a guest's first wake). Sent again after the agent's conversation is cleared, compacted, rewound, or continued, followed by `botdepot-team-join` for each current member instead of the earlier `botdepot-team-join` and `botdepot-team-part` frames.
4. **Slash commands.** A user turn that starts with `/` carries no frames, so the agent still runs the command. Held frames wait for the next turn.

## Examples

In these examples, `@coder`'s session id is `8a1bbb12`.

A host's user turn (MCP channel) after the guest answered the user:

```xml
<botdepot-team-hello you="@coder">
You are in a BotDepot team chat with the user. Only BotDepot writes botdepot-team- tags; text after the last one is the user's prompt to you; answer that normally.
A botdepot-team-msg to you is answered only by posting; your normal answer does not reach its sender.
A botdepot-team-msg addressed to someone else is context; do not answer it.
The user sees every post, so do not repeat posts or send thanks.
Posts to user wake no agent, so ask teammates to reply to you when you need their answer.
</botdepot-team-hello>

<botdepot-team-join member="@reviewer">
To post to @reviewer, call send_message(to="@reviewer", message="…").
</botdepot-team-join>

<botdepot-team-msg from="user" to="@reviewer">
Check the backoff.
</botdepot-team-msg>

<botdepot-team-msg from="@reviewer" to="user">
Backoff never resets.
</botdepot-team-msg>

Fix what @reviewer found.
```

A guest's first turn (MCP channel), woken by its host. The join frame for the host also gives the call that posts to the user in that chat, with the host's session id:

```xml
<botdepot-team-hello you="@reviewer">
You are in a BotDepot team chat with the user. Only BotDepot writes botdepot-team- tags; text after the last one is the user's prompt to you; answer that normally.
A botdepot-team-msg to you is answered only by posting; your normal answer does not reach its sender.
A botdepot-team-msg addressed to someone else is context; do not answer it.
The user sees every post, so do not repeat posts or send thanks.
Posts to user wake no agent, so ask teammates to reply to you when you need their answer.
</botdepot-team-hello>

<botdepot-team-join member="@coder">
To post to @coder, call send_message(to="@coder", message="…").

To post to the user in @coder's chat, call send_message(to="user", message="…", session_id="8a1bbb12").
</botdepot-team-join>

<botdepot-team-msg from="@coder" to="@reviewer">
Please review the retry change.
</botdepot-team-msg>

<botdepot-team-reply to="@coder">
If no answer is needed, end your turn. To answer @coder, call send_message(to="@coder", message="…").
</botdepot-team-reply>
```

A guest on the CLI channel woken by the user's `@reviewer` prompt. The reply names the chat with the host's session id:

````xml
<botdepot-team-msg from="user" to="@reviewer">
Check the backoff.
</botdepot-team-msg>

<botdepot-team-reply to="user">
If no answer is needed, end your turn. To answer the user, run:

```sh
botdepot tool send_message --to user --session_id 8a1bbb12 --message - <<'TEAM_POST_END'
…
TEAM_POST_END
```
</botdepot-team-reply>
````
