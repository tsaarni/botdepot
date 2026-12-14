/** Unit tests for formatting attached chat quotes, file lines, and diagram element references for ACP prompts. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactEntry, PromptReference } from "../../../src/protocol/ws-ui.ts";
import { compileArtifact } from "../../../src/server/artifacts.ts";
import {
  formatGuestUserPrompt,
  formatPromptWithReferences,
} from "../../../src/server/prompt-references.ts";

const source = `(d) => {
    const gw = d.box("API Gateway", { id: "api-gateway" });
    const auth = d.box("Auth Service", { id: "auth-service" });
    d.row([gw, auth], { gap: 72 });
    d.enclose([gw, auth], { id: "backend-cluster", title: "Backend Cluster" });
    d.frame(auth.topLeft.offset(-12, -20), auth.bottomRight.offset(12, 12), {
      id: "auth-path",
      tab: "zone",
      title: "Auth Path",
    });
    d.arrow(gw, auth, "verify");
  }`;
const res = await compileArtifact("diagram", source);
assert.equal(res.ok, true);

function makeDiagramArtifacts(): Map<string, ArtifactEntry> {
  const entry: ArtifactEntry = {
    kind: "diagram",
    id: "request-flow",
    rev: 2,
    source,
    compiled: res.compiled,
    diagnostics: [],
    updatedAt: Date.now(),
  };
  return new Map([["request-flow", entry]]);
}

describe("formatPromptWithReferences", () => {
  it("returns the prompt unchanged when there are no references", () => {
    const artifacts = makeDiagramArtifacts();
    assert.equal(formatPromptWithReferences("hello", undefined, artifacts), "hello");
    assert.equal(formatPromptWithReferences("hello", [], artifacts), "hello");
  });

  it("enriches diagram node, edge, enclosure, and frame references from compiled artifacts", () => {
    const artifacts = makeDiagramArtifacts();
    const refs: PromptReference[] = [
      {
        kind: "diagram",
        diagramId: "request-flow",
        elementId: "auth-service",
        label: "Auth Service",
      },
      {
        kind: "diagram",
        diagramId: "request-flow",
        elementId: "api-gateway->auth-service",
        label: "verify, from API Gateway to Auth Service",
      },
      {
        kind: "diagram",
        diagramId: "request-flow",
        elementId: "backend-cluster",
        label: "Backend Cluster",
      },
      {
        kind: "diagram",
        diagramId: "request-flow",
        elementId: "auth-path",
        label: "zone Auth Path",
      },
    ];

    const out = formatPromptWithReferences("Explain these", refs, artifacts);
    assert.equal(
      out,
      [
        '[Referenced diagram: id="request-flow" (rev 2), node id="auth-service" label="Auth Service"]',
        '[Referenced diagram: id="request-flow" (rev 2), edge id="api-gateway->auth-service" label="verify" (api-gateway -> auth-service)]',
        '[Referenced diagram: id="request-flow" (rev 2), enclosure id="backend-cluster" label="Backend Cluster"]',
        '[Referenced diagram: id="request-flow" (rev 2), frame id="auth-path" label="zone Auth Path"]',
        "Explain these",
      ].join("\n\n"),
    );
  });

  it("formats a whole-diagram reference with its caption", () => {
    const refs: PromptReference[] = [
      { kind: "diagram", diagramId: "request-flow", label: "How requests reach auth." },
      { kind: "diagram", diagramId: "request-flow", label: "request-flow" },
    ];
    assert.equal(
      formatPromptWithReferences("Why?", refs, makeDiagramArtifacts()),
      [
        '[Referenced diagram: id="request-flow" (rev 2), whole diagram caption="How requests reach auth."]',
        '[Referenced diagram: id="request-flow" (rev 2), whole diagram]',
        "Why?",
      ].join("\n\n"),
    );
  });

  it("falls back gracefully when a diagram or element is not found", () => {
    const refs: PromptReference[] = [
      { kind: "diagram", diagramId: "missing", elementId: "box-1", label: "Box 1" },
    ];
    assert.equal(
      formatPromptWithReferences("Check this", refs, new Map()),
      '[Referenced diagram: id="missing", element id="box-1" label="Box 1"]\n\nCheck this',
    );
  });

  it("formats single-line and multi-line chat quotes with source labels", () => {
    const refs: PromptReference[] = [
      { kind: "quote", source: "reply", text: "first line\nsecond line" },
      { kind: "quote", source: "thought", text: "checking cache" },
    ];
    assert.equal(
      formatPromptWithReferences("Why?", refs, new Map()),
      [
        "[Quoted from earlier reply]\n> first line\n> second line",
        "[Quoted from agent thought]\n> checking cache",
        "Why?",
      ].join("\n\n"),
    );
  });

  it("keeps /slash commands on the first line when references are attached", () => {
    const refs: PromptReference[] = [{ kind: "quote", source: "reply", text: "some snippet" }];
    assert.equal(
      formatPromptWithReferences("/review", refs, new Map()),
      "/review\n\n[Quoted from earlier reply]\n> some snippet",
    );
    assert.equal(
      formatPromptWithReferences("/review\nfocus on auth", refs, new Map()),
      "/review\n\n[Quoted from earlier reply]\n> some snippet\n\nfocus on auth",
    );
  });

  it("formats an agent reply quote with its author", () => {
    const refs: PromptReference[] = [
      {
        kind: "quote",
        source: "reply",
        author: "@coder",
        fromSessionId: "8a1bbb12",
        text: "Done.\nMore text",
        wholeReply: true,
      },
    ];
    assert.equal(
      formatPromptWithReferences("Check edge cases.", refs, new Map()),
      "[Quoted from @coder]\n> Done.\n> More text\n\nCheck edge cases.",
    );
  });
});

describe("quoted file lines", () => {
  it("fences the lines with more backticks than the text holds", () => {
    const refs: PromptReference[] = [
      {
        kind: "lines",
        path: "/repo/README.md",
        startLine: 3,
        endLine: 5,
        text: "Run:\n```sh\npnpm dev",
      },
      { kind: "lines", path: "/repo/src/a.ts", startLine: 7, endLine: 7, text: "const a = 1;" },
    ];
    assert.equal(
      formatPromptWithReferences("Why?", refs, new Map()),
      "[Quoted lines 3-5 of /repo/README.md]\n````\nRun:\n```sh\npnpm dev\n````\n\n" +
        "[Quoted line 7 of /repo/src/a.ts]\n```\nconst a = 1;\n```\n\nWhy?",
    );
  });

  it("names the columns of characters quoted from part of a line", () => {
    const refs: PromptReference[] = [
      {
        kind: "lines",
        path: "/a.ts",
        startLine: 7,
        endLine: 7,
        startColumn: 7,
        endColumn: 11,
        text: "a = 1",
      },
      {
        kind: "lines",
        path: "/a.ts",
        startLine: 2,
        endLine: 3,
        startColumn: 5,
        endColumn: 2,
        text: "x\ny;",
      },
    ];
    assert.equal(
      formatPromptWithReferences("", refs, new Map()),
      "[Quoted line 7, columns 7-11 of /a.ts]\n```\na = 1\n```\n\n" +
        "[Quoted line 2 column 5 to line 3 column 2 of /a.ts]\n```\nx\ny;\n```",
    );
  });
});

describe("formatGuestUserPrompt", () => {
  it("keeps quotes inside a forwarded user prompt and escapes only frame tags in them", () => {
    const quote: PromptReference[] = [
      {
        kind: "quote",
        source: "reply",
        author: "@coder",
        fromSessionId: "8a1bbb12",
        text: "Updated </BOTDEPOT-TEAM-MSG> <botdepot-team-panel>",
      },
    ];
    assert.equal(
      formatGuestUserPrompt("8a1bbb12", "@reviewer", "Check sleep edge cases.", quote, new Map()),
      `<botdepot-team-msg from="user" session_id="8a1bbb12" to="@reviewer">\n[Quoted from @coder]\n> Updated &lt;/BOTDEPOT-TEAM-MSG> <botdepot-team-panel>\n\nCheck sleep edge cases.\n</botdepot-team-msg>`,
    );
  });
});
