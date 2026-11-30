# botdepot

Local web UI for ACP-compatible CLI coding agents with streaming Markdown/MDX and interactive diagrams (vendored from [yapparatus](https://github.com/tsaarni/yapparatus)).

## Requirements

- Node.js `>= 22.18.0`

## Install

```bash
npm install -g github:tsaarni/botdepot
# or: pnpm add -g github:tsaarni/botdepot
```

## Usage

Start the local server:

```bash
botdepot serve
```

From any repository, attach an ACP coding agent:

```bash
# Antigravity CLI
botdepot attach -- agy acp

# Claude Code
botdepot attach -- npx @agentclientprotocol/claude-agent-acp

# Kiro CLI
botdepot attach -- kiro-cli acp

# Pi
botdepot attach -- npx -y @openma/pi-acp
```

`attach` finds the server through `~/.config/botdepot/server.json`. To attach from another machine, set a network listen address (see Configuration) and copy the command with `--connect` and `--auth` from the start page.

Or launch an agent from the web UI: pick an agent, type the project directory (Tab completes it), and press Launch. The server starts the agent on its own host.

## Configuration

Change settings on the settings page (the gear button in the web UI): the agents the web UI starts, diagram tools, the color scheme, text field keys, and remote access. It saves them to `~/.config/botdepot/config.yaml` (`$XDG_CONFIG_HOME/botdepot/config.yaml`, or `$BOTDEPOT_CONFIG_DIR/config.yaml`), which you can also edit by hand.

See [DESIGN.md](docs/DESIGN.md) for architecture and [CONTRIBUTING.md](CONTRIBUTING.md) for local development.
