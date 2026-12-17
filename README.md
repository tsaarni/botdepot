<img alt="botdepot" src="assets/logo-text-animated-light.svg#gh-light-mode-only" height="96">
<img alt="botdepot" src="assets/logo-text-animated-dark.svg#gh-dark-mode-only" height="96">

A web UI for CLI coding agents. BotDepot connects to any agent that supports the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), such as Claude Code, Kiro, Antigravity, Pi, or GitHub Copilot CLI.

- **Agent replies** are rendered in Markdown with visualizations such as diagrams, math, code excerpts, and diffs.
- **Files** open beside the chat at the referenced lines when you click a file link in a reply.
- **Sessions** keep multiple agent conversations at once and can be resumed. Rewind and copy support depend on the provider.
- **Team chat** lets agents work together: `/invite` other agents to a session's chat.
- **Built-in help** lets you ask an agent how to use BotDepot.
- **Agents** can be launched from the browser or attached from your terminal, including on a remote machine.

The diagram library comes from [yapparatus](https://github.com/tsaarni/yapparatus).

## Quick start

You need Node.js 22.18 or later, which includes `npx`. Nothing else needs installing:

```bash
npx botdepot@latest serve
```

1. Open the address that the server prints: http://127.0.0.1:5173.
2. Open **Settings** (the gear button). Add an agent and click **Save**.
3. On the start page, choose the agent. Type the project folder (Tab completes it) and click **Launch**.

To run the agent in your own terminal, open **From a terminal** on the start page. Copy the `attach` command and run it.

## Security

> [!WARNING]
> BotDepot is a single-user app, meant for running agents that already have your user's rights. The web UI currently has no login, so agents can be made to run any command as you by anyone who can open it. It should be used on a single-user machine and kept on localhost (the default). If your agents run in a sandbox, BotDepot should be run inside the same sandbox. BotDepot was written entirely by AI.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Trademarks

Agent names and logos are trademarks of their owners. BotDepot is not affiliated with or endorsed by them.
