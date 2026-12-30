/** Unit tests for session Markdown + assets export (`src/server/sessions/session-export.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactEntry, TimelineItem } from "../../../../src/protocol/ws-ui.ts";
import {
  exportDownload,
  exportSession,
  exportSlug,
} from "../../../../src/server/sessions/session-export.ts";
import { readZip } from "../zip-reader.ts";

const fakeDiagram = {
  format: "svg",
  steps: [
    { focus: ["a"], text: "Client calls API." },
    { focus: ["b"], text: "API queries DB." },
  ],
};

describe("exportSlug", () => {
  it("normalizes titles and falls back when empty", () => {
    assert.equal(exportSlug("Auth & Login Flow!", "s1"), "auth-login-flow");
    assert.equal(exportSlug("!!!", "s1"), "s1");
  });
});

describe("exportSession", () => {
  it("returns plain .md when the session has no images or files", async () => {
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "Explain $x^2$", timestamp: 1000 },
      { kind: "agent_thought", id: "th1", text: "Thinking...", timestamp: 1100 },
      {
        kind: "tool_call",
        id: "t1",
        toolCall: { toolCallId: "1", title: "Read file", status: "completed" },
        timestamp: 1200,
      },
      { kind: "agent_message", id: "m1", text: "It squares $x$.", timestamp: 1300 },
    ];

    const res = exportDownload(
      await exportSession(
        {
          id: "s1",
          title: "Math question",
          agentName: "Copilot",
          command: "copilot",
          displayCwd: "~/proj",
          items,
          getArtifact: () => undefined,
        },
        {
          theme: "light",
          diagramFormat: "svg",
          includeSteps: false,
          now: new Date(2026, 0, 2, 9, 5),
        },
      ),
    );

    assert.equal(res.filename, "math-question.md");
    assert.equal(res.contentType, "text/markdown; charset=utf-8");
    const md = res.data.toString("utf8");
    assert.match(md, /# Math question/);
    assert.match(md, /---\n\n> \*\*User\*\*\n> \n> Explain \$x\^2\$/);
    assert.doesNotMatch(md, /^## /m);
    assert.match(md, /\*\*Copilot\*\*\n\nIt squares \$x\$\./);
    assert.doesNotMatch(md, /Thinking\.\.\./);
  });

  it("exports team chat messages that wake the agent or that it sends", async () => {
    const coder = { sessionId: "s1", name: "@coder" };
    const items: TimelineItem[] = [
      { kind: "user_message", id: "u1", text: "Ask the reviewer", timestamp: 1 },
      {
        kind: "agent_message",
        id: "m1",
        text: "Please review",
        timestamp: 2,
        from: { ...coder, to: "@reviewer" },
      },
      { kind: "turn_end", id: "e1", timestamp: 3 },
      {
        kind: "agent_message",
        id: "m2",
        text: "Looks good",
        timestamp: 4,
        from: { sessionId: "s2", name: "@reviewer", to: "@coder" },
      },
      { kind: "agent_message", id: "m3", text: "Committing.", timestamp: 5, from: coder },
    ];
    const res = exportDownload(
      await exportSession(
        {
          id: "s1",
          title: "Team",
          agentName: "Copilot",
          command: "copilot",
          displayCwd: "~",
          items,
          getArtifact: () => undefined,
        },
        { theme: "light", diagramFormat: "svg", includeSteps: false },
      ),
    );
    const md = res.data.toString("utf8");
    assert.match(md, /\*\*Copilot → @reviewer\*\*\n\nPlease review/);
    assert.match(md, /---\n\n\*\*@reviewer → @coder\*\*\n\nLooks good/);
    assert.match(md, /\*\*Copilot\*\*\n\nCommitting\./);
  });

  it("bundles diagrams, steps, artifacts, workspace images, attachments, excerpts, and preserves fenced code", async () => {
    const artifacts = new Map<string, ArtifactEntry>([
      [
        "flow",
        {
          id: "flow",
          kind: "diagram",
          rev: 1,
          compiled: fakeDiagram,
          diagnostics: [],
          updatedAt: 1000,
        },
      ],
      [
        "shot",
        {
          id: "shot",
          kind: "image",
          rev: 1,
          file: { name: "home.png", mimeType: "image/png", size: 4 },
          diagnostics: [],
          updatedAt: 1000,
        },
      ],
      [
        "pick",
        {
          id: "pick",
          kind: "html",
          rev: 1,
          file: { name: "p.html", mimeType: "text/html", size: 4 },
          diagnostics: [],
          updatedAt: 1000,
        },
      ],
    ]);
    const stored: Record<string, Buffer> = {
      shot: Buffer.from([1, 2, 3, 4]),
      pick: Buffer.from('<script src="botdepot.js"></script>'),
    };

    const items: TimelineItem[] = [
      {
        kind: "user_message",
        id: "u1",
        text: "Check this screenshot",
        attachments: [{ id: "att1", name: "bug.png", mimeType: "image/png", size: 3 }],
        timestamp: 1000,
      },
      {
        kind: "tool_call",
        id: "t1",
        toolCall: {
          toolCallId: "1",
          title: "Run tests",
          command: "pnpm test",
          status: "completed",
        },
        timestamp: 1100,
      },
      {
        kind: "agent_message",
        id: "m1",
        text: [
          '<Diagram id="flow" caption="Request flow" />',
          "",
          "![Screen](artifact:shot)",
          "",
          "![Layouts](artifact:pick)",
          "",
          "![Plot](out/plot.png)",
          "",
          '<Excerpt path="src/a.ts" lines="2-3" caption="Core" />',
          "",
          "<Columns>",
          '<Panel label="Before">Old</Panel>',
          '<Panel label="After">New</Panel>',
          "</Columns>",
          "",
          '**Menu** (<Icon name="menu" />): **<Badge tone="error">`x` failed</Badge>**<Badge dot />.',
          "",
          "```mdx",
          '<Diagram id="flow" />',
          "```",
        ].join("\n"),
        timestamp: 1200,
      },
    ];

    const res = exportDownload(
      await exportSession(
        {
          id: "s1",
          title: "Debug Flow",
          agentName: "Claude",
          command: "claude",
          displayCwd: "~/app",
          items,
          getArtifact: (id) => artifacts.get(id),
          readArtifactBytes: (_sid, id) => stored[id] ?? null,
          readAttachmentBytes: (_sid, id) => (id === "att1" ? Buffer.from([9, 8, 7]) : null),
          fileProvider: {
            stat: async () => {
              throw new Error("unused");
            },
            readdir: async () => {
              throw new Error("unused");
            },
            remove: async () => {
              throw new Error("unused");
            },
            readAt: async () => {
              throw new Error("unused");
            },
            revision: async () => {
              throw new Error("unused");
            },
            write: async () => {
              throw new Error("unused");
            },
            read: async (filePath) =>
              filePath === "out/plot.png"
                ? {
                    data: new Uint8Array([5, 6]),
                    size: 2,
                    truncated: false,
                    resolvedPath: "/app/out/plot.png",
                    displayPath: "out/plot.png",
                    mtimeMs: 1000,
                  }
                : {
                    data: new TextEncoder().encode("line1\n# kept\nconst y = 2;\nline4\n"),
                    size: 32,
                    truncated: false,
                    resolvedPath: "/app/src/a.ts",
                    displayPath: "src/a.ts",
                    mtimeMs: 1000,
                  },
          },
        },
        {
          theme: "dark",
          diagramFormat: "svg",
          includeSteps: true,
          renderDiagram: async (_d, theme, fmt) => ({
            data: Buffer.from(`<svg data-theme="${theme}" />`),
            extension: fmt,
          }),
        },
      ),
    );

    assert.equal(res.filename, "debug-flow.zip");
    assert.equal(res.contentType, "application/zip");

    const files = readZip(res.data);
    const md = files.get("debug-flow/debug-flow.md")?.toString("utf8") ?? "";
    const asset = (name: string) => files.get(`debug-flow/debug-flow_${name}`);
    assert.equal(asset("flow.svg")?.toString("utf8"), '<svg data-theme="dark" />');
    assert.deepEqual(asset("shot-home.png"), Buffer.from([1, 2, 3, 4]));
    // A page is a link, and works without BotDepot.
    assert.match(md, /^\[Layouts\]\(debug-flow_pick-p\.html\)$/m);
    assert.match(
      asset("pick-p.html")?.toString("utf8") ?? "",
      /^<meta http-equiv="Content-Security-Policy" [^>]+><style>@property --bd-/,
    );
    assert.deepEqual(asset("bug.png"), Buffer.from([9, 8, 7]));

    assert.match(md, /!\[bug\.png\]\(debug-flow_bug\.png\)/);
    assert.match(md, /<details>\n<summary>Work steps \(1 tool call\)<\/summary>/);
    assert.match(
      md,
      /\*\*Flow\*\*\n\n!\[Request flow\]\(debug-flow_flow\.svg\)\n\n\*Request flow\*\n\n1\. Client calls API\.\n2\. API queries DB\./,
    );
    assert.match(md, /!\[Screen\]\(debug-flow_shot-home\.png\)/);
    assert.deepEqual(asset("plot.png"), Buffer.from([5, 6]));
    assert.match(md, /!\[Plot\]\(debug-flow_plot\.png\)/);
    assert.match(
      md,
      /\*\*Core\*\* \(`src\/a\.ts#L2-3`\)\n\n```typescript\n# kept\nconst y = 2;\n```/,
    );
    assert.match(md, /\*\*Before\*\*\n\nOld/);
    assert.match(md, /\*\*After\*\*\n\nNew/);
    assert.match(md, /^\*\*Menu\*\*: \*\*`x` failed\*\*\.$/m);
    // Fenced MDX example must remain untouched.
    assert.match(md, /```mdx\n<Diagram id="flow" \/>\n```/);
  });

  it("names assets after the slug, links them relatively, and lists the Markdown first", async () => {
    const exported = await exportSession(
      {
        id: "s1",
        title: "Share",
        command: "claude",
        displayCwd: "~",
        items: [
          {
            kind: "user_message",
            id: "u1",
            text: "See",
            attachments: [{ id: "a1", name: "shot.png", mimeType: "image/png", size: 1 }],
            timestamp: 1,
          },
        ],
        getArtifact: () => undefined,
        readAttachmentBytes: () => Buffer.from([1]),
      },
      {
        theme: "light",
        diagramFormat: "svg",
        includeSteps: false,
      },
    );
    assert.deepEqual(
      exported.files.map((f) => f.name),
      ["share.md", "share_shot.png"],
    );
    assert.match(
      exported.files[0]?.data.toString("utf8") ?? "",
      /!\[shot\.png\]\(share_shot\.png\)/,
    );
  });

  it("keeps the messages of a turn that has no final reply yet", async () => {
    const exported = await exportSession(
      {
        id: "s1",
        title: "Live",
        command: "claude",
        displayCwd: "~",
        items: [
          { kind: "user_message", id: "u1", text: "Export this", timestamp: 1 },
          { kind: "agent_message", id: "m1", text: "Here are the diagrams.", timestamp: 2 },
          {
            kind: "tool_call",
            id: "t1",
            toolCall: { toolCallId: "1", title: "export_session", status: "in_progress" },
            timestamp: 3,
          },
        ],
        getArtifact: () => undefined,
      },
      { theme: "light", diagramFormat: "svg", includeSteps: false },
    );
    assert.match(
      exported.files[0]?.data.toString("utf8") ?? "",
      /\*\*claude\*\*\n\nHere are the diagrams\./,
    );
  });

  it("turns workspace links into code, nests reply headings under the turn, and drops info notices", async () => {
    const exported = await exportSession(
      {
        id: "s1",
        title: "Links",
        command: "claude",
        displayCwd: "~",
        items: [
          { kind: "user_message", id: "u1", text: "Where?", timestamp: 1 },
          { kind: "notice", id: "n1", severity: "info", message: "@x joined", timestamp: 2 },
          {
            kind: "agent_message",
            id: "m1",
            text: [
              "# Answer",
              "",
              'See [a.ts](src/a.ts#L3), [the check](src/b.ts#L9 "bug"), [`d.ts`](src/d.ts), [docs](https://x.dev), and `[c](c.ts)`.',
            ].join("\n"),
            timestamp: 3,
          },
          { kind: "turn_end", id: "e1", timestamp: 4 },
        ],
        getArtifact: () => undefined,
      },
      { theme: "light", diagramFormat: "svg", includeSteps: false },
    );
    const md = exported.files[0]?.data.toString("utf8") ?? "";
    assert.match(md, /^### Answer$/m);
    assert.match(
      md,
      /See `src\/a\.ts#L3`, the check \(`src\/b\.ts#L9`\), `src\/d\.ts`, \[docs\]\(https:\/\/x\.dev\), and `\[c\]\(c\.ts\)`\./,
    );
    assert.doesNotMatch(md, /joined/);
  });

  it("writes each diagram in both themes in a <picture> with the auto theme", async () => {
    const exported = await exportSession(
      {
        id: "s1",
        title: "Pic",
        command: "claude",
        displayCwd: "~",
        items: [
          { kind: "user_message", id: "u1", text: "Draw", timestamp: 1 },
          {
            kind: "agent_message",
            id: "m1",
            text: '<Diagram id="flow" caption="A flow" />',
            timestamp: 2,
          },
          { kind: "turn_end", id: "e1", timestamp: 3 },
        ],
        getArtifact: () => ({
          id: "flow",
          kind: "diagram",
          rev: 1,
          compiled: fakeDiagram,
          diagnostics: [],
          updatedAt: 1,
        }),
      },
      {
        theme: "auto",
        diagramFormat: "svg",
        includeSteps: false,
        renderDiagram: async (_d, theme, fmt) => ({ data: Buffer.from(theme), extension: fmt }),
      },
    );
    assert.deepEqual(
      exported.files.map((f) => [f.name, f.data.toString("utf8").slice(0, 5)]).slice(1),
      [
        ["pic_flow.svg", "light"],
        ["pic_flow-dark.svg", "dark"],
      ],
    );
    assert.match(
      exported.files[0]?.data.toString("utf8") ?? "",
      /<picture>\n<source media="\(prefers-color-scheme: dark\)" srcset="pic_flow-dark\.svg">\n<img alt="A flow" src="pic_flow\.svg">\n<\/picture>\n\n\*A flow\*/,
    );
  });
});
