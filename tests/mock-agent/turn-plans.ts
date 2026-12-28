/**
 * Turn plans for the mock agent (`mock-agent.ts`). Each prompt maps to a fixed list of steps
 * from its text and turn number alone, so replies repeat exactly and tests can assert on them.
 */

/** The mock's "model": how fast it streams. Tests use `instant`. */
export type MockSpeed = "instant" | "realistic" | "slow";

export const mockSpeeds: { value: MockSpeed; name: string }[] = [
  { value: "instant", name: "Instant" },
  { value: "realistic", name: "Realistic" },
  { value: "slow", name: "Slow" },
];

/**
 * Pauses in milliseconds: per streamed token (a model's average output rate), before tool and
 * plan steps, and between `/forever` ticks (slow enough to read at every speed).
 */
export const speedDelays: Record<MockSpeed, { token: number; step: number; tick: number }> = {
  instant: { token: 0, step: 0, tick: 1000 },
  realistic: { token: 15, step: 400, tick: 1000 },
  slow: { token: 60, step: 1500, tick: 2000 },
};

export interface MockToolCall {
  title: string;
  kind: "read" | "search" | "edit" | "execute";
  status: "completed" | "failed";
  rawInput: unknown;
  rawOutput?: unknown;
  locations?: { path: string; line?: number }[];
  diff?: { path: string; oldText: string; newText: string };
  /** Text output shown in the tool card. */
  output?: string;
}

export type MockStep =
  | { type: "title"; title: string }
  | { type: "thought"; text: string }
  /** Streamed as chunks; a steer is answered only between steps, never inside a message. */
  | { type: "message"; text: string }
  | { type: "tool"; call: MockToolCall }
  /** Asks for permission, then reports the outcome as a message. */
  | { type: "permission"; title: string; command: string; allowAlways: boolean }
  /** Asks the user for structured form or URL input, then reports the outcome as a message. */
  | { type: "elicit"; mode: "form" | "url" }
  /**
   * Shows a plan and completes its entries one by one. With `stopAt`, stops with that many completed
   * and the next in progress; an `await-steer` after it holds the plan there.
   */
  | { type: "plan"; entries: string[]; stopAt?: number }
  | { type: "usage"; used: number; size: number; costUsd: number }
  /** Compacts the conversation, streaming `summary` and reporting the end twice like Claude Code. */
  | { type: "compaction"; summary: string }
  /** Waits until a steer arrives (answered, then the turn goes on) or the turn is cancelled. */
  | { type: "await-steer" }
  /** Streams "Tick n." until the turn is cancelled, answering steers as they come. */
  | { type: "tick-until-cancel" }
  /** The agent process exits, so the session ends. */
  | { type: "exit" }
  /** The prompt request fails with this message. */
  | { type: "fail"; message: string };

export interface MockCommand {
  name: string;
  description: string;
  inputHint?: string;
}

export const mockCommands: MockCommand[] = [
  { name: "help", description: "List the mock's commands" },
  { name: "forever", description: "Tick until Stop; steers are answered as they come" },
  { name: "until-steered", description: "Wait for one steer, answer it, then finish" },
  { name: "long", description: "Reply with many paragraphs", inputHint: "paragraph count" },
  {
    name: "tools",
    description: "Think, then run tool calls (reads, a search, an edit, a failure) with narration",
    inputHint: "tool call count",
  },
  { name: "permission", description: "Ask for permission", inputHint: "always" },
  { name: "elicit", description: "Ask for structured form input" },
  { name: "elicit-url", description: "Ask the user to open a URL" },
  {
    name: "plan",
    description: "Show a plan and complete it step by step",
    inputHint: "step count",
  },
  { name: "usage", description: "Report context usage and cost", inputHint: "percent" },
  { name: "compaction", description: "Compact the conversation in the middle of a turn" },
  { name: "diff", description: "File link, excerpt, and an edit with a diff" },
  { name: "markdown", description: "Alert, file tree, and columns components" },
  {
    name: "figure",
    description: "Show a diagram or animation that was submitted to the session",
    inputHint: "id",
  },
  { name: "steps", description: "A numbered-list walkthrough that steps the file viewer" },
  { name: "title", description: "Rename the session", inputHint: "title" },
  { name: "error", description: "Fail this prompt" },
  { name: "crash", description: "Exit the agent process" },
];

const INSTRUCTIONS = /^<botdepot-ui>[\s\S]*?<\/botdepot-ui>\s*/;

/** The prompt without the instructions BotDepot prepends to the first prompt. */
export function stripInstructions(text: string): string {
  return text.replace(INSTRUCTIONS, "").trim();
}

/** One `agent_message_chunk` and the pause after it. */
export interface StreamChunk {
  text: string;
  pauseMs: number;
}

