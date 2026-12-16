/** Unit tests for the unified server-side tool registry (`src/server/tools.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ManualRuntimeContext } from "../../../src/server/guides.ts";
import {
  BOTDEPOT_TOOLS,
  describeTools,
  executeTool,
  formatSubmitReport,
  isAutoApprovedToolRequest,
  type ToolSessionTarget,
} from "../../../src/server/tools.ts";

function makeStubSession(
  overrides: Partial<ToolSessionTarget["artifacts"]> = {},
): ToolSessionTarget & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    id: "sess-1",
    calls,
    artifacts: {
      async submitSource(kind, id, source, caption) {
        calls.push({ method: "submitSource", kind, id, source, caption });
        return {
          ok: true,
          kind,
          rev: 1,
          diagnostics: [],
          reference: `<Diagram id="${id}" />`,
        };
      },
      async submitFile(id, filePath, caption) {
        calls.push({ method: "submitFile", id, path: filePath, caption });
        return {
          ok: true,
          kind: "image",
          rev: 2,
          diagnostics: [],
          reference: `![${caption ?? id}](artifact:${id})`,
        };
      },
      async savePicture(id, filePath, theme, width) {
        calls.push({ method: "savePicture", id, path: filePath, theme, width });
        return { ok: true, text: `Saved ${filePath}` };
      },
      ...overrides,
    },
  };
}

describe("server tool registry", () => {
  it("lists guides, returns guide content, appends manualContext, and flags unknown topics", async () => {
    const listed = await executeTool("get_guide", {}, {});
    assert.ok(listed);
    assert.equal(listed.isError, undefined);
    assert.match(listed.text, /- diagram — /);
    assert.match(listed.text, /- mdx — /);

    const diagram = await executeTool("get_guide", {}, { topic: "diagram" });
    assert.ok(diagram);
    assert.equal(diagram.isError, undefined);
    assert.ok(diagram.text.length > 50);

    const manualContext: ManualRuntimeContext = {
      launchEnabled: true,
      agents: ["agy"],
      tls: false,
      loopbackOnly: true,
      configDir: "~/.config/botdepot",
      stateDir: "~/.local/state/botdepot",
    };
    const manual = await executeTool("get_guide", { manualContext }, { topic: "manual" });
    assert.ok(manual);
    assert.match(manual.text, /Current BotDepot Instance/);
    assert.match(manual.text, /plain HTTP\/WS/);

    const unknown = await executeTool("get_guide", {}, { topic: "does-not-exist" });
    assert.ok(unknown);
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /Unknown guide topic "does-not-exist"/);
  });

  it("formats submit_artifact_source and submit_artifact_file results and handles errors", async () => {
    const missing = await executeTool(
      "submit_artifact_source",
      {},
      { id: "flow", kind: "diagram", source: "(d) => {}" },
    );
    assert.ok(missing);
    assert.equal(missing.isError, true);
    assert.match(missing.text, /Missing or unknown BotDepot session/);

    const session = makeStubSession();
    const okSource = await executeTool(
      "submit_artifact_source",
      { session },
      { id: " flow ", kind: "diagram", source: "(d) => {}", caption: "Flow" },
    );
    assert.ok(okSource);
    assert.equal(okSource.isError, undefined);
    assert.match(okSource.text, /Submitted diagram "flow" revision 1\./);
    assert.match(okSource.text, /Reference: <Diagram id="flow" \/>/);

    const okFile = await executeTool(
      "submit_artifact_file",
      { session },
      { id: "shot", path: "./shot.png", caption: "Screen" },
    );
    assert.ok(okFile);
    assert.equal(okFile.isError, undefined);
    assert.match(okFile.text, /Submitted image "shot" revision 2\./);
    assert.match(okFile.text, /Reference: !\[Screen\]\(artifact:shot\)/);
    assert.deepEqual(session.calls[1], {
      method: "submitFile",
      id: "shot",
      path: "./shot.png",
      caption: "Screen",
    });

    const failed = formatSubmitReport("broken", {
      ok: false,
      rev: 3,
      diagnostics: [{ severity: "error", code: "SYNTAX_ERROR", message: "Unexpected token" }],
    });
    assert.equal(failed.isError, true);
    assert.match(failed.text, /Failed artifact "broken" revision 3\./);
    assert.match(failed.text, /- error SYNTAX_ERROR: Unexpected token/);
  });

  it("returns undefined for unknown tools and formats Zod validation errors", async () => {
    assert.equal(await executeTool("nope", {}, {}), undefined);

    const invalid = await executeTool("submit_artifact_source", {}, { id: "", kind: "svg" });
    assert.ok(invalid);
    assert.equal(invalid.isError, true);
    assert.match(invalid.text, /Invalid arguments for submit_artifact_source:/);
    assert.match(invalid.text, /- id:/);
    assert.match(invalid.text, /- kind:/);
    assert.match(invalid.text, /- source:/);
  });

  it("describes tools with required, optional, description, and enum metadata", () => {
    const descriptors = describeTools();
    assert.equal(descriptors.length, BOTDEPOT_TOOLS.length);

    const sourceTool = descriptors.find((t) => t.name === "submit_artifact_source");
    assert.ok(sourceTool);
    const idParam = sourceTool.params.find((p) => p.name === "id");
    const kindParam = sourceTool.params.find((p) => p.name === "kind");
    const captionParam = sourceTool.params.find((p) => p.name === "caption");
    assert.equal(idParam?.required, true);
    assert.ok(idParam?.description);
    assert.equal(kindParam?.required, true);
    assert.deepEqual(kindParam?.enum, ["diagram"]);
    assert.equal(captionParam?.required, false);
  });

  it("auto-approves BotDepot's tools by MCP server and name, else by a title that names them", () => {
    const byTitle = (title: string, kind?: string) => isAutoApprovedToolRequest({ title, kind });
    for (const tool of BOTDEPOT_TOOLS) {
      assert.equal(byTitle(tool.name), tool.autoApprove);
      assert.equal(byTitle(`mcp_botdepot_${tool.name}`), tool.autoApprove);
      assert.equal(byTitle(`botdepot:${tool.name}`), tool.autoApprove);
      assert.equal(byTitle(tool.name, "execute"), false);
      // agy 1.5.29+ asks for MCP calls with kind `execute` and names the tool.
      assert.equal(
        isAutoApprovedToolRequest({
          title: `MCP Tool botdepot/${tool.name}`,
          kind: "execute",
          mcpTool: { server: "botdepot", name: tool.name },
        }),
        tool.autoApprove,
      );
    }
    assert.equal(byTitle("run_command"), false);
    assert.equal(byTitle("my_get_guideline"), false);
    assert.equal(
      isAutoApprovedToolRequest({
        title: "MCP Tool other/send_message",
        mcpTool: { server: "other", name: "send_message" },
      }),
      false,
    );
  });

  it("save_picture asks before writing, trims the id, and defaults to the light theme", async () => {
    const tool = BOTDEPOT_TOOLS.find((t) => t.name === "save_picture");
    assert.equal(tool?.autoApprove, false);
    const session = makeStubSession();
    const saved = await executeTool("save_picture", { session }, { id: " flow ", path: " a.svg " });
    assert.deepEqual(saved, { text: "Saved a.svg" });
    assert.deepEqual(session.calls, [
      { method: "savePicture", id: "flow", path: "a.svg", theme: "light", width: undefined },
    ]);
    await executeTool("save_picture", { session }, { id: "flow", path: "a.png", width: "800" });
    assert.equal((session.calls[1] as { width?: number }).width, 800);
    const tiny = await executeTool(
      "save_picture",
      { session },
      { id: "f", path: "a.png", width: 8 },
    );
    assert.equal(tiny?.isError, true);
    const failing = makeStubSession({
      savePicture: async () => ({ ok: false, text: "nope" }),
    });
    const failed = await executeTool(
      "save_picture",
      { session: failing },
      { id: "flow", path: "a.svg", theme: "dark" },
    );
    assert.deepEqual(failed, { text: "nope", isError: true });
  });

  it("registers send_message with autoApprove=true and delegates to ctx.sendMessage", async () => {
    const tool = BOTDEPOT_TOOLS.find((t) => t.name === "send_message");
    assert.ok(tool);
    assert.equal(tool.autoApprove, true);
    assert.equal(isAutoApprovedToolRequest({ title: "send_message" }), true);

    const noSession = await executeTool("send_message", {}, { to: "user", message: "hi" });
    assert.equal(noSession?.isError, true);

    const session = makeStubSession();
    const noHandler = await executeTool("send_message", { session }, { to: "user", message: "hi" });
    assert.equal(noHandler?.isError, true);

    const calls: unknown[] = [];
    const ok = await executeTool(
      "send_message",
      {
        session,
        sendMessage(input) {
          calls.push(input);
          return { text: `Sent to ${input.to}.` };
        },
      },
      { to: "@reviewer", message: "Please review" },
    );
    assert.deepEqual(ok, { text: "Sent to @reviewer." });
    assert.deepEqual(calls, [{ to: "@reviewer", message: "Please review" }]);
  });
});
