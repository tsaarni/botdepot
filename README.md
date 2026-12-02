# botdepot

Local web UI for ACP-compatible CLI coding agents with streaming Markdown/MDX and diagrams (vendored from [yapparatus](https://github.com/tsaarni/yapparatus)).

## Requirements

- Node.js `>= 22.18.0`

## Install

```bash
npm install -g botdepot@alpha    # releases are alpha for now
```

Run the same command to upgrade.

To run it without a global install, use `npx`, which downloads the package into npm's cache:

```bash
npx botdepot@alpha serve
```

Use `npx botdepot@alpha` in place of `botdepot` in the commands below, including the `botdepot attach` command copied from the start page.

## Usage

> [!WARNING]
> The web UI has no login, so anyone who can open it can make agents run any command with the permissions of the user running the server. By default it listens on localhost only.

1. Start the server and open the URL it prints (http://127.0.0.1:5173):

   ```bash
   botdepot serve
   ```

2. Open **Settings** (gear button), add an agent (Claude Code, Kiro, Antigravity, or Pi), and click **Save**.
3. On the start page, pick the agent, type the project directory (Tab completes), and click **Launch**.

To run the agent from your own terminal instead, open **From a terminal** on the start page and copy the `botdepot attach` command.
