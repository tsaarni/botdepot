/**
 * Unit tests for placing config options in the model picker, mode picker, and session settings.
 * The fixtures follow what Kiro, Claude Code, Antigravity, and Pi send (`docs/acp-capabilities-*.md`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConfigOption } from "../../../../../src/protocol/ws-ui.ts";
import {
  currentChoiceName,
  describeSettings,
  filterChoices,
  fitsSegmented,
  groupChoices,
  placeConfigOptions,
} from "../../../../../src/web/features/composer/config-placement.ts";

function option(id: string, category: string | undefined, values: string[]): ConfigOption {
  return {
    id,
    name: id,
    ...(category ? { category } : {}),
    currentValue: values[0],
    options: values.map((v) => ({ value: v, name: v })),
  };
}

const ids = (opts: ConfigOption[]) => opts.map((o) => o.id);

describe("placeConfigOptions", () => {
  it("puts Kiro's model settings with the model and its session settings apart", () => {
    const placed = placeConfigOptions([
      option("mode", "mode", ["vibe", "kiro"]),
      option("model", "model", ["auto", "claude-haiku-5.5"]),
      option("effortLevel", "thought_level", ["low", "medium"]),
      // The Kiro extension maps Kiro's `thinking` category to `model_config`.
      option("thinking", "model_config", ["on", "off"]),
      option("autopilot", undefined, ["on", "off"]),
      option("approveForMe", undefined, ["files", "on", "off"]),
    ]);
    assert.equal(placed.model?.id, "model");
    assert.equal(placed.mode?.id, "mode");
    assert.deepEqual(ids(placed.modelSettings), ["effortLevel", "thinking"]);
    assert.deepEqual(ids(placed.sessionSettings), ["autopilot", "approveForMe"]);
  });

  it("keeps Claude Code's speed and model_config options with the model", () => {
    const placed = placeConfigOptions([
      option("model", "model", ["default", "opus"]),
      option("effort", "thought_level", ["default", "high"]),
      option("fast", "speed", ["off", "on"]),
      option("ultracode", "model_config", ["off", "on"]),
      option("mode", "mode", ["default", "plan"]),
      option("agent", undefined, ["default", "reviewer"]),
    ]);
    assert.deepEqual(ids(placed.modelSettings), ["effort", "fast", "ultracode"]);
    assert.deepEqual(ids(placed.sessionSettings), ["agent"]);
  });

  it("handles Pi without modes and Antigravity without session settings", () => {
    const pi = placeConfigOptions([
      option("model", "model", ["a/x"]),
      option("thinking", "thought_level", ["off", "low"]),
      option("auto_compaction", "model_config", ["on", "off"]),
    ]);
    assert.equal(pi.mode, undefined);
    assert.deepEqual(ids(pi.modelSettings), ["thinking", "auto_compaction"]);
    assert.deepEqual(pi.sessionSettings, []);

    const agy = placeConfigOptions([
      option("model", "model", ["gemini"]),
      option("thought_level", "thought_level", ["high"]),
      option("mode", "mode", ["default"]),
    ]);
    assert.deepEqual(ids(agy.modelSettings), ["thought_level"]);
    assert.deepEqual(agy.sessionSettings, []);
  });

  it("shows model settings as session settings when there is no model selector", () => {
    const placed = placeConfigOptions([
      option("effort", "thought_level", ["low"]),
      option("custom", "_vendor_thing", ["a"]),
    ]);
    assert.equal(placed.model, undefined);
    assert.deepEqual(placed.modelSettings, []);
    assert.deepEqual(ids(placed.sessionSettings), ["effort", "custom"]);
  });
});

describe("choices", () => {
  const model: ConfigOption = {
    id: "model",
    name: "Model",
    currentValue: "gone",
    options: [
      { value: "anthropic/claude-haiku", name: "Claude Haiku", group: "Anthropic" },
      { value: "anthropic/claude-opus", name: "Claude Opus", group: "Anthropic" },
      { value: "google/gemini-flash", name: "Gemini Flash", group: "Google" },
    ],
  };

  it("filters by every word of the query in the name or value", () => {
    assert.deepEqual(
      filterChoices(model.options, "cl hai").map((c) => c.value),
      ["anthropic/claude-haiku"],
    );
    assert.deepEqual(
      filterChoices(model.options, "GOOGLE").map((c) => c.value),
      ["google/gemini-flash"],
    );
    assert.equal(filterChoices(model.options, "  ").length, 3);
  });

  it("groups consecutive choices under their heading", () => {
    assert.deepEqual(
      groupChoices(model.options).map((g) => [g.name, g.choices.length]),
      [
        ["Anthropic", 2],
        ["Google", 1],
      ],
    );
    assert.deepEqual(
      groupChoices([{ value: "a", name: "A" }]).map((g) => g.name),
      [undefined],
    );
  });

  it("labels the current choice, falling back to the raw value", () => {
    assert.equal(currentChoiceName(model), "gone");
    assert.equal(
      describeSettings([option("autopilot", undefined, ["on", "off"])]),
      "autopilot: on",
    );
  });

  it("segments short choice sets and lists long ones", () => {
    const names = (...n: string[]) => n.map((name) => ({ value: name, name }));
    assert.equal(fitsSegmented(names("low", "medium", "high", "xhigh", "max")), true);
    assert.equal(fitsSegmented(names("Follow permission files", "On", "Off")), true);
    assert.equal(fitsSegmented(names("off", "minimal", "low", "medium", "high", "xhigh")), false);
    assert.equal(fitsSegmented(names("a", "b", "c", "d", "e", "f", "g")), false);
  });
});
