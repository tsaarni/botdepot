---
title: BotDepot Agents
summary: What works differently with each supported agent.
---

# Agents

Everything else in the manual works the same with every agent.

| | Claude Code | Kiro | Copilot | Antigravity | Pi |
|---|---|---|---|---|---|
| Rewind and fork | yes | yes | no | yes | yes |
| Steer a running turn | yes | yes | no: `⌘Enter` queues | yes | yes |
| Account limits in the context gauge | yes | yes | no | no | no |
| Permission rules for MCP tools | yes | yes | no: every prompt shows | yes | never asks |

- **Claude Code**: keeps working after a turn, such as when a background command finishes; that work shows as Working in its own background turn. Its slash commands (`/usage`, `/context`, `/recap`) run in the agent.
- **Kiro**: `/compact [what to keep]` (summarizes the conversation, with optional instructions for the summary), `/recap` (where the conversation stands), and `/context` (what fills the context window), run by BotDepot. Notices for rate limits, its system messages, an unknown agent, and an MCP server that failed to start. Questions it asks in spec mode show as a question card: pick an option, or type an answer when it offers none. Usage in credits. Permission prompts remember "always" per session, workspace, or user, and offer Approve for me with `KIRO_TRUST_CLASSIFIER_MODE=enforce`.
- **Copilot**: its `Info:` status lines show as notices.
- **Pi**: takes no PDFs or other binary attachments; cost adds up per message.
