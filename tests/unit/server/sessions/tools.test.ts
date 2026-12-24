/** Unit tests for the unified server-side tool registry (`src/server/sessions/tools.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getGuide, type ManualRuntimeContext } from "../../../../src/server/prompts/guides.ts";
import { agentInstructions } from "../../../../src/server/prompts/prompts.ts";
import {
  BOTDEPOT_TOOLS,
  describeTools,
  executeTool,
  formatSubmitReport,
  isAutoApprovedToolRequest,
  type ToolSessionTarget,
  toolApprovalNote,
} from "../../../../src/server/sessions/tools.ts";

function makeStubSession(
  overrides: Partial<ToolSessionTarget["artifacts"]> = {},
): ToolSessionTarget & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    id: "sess-1",
    calls,
    artifacts: {
      async submitDiagram(id, source) {
        calls.push({ method: "submitDiagram", id, source });
        return {
          ok: true,
          kind: "diagram",
          rev: 1,
          diagnostics: [],
          reference: `<Diagram id="${id}" />`,
        };
      },
      async submitFile(id, filePath) {
        calls.push({ method: "submitFile", id, path: filePath });
        return {
          ok: true,
          kind: "image",
          rev: 2,
          diagnostics: [],
          reference: `![](artifact:${id})`,
        };
      },
      async exportDiagram(id, filePath, theme, width) {
        calls.push({ method: "exportDiagram", id, path: filePath, theme, width });
        return { ok: true, text: `Saved ${filePath}` };
      },
      ...overrides,
    },
    checkDocument: async (filePath) => {
      if (filePath === "gone.mdx") throw new Error("No such file");
      const severity = filePath === "bad.mdx" ? "error" : "warning";
      return {
        path: `/w/${filePath}`,
        displayPath: filePath,
        diagnostics: [
          { severity, code: "LINK", message: "Missing.", line: 4, subject: 'link "x"' },
        ],
      };
    },
  };
}

describe("server tool registry", () => {
  it("lists guides, returns guide content, appends manualContext, and flags unknown topics", async () => {
    const listed = await executeTool("get_guide", {}, {});
    assert.ok(listed);
    assert.equal(listed.isError, undefined);
    assert.match(listed.text, /- agent-diagram — /);
    assert.match(listed.text, /- agent-markdown — /);

    const diagram = await executeTool("get_guide", {}, { topic: "agent-diagram" });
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
    const manual = await executeTool("get_guide", { manualContext }, { topic: "user-manual" });
    assert.ok(manual);
    assert.match(manual.text, /## Answer the user/);
    assert.match(manual.text, /Current BotDepot instance/);
    assert.match(manual.text, /plain HTTP\/WS/);
    const shortcuts = await executeTool(
      "get_guide",
      { manualContext },
      { topic: "user-shortcuts" },
    );
    assert.match(shortcuts?.text ?? "", /The controls: `top-bar`, .*`file-viewer`\./);

    const told = [...BOTDEPOT_TOOLS.map((tool) => tool.description), agentInstructions("cli")];
    for (const [name] of told.join("\n").matchAll(/\b(agent|user)-[a-z][a-z-]*/g))
      assert.ok(getGuide(name), `Agents are told to read the unknown guide "${name}"`);

    const unknown = await executeTool("get_guide", {}, { topic: "does-not-exist" });
    assert.ok(unknown);
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /Unknown guide topic "does-not-exist"/);
  });

  it("formats submit_diagram and submit_file results and handles errors", async () => {
    const missing = await executeTool("submit_diagram", {}, { id: "flow", source: "{}" });
    assert.ok(missing);
    assert.equal(missing.isError, true);
    assert.match(missing.text, /Missing or unknown BotDepot session/);

    const session = makeStubSession();
    const okSource = await executeTool(
      "submit_diagram",
      { session },
      { id: " flow ", source: "{}" },
    );
    assert.ok(okSource);
    assert.equal(okSource.isError, undefined);
    assert.match(okSource.text, /Submitted diagram "flow" revision 1\./);
    assert.match(okSource.text, /Reference: <Diagram id="flow" \/>/);

    const okFile = await executeTool(
      "submit_file",
      { session },
      { id: "shot", path: "./shot.png" },
    );
    assert.ok(okFile);
    assert.equal(okFile.isError, undefined);
    assert.match(okFile.text, /Submitted image "shot" revision 2\./);
    assert.match(okFile.text, /Reference: !\[\]\(artifact:shot\)/);
    assert.deepEqual(session.calls[1], {
      method: "submitFile",
      id: "shot",
      path: "./shot.png",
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

    const invalid = await executeTool("submit_diagram", {}, { id: "" });
    assert.ok(invalid);
    assert.equal(invalid.isError, true);
    assert.match(invalid.text, /Invalid arguments for submit_diagram:/);
    assert.match(invalid.text, /- id:/);
    assert.match(invalid.text, /- source:/);
  });

  it("describes tools with required, optional, description, and enum metadata", () => {
    const descriptors = describeTools();
    assert.equal(descriptors.length, BOTDEPOT_TOOLS.length);

    const sourceTool = descriptors.find((t) => t.name === "submit_diagram");
    assert.ok(sourceTool);
    const idParam = sourceTool.params.find((p) => p.name === "id");
    const themeParam = descriptors
      .find((t) => t.name === "export_diagram")
      ?.params.find((p) => p.name === "theme");
    assert.equal(idParam?.required, true);
    assert.ok(idParam?.description);
    assert.equal(themeParam?.required, false);
    assert.deepEqual(themeParam?.enum, ["light", "dark"]);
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
    assert.equal(byTitle("other-submit_file"), false);
    assert.equal(byTitle("mcp__other__submit_file"), false);
    assert.equal(byTitle("botdepot-submit_file to other-tool"), false);
    assert.equal(
      isAutoApprovedToolRequest({
        title: "MCP Tool other/send_message",
        mcpTool: { server: "other", name: "send_message" },
      }),
      false,
    );
  });

  it("check_document reports lines, and fails on errors but not on warnings", async () => {
    const session = makeStubSession();
    const check = (path: string) => executeTool("check_document", { session }, { path });
    assert.deepEqual(await check("ok.mdx"), {
      text: 'ok.mdx: 1 warning\n- warning line 4, link "x": Missing. (LINK)',
    });
    assert.equal((await check("bad.mdx"))?.isError, true);
    assert.deepEqual(await check("gone.mdx"), {
      isError: true,
      text: "Could not check gone.mdx: No such file",
    });
  });

  it("export_diagram asks before writing, trims the id, and defaults to the light theme", async () => {
    const tool = BOTDEPOT_TOOLS.find((t) => t.name === "export_diagram");
    assert.equal(tool?.autoApprove, false);
    const session = makeStubSession();
    const saved = await executeTool(
      "export_diagram",
      { session },
      { id: " flow ", path: " a.svg " },
    );
    assert.deepEqual(saved, { text: "Saved a.svg" });
    assert.deepEqual(session.calls, [
      { method: "exportDiagram", id: "flow", path: "a.svg", theme: "light", width: undefined },
    ]);
    await executeTool("export_diagram", { session }, { id: "flow", path: "a.png", width: "800" });
    assert.equal((session.calls[1] as { width?: number }).width, 800);
    const tiny = await executeTool(
      "export_diagram",
      { session },
      { id: "f", path: "a.png", width: 8 },
    );
    assert.equal(tiny?.isError, true);
    const failing = makeStubSession({
      exportDiagram: async () => ({ ok: false, text: "nope" }),
    });
    const failed = await executeTool(
      "export_diagram",
      { session: failing },
      { id: "flow", path: "a.svg", theme: "dark" },
    );
    assert.deepEqual(failed, { text: "nope", isError: true });
  });

  it("export_documents asks before writing, and takes one path as text", async () => {
    assert.equal(BOTDEPOT_TOOLS.find((t) => t.name === "export_documents")?.autoApprove, false);
    const calls: unknown[] = [];
    const run = (input: unknown) =>
      executeTool(
        "export_documents",
        {
          session: makeStubSession(),
          exportDocuments: async (given) => {
            calls.push(given);
            return { text: "Exported" };
          },
        },
        input,
      );
    assert.deepEqual(await run({ paths: ["a.mdx", "b.md"], output: " out " }), {
      text: "Exported",
    });
    // The CLI sends every parameter as text.
    await run({ paths: "a.mdx", output: "a.html", title: "A" });
    assert.deepEqual(calls, [
      { paths: ["a.mdx", "b.md"], output: "out" },
      { paths: ["a.mdx"], output: "a.html", title: "A" },
    ]);
  });

  it("says in the permission request that an export replaces an earlier one", () => {
    const name = "export_documents";
    const mcp = (server: string) => ({ title: "x", mcpTool: { server, name } });
    assert.match(toolApprovalNote(mcp("botdepot")) ?? "", /deleted/);
    assert.match(toolApprovalNote({ title: `mcp__botdepot__${name}` }) ?? "", /deleted/);
    const command = `botdepot tool ${name} --paths docs --output site`;
    assert.match(toolApprovalNote({ title: "Run", command }) ?? "", /deleted/);
    assert.equal(toolApprovalNote(mcp("other")), undefined);
    assert.equal(toolApprovalNote({ title: "export_session" }), undefined);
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
