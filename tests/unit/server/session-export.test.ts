/** Unit tests for session Markdown + assets export (`src/server/session-export.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CompiledDiagram } from "../../../src/diagram/drawing.ts";
import type { ArtifactEntry, TimelineItem } from "../../../src/protocol/ws-ui.ts";
import { exportSessionMarkdown, exportSlug } from "../../../src/server/session-export.ts";
import { readZip } from "./zip-reader.ts";

const fakeDiagram = { ok: true, nodes: [] } as unknown as CompiledDiagram;

describe("exportSlug", () => {
  it("normalizes titles and falls back when empty", () => {
    assert.equal(exportSlug("Auth & Login Flow!", "s1"), "auth-login-flow");
    assert.equal(exportSlug("!!!", "s1"), "s1");
  });
});

describe("exportSessionMarkdown", () => {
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

    const res = await exportSessionMarkdown(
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
    );

    assert.equal(res.filename, "math-question.md");
    assert.equal(res.contentType, "text/markdown; charset=utf-8");
    const md = res.data.toString("utf8");
    assert.match(md, /# Math question/);
    assert.match(md, /## User\n\nExplain \$x\^2\$/);
    assert.match(md, /## Copilot\n\nIt squares \$x\$\./);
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
    const res = await exportSessionMarkdown(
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
    );
    const md = res.data.toString("utf8");
    assert.match(md, /## Copilot to @reviewer\n\nPlease review/);
    assert.match(md, /## @reviewer\n\nLooks good/);
    assert.match(md, /## Copilot\n\nCommitting\./);
  });

  it("bundles diagrams, steps, artifacts, workspace images, attachments, excerpts, and preserves fenced code", async () => {
    const artifacts = new Map<string, ArtifactEntry>([
      [
        "flow",
        {
          id: "flow",
          kind: "diagram",
          rev: 1,
          caption: "Request flow",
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
          caption: "Home screen",
          file: { name: "home.png", mimeType: "image/png", size: 4 },
          diagnostics: [],
          updatedAt: 1000,
        },
      ],
    ]);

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
          '<Diagram id="flow">',
          '  <Step focus="a">Client calls API.</Step>',
          '  <Step focus="b">API queries DB.</Step>',
          "</Diagram>",
          "",
          "![Screen](artifact:shot)",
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
          "```mdx",
          '<Diagram id="flow" />',
          "```",
        ].join("\n"),
        timestamp: 1200,
      },
    ];

    const res = await exportSessionMarkdown(
      {
        id: "s1",
        title: "Debug Flow",
        agentName: "Claude",
        command: "claude",
        displayCwd: "~/app",
        items,
        getArtifact: (id) => artifacts.get(id),
        readArtifactBytes: (_sid, id) => (id === "shot" ? Buffer.from([1, 2, 3, 4]) : null),
        readAttachmentBytes: (_sid, id) => (id === "att1" ? Buffer.from([9, 8, 7]) : null),
        fileProvider: {
          stat: async () => {
            throw new Error("unused");
          },
          readdir: async () => {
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
                  data: new TextEncoder().encode("line1\nconst x = 1;\nconst y = 2;\nline4\n"),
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
    );

    assert.equal(res.filename, "debug-flow.zip");
    assert.equal(res.contentType, "application/zip");

    const files = readZip(res.data);
    const md = files.get("debug-flow.md")?.toString("utf8") ?? "";
    assert.equal(files.get("assets/flow.svg")?.toString("utf8"), '<svg data-theme="dark" />');
    assert.deepEqual(files.get("assets/shot-home.png"), Buffer.from([1, 2, 3, 4]));
    assert.deepEqual(files.get("assets/bug.png"), Buffer.from([9, 8, 7]));

    assert.match(md, /!\[bug\.png\]\(assets\/bug\.png\)/);
    assert.match(md, /<details>\n<summary>Work steps \(1 tool call\)<\/summary>/);
    assert.match(
      md,
      /!\[Request flow\]\(assets\/flow\.svg\)\n\n1\. Client calls API\.\n2\. API queries DB\./,
    );
    assert.match(md, /!\[Screen\]\(assets\/shot-home\.png\)/);
    assert.deepEqual(files.get("assets/plot.png"), Buffer.from([5, 6]));
    assert.match(md, /!\[Plot\]\(assets\/plot\.png\)/);
    assert.match(
      md,
      /\*\*Core\*\* \(`src\/a\.ts#L2-3`\)\n\n```typescript\nconst x = 1;\nconst y = 2;\n```/,
    );
    assert.match(md, /#### Before\n\nOld/);
    assert.match(md, /#### After\n\nNew/);
    // Fenced MDX example must remain untouched.
    assert.match(md, /```mdx\n<Diagram id="flow" \/>\n```/);
  });
});
