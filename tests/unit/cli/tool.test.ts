/** Unit tests for `botdepot tool` CLI argument parsing and formatting (`src/cli/tool.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatToolHelp, formatToolList, parseToolArgs } from "../../../src/cli/tool.ts";

describe("parseToolArgs", () => {
  it("handles usage, list, and per-tool help", () => {
    assert.deepEqual(parseToolArgs(["--help"]), { kind: "usage" });
    assert.deepEqual(parseToolArgs(["-h"]), { kind: "usage" });
    assert.deepEqual(parseToolArgs([]), {
      kind: "list",
      sessionId: undefined,
      configDir: undefined,
    });
    assert.deepEqual(parseToolArgs(["--session", "s1", "--config-dir", "/tmp/cfg"]), {
      kind: "list",
      sessionId: "s1",
      configDir: "/tmp/cfg",
    });
    assert.deepEqual(parseToolArgs(["--session", "s1", "get_guide", "--help"]), {
      kind: "tool-help",
      name: "get_guide",
      sessionId: "s1",
      configDir: undefined,
    });
  });

  it("parses --param value, --param=value, stdin '-', and avoids transport flag collisions", () => {
    assert.deepEqual(
      parseToolArgs([
        "--session",
        "caller-session",
        "reply_to_session",
        "--session_id",
        "target-session",
        "--text=hello world",
        "--body",
        "-",
      ]),
      {
        kind: "call",
        name: "reply_to_session",
        sessionId: "caller-session",
        configDir: undefined,
        params: {
          session_id: "target-session",
          text: "hello world",
        },
        stdinParam: "body",
      },
    );

    assert.deepEqual(parseToolArgs(["submit_artifact_source", "--caption", "-5% latency"]), {
      kind: "call",
      name: "submit_artifact_source",
      sessionId: undefined,
      configDir: undefined,
      params: { caption: "-5% latency" },
      stdinParam: undefined,
    });
  });

  it("rejects unknown pre-name flags, missing values, duplicates, extra positionals, and multiple stdin flags", () => {
    assert.throws(() => parseToolArgs(["--unknown"]), /Unknown option/);
    assert.throws(() => parseToolArgs(["--session"]), /Missing value for --session/);
    assert.throws(() => parseToolArgs(["get_guide", "diagram"]), /Unexpected argument/);
    assert.throws(() => parseToolArgs(["get_guide", "--topic"]), /Missing value for --topic/);
    assert.throws(
      () => parseToolArgs(["get_guide", "--topic", "diagram", "--topic", "markdown"]),
      /Duplicate option/,
    );
    assert.throws(
      () => parseToolArgs(["submit_artifact_source", "--source", "-", "--caption", "-"]),
      /Only one parameter may read from stdin/,
    );
  });

  it("formats tool list and tool help cleanly", () => {
    const list = formatToolList([
      {
        name: "get_guide",
        title: "Get Guide",
        description: "Fetch a guide.",
        params: [{ name: "topic", required: false, description: "Topic name." }],
      },
    ]);
    assert.match(list, /get_guide — Fetch a guide\./);

    const help = formatToolHelp({
      name: "submit_artifact_source",
      title: "Submit Artifact Source",
      description: "Submit source.",
      params: [
        { name: "kind", required: true, enum: ["diagram"], description: "Artifact kind." },
        { name: "caption", required: false, description: "Optional caption." },
      ],
    });
    assert.match(help, /--kind <value> \[required; one of: diagram\]\s+Artifact kind\./);
    assert.match(help, /--caption <value>\s+Optional caption\./);
  });
});
