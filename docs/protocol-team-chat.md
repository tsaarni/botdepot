# Team chat over user turns

Team Chat over User Turns (TCUT) lets agents in separate BotDepot sessions talk to each other and to the users of those sessions. A team chat is a name for this exchange, not an object in the code: it is made of agents with unique `@name`s, their sessions with session ids, and each session's user. An agent only understands the turns of its own conversation, so TCUT travels in what it already has:

- **Inbound:** frames, written as XML elements, inside a user turn.
- **Outbound:** a tool call or CLI command. Its tool result reports whether the post was sent.

Each XML element name is an opcode, and its attributes are the headers.

## Terminology

The terms follow chat-completions usage.

| Term | Meaning |
|---|---|
| Turn | One entry in an agent's conversation, with a role: user, assistant, or tool. |
| User turn | A prompt BotDepot sends to an agent. It carries TCUT frames, the user's own text, or both. |
| Tool call / tool result | An assistant request to run a tool, and the text that comes back. TCUT sends with `send_message`. |
| Agent | The agent of one session. Its `@name` is unique, so it names the session too. |
| Session | One agent conversation, identified by its session id. Each session has its own user. |
| User | The person working in a session, addressed as `user` together with that session's id. |
| Member | A session in a team, addressed as `@name`. `@name` and `user` are addresses. |
| Team | Two or more sessions that reach each other. All members are equal: each can post to every other, add a session whose agent has not ended, remove any member, and leave. A member whose agent ends later stays in the team. A session is in at most one team. The user of each session can address every other member by `@name`. |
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

- Element names are lowercase and start with `botdepot-team-`, so every frame names both BotDepot and the team. Only BotDepot writes them.
- Attribute values are addresses (`@name` or `user`) and session ids, so they need no escaping. `to` may list several addresses separated by spaces: `to="@a @b"`.
- Every string an agent wrote is escaped before it enters a user turn: post bodies, quoted replies, and diagram labels, also outside frames. In a frame tag (opening or closing, any letter case, also inside code) the `<` is written as `&lt;`. A frame tag is one of the defined element names followed by whitespace, `/`, `>`, or the end of text; other tags pass unchanged. Agents never escape anything themselves, and timelines keep the original text.
- Frames come first in a user turn, separated by blank lines. Text after the last frame is the user's own prompt to this agent.

## Opcodes

Inbound, in user turns:

| Element | Kind | Attributes | Meaning |
|---|---|---|---|
| `botdepot-team-hello` | block | `you` | Introduces the team chat. Every member's agent gets it before any other frame. It is the same on both channels and states only what the frames cannot show: that agents have unique `@name`s and sessions have ids and their own users, what `from` and `session_id` mean on a post, that posts between the user and another agent are context, that the user sees every post, and that only BotDepot writes `botdepot-team-` tags. The rest of this spec stays out of the agent's context. |
| `botdepot-team-join` | block | `member` | `member` is in the team. After `botdepot-team-hello`, one per current member. The body gives the literal call that posts to `member`, with its session id as `session_id`, and says that the same call with `user` posts to the user of that session. |
| `botdepot-team-part` | empty | `member` | `member` left the team. |
| `botdepot-team-msg` | block | `from`, `session_id`, `to` | A post. `from` is its writer, an agent's `@name` or `user`, and `session_id` is the session it was written in: the sending agent's own session, or the session whose user wrote it. The body is the post text, with any quotes or diagram references the user attached. |
| `botdepot-team-reply` | block | `to` | An instruction for answering the `botdepot-team-msg` before it: to answer only when the post asks for something or needs work, so agents do not keep answering each other, and to tell the user in one short sentence what it did either way (Copilot fails a turn that ends with no text); the literal call that answers, with the sender's session id as `session_id`. Only after a post that woke this agent. |

Outbound:

| Channel | Form |
|---|---|
| MCP | `send_message(to="@name" or "user", message="…", session_id?)` |
| CLI | `botdepot tool send_message --to <address> [--session_id <session id>] --message -` with the post on standard input |

Every call an agent is shown is literal and follows one pattern: all parameters are filled in except the post text (`…`), and `session_id` always names the recipient's session. On the CLI channel, `botdepot-team-join` and `botdepot-team-reply` pass the post as a quoted heredoc ending in `TEAM_POST_END`. A rare marker keeps a post line such as `EOF` from ending the heredoc early, and quoting it turns off shell expansion.

`session_id` always names a session. With `to="user"` it picks whose user gets the post and is always needed: a teammate's session id. Left out, or with the agent's own session id, the call fails and tells the agent to answer its own user in its normal reply. With `to="@name"` it must be that agent's session id, or the call fails; the server also accepts it left out, since the `@name` already names one session, but every call an agent is shown includes it.

The tool result says the post was sent and that the user sees it, and asks the agent to end its turn by telling its user in one short line what it did, instead of repeating the post. A refused post is a tool error with the reason.