/**
 * Splits text into model-like tokens: a word with its leading space, long words in pieces of
 * up to four letters, and each punctuation mark or newline run on its own.
 */
export function tokenize(text: string): string[] {
  const words = text.match(/ ?[A-Za-z]+| ?\d{1,3}|\n+| +|[^\sA-Za-z\d]/g) ?? [text];
  return words.flatMap((word) => {
    const letters = word.trimStart();
    if (letters.length <= 7 || !/^[A-Za-z]+$/.test(letters)) return [word];
    const pieces = letters.match(/[A-Za-z]{1,4}/g) ?? [letters];
    return pieces.map(
      (piece, i) => (i === 0 ? word.slice(0, word.length - letters.length) : "") + piece,
    );
  });
}

/** A small seeded random generator (mulberry32), so a text always streams the same way. */
function seededRandom(seed: string): () => number {
  let state = 0;
  for (const ch of seed) state = (Math.imul(state, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Splits a message into stream chunks. Instant sends whole lines. Otherwise it streams as a
 * model does: bursts of 1–6 tokens, each followed by a pause that varies around `tokenMs` per
 * token, with an occasional longer stall.
 */
export function streamChunks(text: string, speed: MockSpeed): StreamChunk[] {
  if (speed === "instant") {
    return (text.match(/[^\n]*\n*/g)?.filter(Boolean) ?? [text]).map((line) => ({
      text: line,
      pauseMs: 0,
    }));
  }
  const tokenMs = speedDelays[speed].token;
  const random = seededRandom(text);
  const tokens = tokenize(text);
  const chunks: StreamChunk[] = [];
  for (let i = 0; i < tokens.length; ) {
    const size = 1 + Math.floor(random() * random() * 6);
    const burst = tokens.slice(i, i + size);
    i += burst.length;
    const stall = random() < 0.04 ? tokenMs * (10 + random() * 20) : 0;
    chunks.push({
      text: burst.join(""),
      pauseMs: Math.round(burst.length * tokenMs * (0.4 + random() * 1.2) + stall),
    });
  }
  return chunks;
}

/** A positive whole number from a command argument, or `fallback`. */
function count(arg: string | undefined, fallback: number, max: number): number {
  const n = Number.parseInt(arg ?? "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}

const PARAGRAPH =
  "The mock writes fixed text, so every run of a test sees the same words in the same order. " +
  "This sentence pads the paragraph to a typical reply width.";

/** A thought long enough to be clamped in the timeline. */
const TOOLS_THOUGHT =
  "I should read the session module first to see where steering is handled, then search for " +
  "every caller so I know which paths a change would touch. After that I can bump the package " +
  "version and run the tests and the linter to confirm nothing else broke. If the linter " +
  "complains, I will look at the reported line before changing anything else.";

/** The steps for one prompt. `turn` counts prompts in this ACP session, from 1. */
export function planTurn(text: string, turn: number, speed: MockSpeed): MockStep[] {
  const prompt = stripInstructions(text);
  const [, name, arg = ""] = /^\/([\w-]+)\s*(.*)$/s.exec(prompt) ?? [];
  // The first plain-text prompt names the session, as real agents do; commands do not.
  if (name === undefined) {
    const title: MockStep[] = turn === 1 ? [{ type: "title", title: titleOf(prompt) }] : [];
    return [...title, ...echo(prompt, turn, speed)];
  }
  const steps: MockStep[] = [];

  switch (name) {
    case "help":
      return [
        ...steps,
        {
          type: "message",
          text: `### Mock commands\n\n| Command | Does |\n|---|---|\n${mockCommands
            .map(
              (c) =>
                `| \`/${c.name}${c.inputHint ? ` <${c.inputHint}>` : ""}\` | ${c.description} |`,
            )
            .join("\n")}\n`,
        },
      ];
    case "forever":
      return [
        ...steps,
        { type: "message", text: "Working until you press Stop.\n\n" },
        { type: "tick-until-cancel" },
      ];
    case "until-steered":
      return [
        ...steps,
        { type: "message", text: "Waiting for a steer.\n\n" },
        { type: "await-steer" },
        { type: "message", text: "Done after the steer.\n" },
      ];
    case "long": {
      const n = count(arg, 40, 1000);
      return [
        ...steps,
        ...Array.from({ length: n }, (_, i): MockStep => {
          const heading = i % 10 === 0 ? `### Part ${i / 10 + 1}\n\n` : "";
          return {
            type: "message",
            text: `${heading}Paragraph ${i + 1} of ${n}. ${PARAGRAPH}\n\n`,
          };
        }),
      ];
    }
    case "tools": {
      const n = count(arg, 6, 100);
      return [
        ...steps,
        { type: "thought", text: TOOLS_THOUGHT },
        ...Array.from({ length: n }, (_, i): MockStep[] => {
          const tool: MockStep = { type: "tool", call: toolCall(i, n) };
          return i > 0 && i % 3 === 0
            ? [
                {
                  type: "message",
                  text: `Checked ${i} of ${n}, editing [package.json](file://${process.cwd()}/package.json). Going on with the rest.\n`,
                },
                tool,
              ]
            : [tool];
        }).flat(),
        { type: "message", text: `Ran ${n} tool calls.\n` },
      ];
    }
    case "compaction":
      return [
        ...steps,
        { type: "message", text: "Reading the project before compacting.\n" },
        { type: "tool", call: toolCall(0, 2) },
        { type: "compaction", summary: COMPACTION_SUMMARY },
        { type: "tool", call: toolCall(1, 2) },
        { type: "message", text: "Went on working after the compaction.\n" },
      ];
    case "permission":
      return [
        ...steps,
        {
          type: "permission",
          title: "Run mock command: echo hello",
          command: "echo hello",
          allowAlways: arg.trim() === "always",
        },
      ];
    case "elicit":
      return [...steps, { type: "elicit", mode: "form" }];
    case "elicit-url":
      return [...steps, { type: "elicit", mode: "url" }];
    case "plan": {
      const n = count(arg, 4, 20);
      return [
        ...steps,
        { type: "plan", entries: Array.from({ length: n }, (_, i) => `Step ${i + 1} of the plan`) },
        { type: "message", text: `Completed a plan of ${n} steps.\n` },
      ];
    }
    case "usage": {
      const percent = count(arg, 85, 100);
      return [
        ...steps,
        { type: "usage", used: percent * 1280, size: 128000, costUsd: percent / 100 },
        { type: "message", text: `Context usage is now ${percent}%.\n` },
      ];
    }
    case "diff":
      return [
        ...steps,
        {
          type: "tool",
          call: {
            title: "Update package version",
            kind: "edit",
            status: "completed",
            rawInput: { path: "package.json" },
            locations: [{ path: "package.json", line: 3 }],
            diff: {
              path: "package.json",
              oldText: '{\n  "name": "botdepot",\n  "version": "0.1.0"\n}\n',
              newText: '{\n  "name": "botdepot",\n  "version": "0.2.0"\n}\n',
            },
          },
        },
        {
          type: "message",
          text:
            "### File & Diff Demo\n\n" +
            "See [AGENTS.md](AGENTS.md#L1-L5) for project rules and [the review](tests/mock-agent/review.mdx).\n\n" +
            '<Excerpt path="package.json" lines="1-5" highlight="2" caption="Package header" />\n\n' +
            "```diff\n" +
            "--- a/RELEASE.md\n" +
            "+++ b/RELEASE.md\n" +
            "@@ -1,3 +1,3 @@\n" +
            " Release steps:\n" +
            "-Mark this version as supported and mark the oldest version as unsupported.\n" +
            "-Update the scan to add the new branch.\n" +
            "+Mark this version as supported and the previous release as unsupported.\n" +
            "+Update the scan to replace the previous branch.\n" +
            "```\n\n" +
            "```diff\n" +
            "--- a/src/greeting.ts\n" +
            "+++ b/src/greeting.ts\n" +
            "-function greet(name) {\n" +
            '-  return "Hello " + name;\n' +
            "+function greet(name: string) {\n" +
            '+  return "Hello, " + name + "! It is good to see you here again after such a long time away.";\n' +
            "```\n\n" +
            "```diff\n" +
            "-timeout: 30\n" +
            "-retries: 1\n" +
            "+timeout: 60\n" +
            "+retries: 3\n" +
            "```\n",
        },
      ];
    case "markdown":
      return [
        ...steps,
        {
          type: "message",
          text:
            "### Components Demo\n\n" +
            "> [!NOTE]\n> Vendored alert callout from yapparatus.\n\n" +
            "<FileTree>\n\n- src/\n  - **server/** backend handlers\n    - markdown.ts Markdown compiler\n  - ...\n- package.json\n\n</FileTree>\n\n" +
            '<Columns>\n<Panel label="Before">\n\n```ts\nconst user = await db.get(id);\n```\n\n</Panel>\n<Panel label="After">\n\n```ts\nconst user = await cache.get(id) ?? (await db.get(id));\n```\n\n</Panel>\n</Columns>\n',
        },
      ];
    case "figure":
      return [
        ...steps,
        {
          type: "message",
          text: `### Figure Demo\n\n<Diagram id="${arg.trim()}" caption="Shown by the mock." />\n`,
        },
      ];
    case "steps":
      return [
        ...steps,
        {
          type: "message",
          text:
            "### Walkthrough Demo\n\nHow a numbered list of code links reaches the [file viewer](src/web/features/viewer/file-drawer.tsx#L1-L10):\n\n" +
            "1. [stepLinks](src/web/views/markdown/walkthrough-list.tsx#L32-L41) collects every link in an item, with its title, in document order.\n" +
            "2. [walkthroughStops](src/web/data/files/file-walkthrough.ts#L35-L63) keeps the links to lines and numbers their marks by item, and [isWalkthrough](src/web/data/files/file-walkthrough.ts#L66-L68) checks that two or more items have one.\n" +
            "3. Items without a line link, like this one, stay in the list; stepping skips them.\n" +
            "4. Each link's target becomes a [CodeRange](src/shared/file-links.ts#L21-L26): lines, and characters when the link has columns.\n" +
            '5. [targetRange](src/shared/file-links.ts#L38-L46 "question") reads that range from the parsed link. Should a range covering the whole file still count as a stop?\n' +
            "6. The viewer finds the current stop's mark with [sameCodeRange](src/shared/file-links.ts#L28C17-L28C29), comparing lines and columns.\n" +
            "7. The file viewer fills [the current stop](src/web/features/viewer/file-drawer.tsx#L143-L146) and lets [a dot](src/web/features/viewer/file-drawer.tsx#L148-L165) go to its stop.\n",
        },
      ];
    case "title":
      return [
        { type: "title", title: arg.trim() || "Mock session" },
        { type: "message", text: `Renamed the session to "${arg.trim() || "Mock session"}".\n` },
      ];
    case "error":
      return [
        ...steps,
        { type: "fail", message: "The mock failed this prompt on request (/error)." },
      ];
    case "crash":
      return [
        ...steps,
        { type: "message", text: "Exiting the agent process.\n" },
        { type: "exit" },
      ];
    default:
      return [
        ...steps,
        { type: "message", text: `Unknown command \`/${name}\`. Try \`/help\`.\n` },
      ];
  }
}

function titleOf(prompt: string): string {
  return prompt.slice(0, 48) || "Mock session";
}

/** The reply to plain text: a thought, one read, and a message naming the turn and speed. */
function echo(prompt: string, turn: number, speed: MockSpeed): MockStep[] {
  return [
    { type: "thought", text: `Thinking about: "${prompt}" (speed=${speed})` },
    {
      type: "tool",
      call: {
        title: "Inspect workspace",
        kind: "read",
        status: "completed",
        rawInput: { path: "AGENTS.md" },
        rawOutput: { lines: 260, status: "ok" },
      },
    },
    {
      type: "message",
      text:
        `### Echo (${speed})\n\n` +
        `Turn ${turn} of this conversation.\n\n` +
        `You said: **${prompt || "(empty)"}**\n\n` +
        "```ts\nconsole.log('Hello from the mock agent');\n```\n",
    },
  ];
}

/** The i-th of n tool calls: reads and a search, an edit, a command, and a failure last when n > 4. */
const COMPACTION_SUMMARY = `## Task
The user asked for a mock compaction in the middle of a turn.

## Progress
- Read the project files.
- Next: run the remaining tool call and reply.
`;

function toolCall(i: number, n: number): MockToolCall {
  if (n > 4 && i === n - 1) {
    return {
      title: "pnpm lint",
      kind: "execute",
      status: "failed",
      rawInput: { command: "pnpm lint" },
      output: "src/server/session.ts:12:3 lint/style: unused variable `steer`\nFound 1 error.",
    };
  }
  switch (i % 5) {
    case 0:
      return {
        title: "Read src/server/session.ts",
        kind: "read",
        status: "completed",
        rawInput: { path: "src/server/session.ts" },
        locations: [{ path: "src/server/session.ts", line: 1 }],
      };
    case 1:
      return {
        title: 'Search "steer"',
        kind: "search",
        status: "completed",
        rawInput: { pattern: "steer" },
        rawOutput: { matches: 12 },
      };
    case 2:
      return {
        title: "Read AGENTS.md",
        kind: "read",
        status: "completed",
        rawInput: { path: "AGENTS.md" },
        locations: [{ path: "AGENTS.md", line: 1 }],
      };
    case 3:
      return {
        title: "Edit package.json",
        kind: "edit",
        status: "completed",
        rawInput: { path: "package.json" },
        locations: [{ path: "package.json", line: 3 }],
        diff: {
          path: "package.json",
          oldText: '  "version": "0.1.0"\n',
          newText: '  "version": "0.1.1"\n',
        },
      };
    default:
      return {
        title: "pnpm test",
        kind: "execute",
        status: "completed",
        rawInput: { command: "pnpm test" },
        output: "ℹ tests 93\nℹ pass 93\nℹ fail 0",
      };
  }
}
