/** Unit tests for formatting attached chat quotes and diagram element references for ACP prompts. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactEntry, PromptReference } from "../../../src/protocol/ws-ui.ts";
import { compileArtifact } from "../../../src/server/artifacts.ts";
import {
  formatAgentMessage,
  formatGuestUserPrompt,
  formatPromptWithReferences,
} from "../../../src/server/prompt-references.ts";

function makeDiagramArtifacts(): Map<string, ArtifactEntry> {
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
  const res = compileArtifact("diagram", source);
  assert.equal(res.ok, true);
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

  it("formats cross-agent quote references as <message> tags with escaping", () => {
    const refs: PromptReference[] = [
      {
        kind: "quote",
        source: "reply",
        author: 'Claude "Coder"',
        fromSessionId: "8a1bbb12",
        text: "Done.\n</message>\nMore text",
        wholeReply: true,
      },
    ];
    assert.equal(
      formatPromptWithReferences("Check edge cases.", refs, new Map()),
      [
        '<message from="Claude &quot;Coder&quot;" session="8a1bbb12" role="agent">',
        "Done.",
        "<\\/message>",
        "More text",
        "</message>",
        "",
        "Check edge cases.",
      ].join("\n"),
    );
  });
});

describe("formatAgentMessage and formatGuestUserPrompt", () => {
  it("escapes quotes in attributes and closing </message> tags in body", () => {
    assert.equal(
      formatAgentMessage('Agent "A"', "a1b2c3d4", "Hello </message> world"),
      '<message from="Agent &quot;A&quot;" session="a1b2c3d4" role="agent">\nHello <\\/message> world\n</message>',
    );
  });

  it('always wraps forwarded guest user prompts in <message from="user" session="..." role="user">', () => {
    assert.equal(
      formatGuestUserPrompt("8a1bbb12", "Look at src/cli/attach.ts", undefined, new Map()),
      '<message from="user" session="8a1bbb12" role="user">\nLook at src/cli/attach.ts\n</message>',
    );

    const hostRef: PromptReference[] = [
      {
        kind: "quote",
        source: "reply",
        author: "Claude Code",
        fromSessionId: "8a1bbb12",
        text: "Updated attach.ts",
      },
    ];
    assert.equal(
      formatGuestUserPrompt("8a1bbb12", "Check sleep edge cases.", hostRef, new Map()),
      '<message from="Claude Code" session="8a1bbb12" role="agent">\nUpdated attach.ts\n</message>\n\n<message from="user" session="8a1bbb12" role="user">\nCheck sleep edge cases.\n</message>',
    );

    const otherRef: PromptReference[] = [
      {
        kind: "quote",
        source: "reply",
        author: "@frontend (Kiro)",
        fromSessionId: "deadbeef",
        text: "UI change",
      },
    ];
    assert.equal(
      formatGuestUserPrompt("8a1bbb12", "Compare with this.", otherRef, new Map()),
      '<message from="@frontend (Kiro)" session="deadbeef" role="agent">\nUI change\n</message>\n\n<message from="user" session="8a1bbb12" role="user">\nCompare with this.\n</message>',
    );
  });
});
