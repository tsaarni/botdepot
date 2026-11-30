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

The server reads `~/.config/botdepot/config.yaml` (`$XDG_CONFIG_HOME/botdepot/config.yaml`, or `$BOTDEPOT_CONFIG_DIR/config.yaml`). Edit it in a text editor, or on the settings page (the gear button in the web UI). The color scheme applies at once, and agents, orientation, and tools apply to new sessions when saved; listener settings apply after a restart. Every setting is optional. This example sets all of them:

```yaml
# Where the server listens for the web UI, agents, and MCP. Default 127.0.0.1:5173,
# reachable from this machine only. The web UI has no login: anyone who can open it can
# prompt agents to run commands as you, so a network address exposes that to the network.
listen:
  address: 0.0.0.0:5173
  # Plain HTTP (the default). Set false for HTTPS; without `tls`, the server generates
  # and keeps its own certificate, and `attach` pins its fingerprint.
  insecure: false
  tls:
    cert: ~/.config/botdepot/tls/my-cert.pem
    key: ~/.config/botdepot/tls/my-key.pem

# The token `botdepot attach --connect` uses: 16-128 letters and digits. Generated and
# kept when not set.
auth:
  token: ExampleToken1234567890

# Whether the web UI can start the agents below on the server host.
launch:
  enabled: true

# Teach connected agents to write diagrams and MDX.
orientation:
  enabled: true

# How agents submit diagrams: mcp (the default) gives each session the botdepot MCP
# server; cli tells agents to run `botdepot guide` and `botdepot submit` in their shell,
# for agents without MCP. botdepot must then be on the agent's PATH.
tools: mcp

# How the web UI looks, for every browser.
appearance:
  # system (the default, follows the browser's preference), light, or dark.
  colorScheme: system

# Agents the web UI can launch, in the order it lists them; the first is selected.
# Only agents listed here are shown. The ids claude, kiro, agy, and pi are built in:
# an empty entry (`claude: {}`) uses the built-in command, and fields set here replace it.
# Any other id needs `name` and `command`.
agents:
  claude: {}

  kiro:
    args: [acp, --agent-engine, v3]

  agy:
    name: Antigravity
    command: agy
    args: [acp]

  mock:
    name: Mock agent
    command: node
    args: [~/src/botdepot/tests/mock-agent/mock-agent.ts]
    env:
      MY_API_KEY: ...
```

A launched agent runs with the server's environment plus its `env`, in the directory typed in the web UI. `~` in `command`, `args`, and `tls` paths is the home directory.

See [DESIGN.md](docs/DESIGN.md) for architecture and [CONTRIBUTING.md](CONTRIBUTING.md) for local development.
