<img alt="botdepot" src="assets/logo-text-animated-light.svg#gh-light-mode-only" height="96">
<img alt="botdepot" src="assets/logo-text-animated-dark.svg#gh-dark-mode-only" height="96">

A web UI for CLI coding agents. Use Claude Code, Kiro, Antigravity, or Pi in your browser.

- **Agent replies**: rendered Markdown that can contain visualizations, such as diagrams, math, code excerpts, and diffs.
- **File viewer**: click a file link in a reply, and the file opens next to the chat at the right lines.
- **Sessions**: run many agents at the same time. Continue old sessions. Go back to an earlier point, or start a copy of a session.
- **Built-in help**: ask the agent how to use BotDepot.
- **Launch or attach**: start agents from the browser, or in your own terminal with `botdepot attach`. The agent can run on remote machine.

Agents connect with the [Agent Client Protocol](https://agentclientprotocol.com). The diagram library comes from [yapparatus](https://github.com/tsaarni/yapparatus).

## Quick start

You need Node.js 22.18 or later.

```bash
npm install -g botdepot@alpha    # alpha releases for now; run again to upgrade
botdepot serve
```

To try it without installing, run `npx botdepot@alpha serve`. Then use `npx botdepot@alpha` instead of `botdepot` in all commands.

1. Open the address that the server prints: http://127.0.0.1:5173.
2. Open **Settings** (the gear button). Add an agent and click **Save**.
3. On the start page, choose the agent. Type the project folder (Tab completes it) and click **Launch**.

To run the agent in your own terminal, open **From a terminal** on the start page. Copy the `botdepot attach` command and run it.

## Security

> [!WARNING]
> The web UI has no login. Anyone who can open it can make the agents run any command, as the user who runs the server. By default, the server listens only on localhost.
>
> Diagrams are JavaScript code that the server runs to render them. The code can do anything the server's user can.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
