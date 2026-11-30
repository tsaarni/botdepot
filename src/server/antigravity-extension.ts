/** The Antigravity (`agy`) extension: orientation as an appended system prompt, prompt-folding steering. */
import { type AgentExtension, record } from "./agent-extension.ts";

export const antigravityExtension: AgentExtension = {
  id: "antigravity",
  match(init) {
    const meta = record(record(init.agentCapabilities?._meta)?.antigravity);
    return record(meta?.systemPrompt)?.append === true;
  },
  open() {
    return {
      // docs/acp-capabilities-agy.md "Steering": a second prompt joins the running turn.
      steer: "concurrent-prompt",
      orientationMeta(orientationPrompt, request) {
        return request === "new"
          ? { antigravity: { systemPrompt: { append: orientationPrompt } } }
          : undefined;
      },
    };
  },
};
