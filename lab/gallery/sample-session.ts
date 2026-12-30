/** Sample sessions, agents, and requests, as the server would send them, for stories and mockups. */
import type {
  AgentMessageFrom,
  ConfigOption,
  ElicitationRequest,
  LaunchAgent,
  PermissionRequest,
  Plan,
  SessionData,
  TimelineItem,
} from "../../src/protocol/ws-ui.ts";
import { readData } from "./data.ts";
import { SAMPLE_CWD, SAMPLE_DISPLAY_CWD } from "./sample-cwd.ts";

const { blocks, diff } = readData().samples;
const MINUTE = 60_000;
const now = Date.now();

const agent = (id: string, name: string): LaunchAgent => ({
  id,
  name,
  command: id,
  args: [],
  attachEnv: {},
});
export const agents = [
  agent("claude", "Claude Code"),
  agent("copilot", "Copilot"),
  agent("pi", "Pi"),
];

export const plan: Plan = {
  id: "plan",
  entries: [
    { content: "Read the team menu", status: "completed" },
    { content: "Show the members in the header", status: "in_progress" },
    { content: "Check it on a narrow screen", status: "pending" },
  ],
};

export const permissionRequest: PermissionRequest = {
  requestId: "permission",
  title: "Install the packages",
  kind: "execute",
  command: "pnpm install",
  options: [
    { optionId: "once", name: "Allow", kind: "allow_once" },
    { optionId: "always", name: "Always allow", kind: "allow_always" },
    { optionId: "reject", name: "Reject", kind: "reject_once" },
  ],
  scopes: ["session", "workspace"],
};

export const elicitationRequest: ElicitationRequest = {
  requestId: "question",
  mode: "form",
  message: "Where should the team menu open?",
  schema: {
    properties: {
      place: {
        type: "string",
        title: "Place",
        oneOf: [
          { const: "header", title: "Top bar", description: "Beside the session's title" },
          { const: "sidebar", title: "Sessions drawer", description: "On each session's row" },
        ],
      },
    },
    required: ["place"],
  },
};

export const modelOption: ConfigOption = {
  id: "model",
  name: "Model",
  category: "model",
  currentValue: "fast",
  options: [
    { value: "fast", name: "Fast", description: "Quick answers for small changes" },
    { value: "thorough", name: "Thorough", description: "Slower, for hard problems" },
  ],
};

/** A session with an empty timeline. */
export function sampleSession(
  session: Pick<SessionData, "id" | "title"> & Partial<SessionData>,
): SessionData {
  return {
    name: session.id,
    cwd: SAMPLE_CWD,
    displayCwd: SAMPLE_DISPLAY_CWD,
    command: "claude",
    args: [],
    agentName: "Claude Agent",
    hostname: "laptop",
    status: "idle",
    createdAt: now - 60 * MINUTE,
    updatedAt: now - 5 * MINUTE,
    features: {
      canSteer: true,
      canRestore: true,
      canFork: true,
      canReadQuota: false,
      acceptedAttachmentTypes: [],
    },
    configOptions: [modelOption],
    configDefaults: {},
    availableCommands: [{ name: "clear", description: "Start again", kind: "botdepot" }],
    queuedPrompts: [],
    permissionRequests: [],
    elicitationRequests: [],
    plans: [],
    promptHistory: [],
    items: [],
    unloadedTurns: [],
    artifacts: [],
    ...session,
  };
}

const self: AgentMessageFrom = { sessionId: "team-menu", name: "@team-menu" };
const items: TimelineItem[] = [
  {
    kind: "user_message",
    id: "earlier-prompt",
    text: "How does the switch say that it is on?",
    timestamp: now - 20 * MINUTE,
  },
  {
    kind: "agent_message",
    id: "earlier-reply",
    text: "It sets aria-checked on a plain button.",
    blocks: blocks.earlierReply,
    timestamp: now - 19 * MINUTE,
    completedAt: now - 19 * MINUTE,
  },
  {
    kind: "turn_end",
    id: "earlier-end",
    stopReason: "end_turn",
    timestamp: now - 19 * MINUTE,
  },
  {
    kind: "user_message",
    id: "prompt",
    text: "Show the team in the top bar, and ask @reviewer to check it.",
    timestamp: now - 9 * MINUTE,
  },
  {
    kind: "agent_thought",
    id: "thought",
    text: "The header knows the session, so the menu belongs there.",
    timestamp: now - 9 * MINUTE,
  },
  {
    kind: "tool_call",
    id: "edit",
    timestamp: now - 8 * MINUTE,
    toolCall: {
      toolCallId: "edit",
      title: "Edit package.json",
      kind: "edit",
      status: "completed",
      startedAt: now - 8 * MINUTE,
      completedAt: now - 8 * MINUTE + 400,
      content: [{ type: "diff", path: `${SAMPLE_CWD}/package.json`, diff }],
    },
  },
  {
    kind: "tool_call",
    id: "test",
    timestamp: now - 7 * MINUTE,
    toolCall: {
      toolCallId: "test",
      title: "Run tests",
      kind: "execute",
      status: "completed",
      command: "pnpm test:unit",
      startedAt: now - 7 * MINUTE,
      completedAt: now - 7 * MINUTE + 3200,
      content: [{ type: "content", content: { type: "text", text: "412 tests passed" } }],
    },
  },
  {
    kind: "agent_message",
    id: "to-reviewer",
    text: "Please check the team menu on a narrow screen.",
    timestamp: now - 7 * MINUTE,
    completedAt: now - 7 * MINUTE,
    from: { ...self, to: "@reviewer" },
  },
  {
    kind: "agent_message",
    id: "reply",
    text: "The top bar now shows the team.",
    blocks: blocks.reply,
    timestamp: now - 6 * MINUTE,
    completedAt: now - 6 * MINUTE,
    from: self,
  },
  { kind: "turn_end", id: "end", stopReason: "end_turn", timestamp: now - 6 * MINUTE },
  {
    kind: "notice",
    id: "notice",
    severity: "info",
    message: "The model is now Fast",
    timestamp: now - 5 * MINUTE,
  },
];

/** The session that pages open first. */
export const OPEN_SESSION = "team-menu";

/** The sessions of the sample server at the start, with the ones that form a team. */
export const sessions: SessionData[] = [
  sampleSession({
    id: OPEN_SESSION,
    title: "Team menu",
    items,
    plans: [plan],
    usage: { context: { share: 0.42, used: 84_000, size: 200_000 } },
  }),
  sampleSession({
    id: "reviewer",
    title: "Reviewer",
    status: "running",
    agentName: "Copilot",
    command: "copilot",
  }),
  sampleSession({ id: "docs", title: "Docs", status: "waiting_permission", agentName: "Pi" }),
  sampleSession({ id: "release", title: "Release notes", updatedAt: now - 26 * 60 * MINUTE }),
  sampleSession({ id: "old", title: "Old experiment", status: "ended" }),
];
export const team = [OPEN_SESSION, "reviewer", "docs"];