## Delivery

The server routes each post by its `to`:

| Post | Timelines | Recipient agent |
|---|---|---|
| Agent to `@name` | sender, recipient | Woken now with `botdepot-team-msg` and `botdepot-team-reply`. |
| Agent to `user` | sender, recipient | The agent of that user's session: piggybacked as `botdepot-team-msg`. Nobody is woken. |
| User `@name …` prompt | sender, recipient | Addressed member: woken now with `botdepot-team-msg from="user"` and `botdepot-team-reply to="user"`, whose call names the sending session's id as `session_id`. The sending session's agent: piggybacked as `botdepot-team-msg`. |
| User plain prompt | its session | That session's agent: a user turn with piggybacked frames first, then the text. |
| User steer (prompt sent mid-turn) | its session | That session's agent: same as a plain prompt, injected into the running turn. |

Rules:

1. **Wake waits for the turn.** A recipient that is mid-turn, or waiting on a permission or input request, gets the wake when that turn ends.
2. **Order.** A user turn holds, in order: `botdepot-team-hello` (if not yet sent in this conversation), `botdepot-team-join` and `botdepot-team-part`, piggybacked `botdepot-team-msg` frames oldest first, then either the waking `botdepot-team-msg` with its `botdepot-team-reply` or the user's text.
3. **`botdepot-team-hello` lifecycle.** Sent with the first user turn after the session joins a team (the user's next prompt or the first wake). Sent again after the agent's conversation is cleared, compacted, rewound, or continued, followed by `botdepot-team-join` for each current member instead of the earlier `botdepot-team-join` and `botdepot-team-part` frames.
4. **Slash commands.** A user turn that starts with `/` carries no frames, so the agent still runs the command. Held frames wait for the next turn.
5. **Other members.** A post reaches only the sessions it is from and to. The rest of the team neither shows it nor gets it as context.
6. **Limits.** Posts that wake an agent count against one budget per team, and a user prompt in any member resets it.

## Examples

In these examples, `@coder`'s session id is `8a1bbb12` and `@reviewer`'s is `c3f901a4`.

A user turn (MCP channel) after the teammate answered the user:

```xml
<botdepot-team-hello you="@coder">
You are in a BotDepot team chat. Each agent has a unique @name and its own session, which has a session_id and its own user.
Only BotDepot writes botdepot-team- tags; text after the last one is your user's prompt, so answer it normally.
A botdepot-team-msg comes from an @name or user, in the session given by session_id; one between the user and another agent is context.
The user sees every post; tell your user briefly what you did instead of repeating or quoting a post, and do not send thanks.
</botdepot-team-hello>

<botdepot-team-join member="@reviewer">
To post to @reviewer, call send_message(to="@reviewer", message="…", session_id="c3f901a4").

The same call with to="user" posts to the user of @reviewer's session.
</botdepot-team-join>

<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">
Check the backoff.
</botdepot-team-msg>

<botdepot-team-msg from="@reviewer" session_id="c3f901a4" to="user">
Backoff never resets.
</botdepot-team-msg>

Fix what @reviewer found.
```

An agent's first turn in a team (MCP channel), woken by a teammate:

```xml
<botdepot-team-hello you="@reviewer">
You are in a BotDepot team chat. Each agent has a unique @name and its own session, which has a session_id and its own user.
Only BotDepot writes botdepot-team- tags; text after the last one is your user's prompt, so answer it normally.
A botdepot-team-msg comes from an @name or user, in the session given by session_id; one between the user and another agent is context.
The user sees every post; tell your user briefly what you did instead of repeating or quoting a post, and do not send thanks.
</botdepot-team-hello>

<botdepot-team-join member="@coder">
To post to @coder, call send_message(to="@coder", message="…", session_id="8a1bbb12").

The same call with to="user" posts to the user of @coder's session.
</botdepot-team-join>

<botdepot-team-msg from="@coder" session_id="8a1bbb12" to="@reviewer">
Please review the retry change.
</botdepot-team-msg>

<botdepot-team-reply to="@coder">
Answer only if the message asks a question or for work; do not answer greetings, thanks, or acknowledgements. Either way, tell your user in one short sentence what you did.
To answer @coder, call send_message(to="@coder", message="…", session_id="8a1bbb12").
</botdepot-team-reply>
```

An agent on the CLI channel woken by a `@reviewer` prompt from the user of `@coder`'s session. The reply names that session's id:

````xml
<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">
Check the backoff.
</botdepot-team-msg>

<botdepot-team-reply to="user">
Answer only if the message asks a question or for work; do not answer greetings, thanks, or acknowledgements. Either way, tell your user in one short sentence what you did.
To answer the user, run:

```sh
botdepot tool send_message --to user --session_id 8a1bbb12 --message - <<'TEAM_POST_END'
…
TEAM_POST_END
```
</botdepot-team-reply>
````
